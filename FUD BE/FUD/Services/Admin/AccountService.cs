using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using ClosedXML.Excel;
using FUD.Common;
using FUD.DTOs.Account;
using FUD.Infrastructure.Auth;
using FUD.Infrastructure.Email;
using FUD.Models;
using FUD.Repositories.Interfaces;
using FUD.Services.Interfaces;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging;

namespace FUD.Services.Admin;

/// <summary>
/// Service Layer cho module Account Management.
/// Chứa toàn bộ quy tắc nghiệp vụ: Create Account, Assign Roles, Suspend Account, Restore Account.
/// </summary>
public class AccountService : IAccountService
{
    private readonly IAccountRepository _accountRepo;
    private readonly IAccountHistoryRepository _historyRepo;
    private readonly IRefreshTokenRepository _refreshTokenRepo;
    private readonly IPasswordHasher _passwordHasher;
    private readonly INotificationService _notificationService;
    private readonly IInAppNotificationService? _inAppNotificationService;
    private readonly IMemoryCache _cache;
    private readonly ILogger<AccountService> _logger;

    public AccountService(
        IAccountRepository accountRepo,
        IAccountHistoryRepository historyRepo,
        IRefreshTokenRepository refreshTokenRepo,
        IPasswordHasher passwordHasher,
        INotificationService notificationService,
        IMemoryCache cache,
        ILogger<AccountService> logger,
        IInAppNotificationService? inAppNotificationService = null)
    {
        _accountRepo = accountRepo;
        _historyRepo = historyRepo;
        _refreshTokenRepo = refreshTokenRepo;
        _passwordHasher = passwordHasher;
        _notificationService = notificationService;
        _cache = cache;
        _logger = logger;
        _inAppNotificationService = inAppNotificationService;
    }

    // ─────────────────────────────────────────────
    // READ
    // ─────────────────────────────────────────────

    public async Task<PagedResult<AccountDto>> GetAllAsync(AccountQueryDto query)
    {
        var (items, total) = await _accountRepo.GetAllAsync(query);

        return new PagedResult<AccountDto>
        {
            Items = items.Select(MapToDto).ToList(),
            TotalCount = total,
            Page = query.Page <= 0 ? 1 : query.Page,
            PageSize = query.PageSize <= 0 ? 20 : query.PageSize
        };
    }

    public async Task<AccountDetailDto?> GetByIdAsync(int userId)
    {
        var user = await _accountRepo.GetByIdAsync(userId);
        if (user == null)
            return null;

        var statusHistory = await _historyRepo.GetStatusHistoryAsync(userId);
        var roleHistory = await _historyRepo.GetRoleHistoryAsync(userId);

        var dto = new AccountDetailDto();
        CopyBase(dto, user);

        dto.StatusHistory = statusHistory.Select(h => new AccountStatusHistoryDto
        {
            Id = h.Id,
            OldStatus = h.OldStatus,
            NewStatus = h.NewStatus,
            Reason = h.Reason,
            Notes = h.Notes,
            ChangedBy = h.ChangedBy,
            ChangedByName = h.ChangedByUser?.FullName,
            ChangedAt = h.ChangedAt,
            NotificationStatus = h.NotificationStatus
        }).ToList();

        dto.RoleHistory = roleHistory.Select(h => new RoleChangeHistoryDto
        {
            Id = h.Id,
            Action = h.Action,
            OldRoles = h.OldRoles,
            NewRoles = h.NewRoles,
            ChangedBy = h.ChangedBy,
            ChangedByName = h.ChangedByUser?.FullName,
            ChangedAt = h.ChangedAt
        }).ToList();

        return dto;
    }

    // ─────────────────────────────────────────────
    // CREATE ACCOUNT
    // ─────────────────────────────────────────────

    public async Task<AccountDto> CreateAsync(CreateAccountDto dto, int adminUserId)
    {
        var username = dto.Username.Trim();
        var email = dto.Email.Trim().ToLowerInvariant();

        // 1. Kiểm tra trùng Username / Email
        if (await _accountRepo.ExistsByUsernameOrEmailAsync(username, email))
            throw new InvalidOperationException($"Username '{username}' hoặc email '{email}' đã tồn tại trong hệ thống.");

        // 2. Chỉ được chọn vai trò trong danh sách cho phép
        var requestedRoles = dto.Roles
            .Select(r => r.Trim())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        var allowedRoles = AccountConstants.Roles.All;
        if (requestedRoles.Any(r => !allowedRoles.Contains(r, StringComparer.OrdinalIgnoreCase)))
            throw new InvalidOperationException("Vai trò không hợp lệ. Chỉ chấp nhận: Student, Manager, Guard, Admin.");

        var roles = await _accountRepo.GetRolesByNamesAsync(requestedRoles);
        if (roles.Count != requestedRoles.Count)
            throw new InvalidOperationException("Một hoặc nhiều vai trò không tồn tại trong hệ thống.");

        // 3. Tạo tài khoản — trạng thái mặc định Active
        var isStudentOnly = AccountConstants.IsStudentOnly(requestedRoles);
        var effectivePassword = isStudentOnly
            ? AccountConstants.DefaultStudentSignaturePassword
            : dto.Password;

        var user = new User
        {
            Code = username,
            FullName = dto.FullName.Trim(),
            Email = email,
            Phone = string.IsNullOrWhiteSpace(dto.Phone) ? null : dto.Phone.Trim(),
            Gender = string.IsNullOrWhiteSpace(dto.Gender) ? "Male" : dto.Gender.Trim(),
            PasswordHash = _passwordHasher.Hash(effectivePassword),
            AccountStatus = AccountConstants.Statuses.Active,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };

        await using var transaction = await _accountRepo.BeginTransactionAsync();
        try
        {
            await _accountRepo.AddAsync(user);
            await _accountRepo.SaveChangesAsync();

            // 4. Gán vai trò ban đầu
            await _accountRepo.AddUserRolesAsync(user.Id, roles, adminUserId);
            await _accountRepo.SaveChangesAsync();

            // 5. Ghi lịch sử vai trò
            await _historyRepo.AddRoleChangeHistoryAsync(new RoleChangeHistory
            {
                UserId = user.Id,
                Action = AccountConstants.RoleActions.Grant,
                OldRoles = null,
                NewRoles = string.Join(", ", roles.Select(r => r.RoleName)),
                ChangedBy = adminUserId,
                ChangedAt = DateTime.UtcNow
            });
            await _historyRepo.SaveChangesAsync();

            await transaction.CommitAsync();
        }
        catch
        {
            await transaction.RollbackAsync();
            throw;
        }

        InvalidateUserCache(user.Id);

        if (isStudentOnly)
        {
            var emailSent = await _notificationService.SendStudentAccountCreatedAsync(
                user.Email,
                user.FullName,
                user.Code,
                AccountConstants.DefaultStudentSignaturePassword);

            if (!emailSent)
            {
                _logger.LogWarning("Không gửi được email mã xác nhận mặc định cho sinh viên {Username} ({Email})", username, email);
            }

            if (_inAppNotificationService != null)
            {
                await _inAppNotificationService.NotifyUserAsync(
                    user.Id,
                    "Chào mừng đến với KTX FUD",
                    $"Tài khoản sinh viên {username} đã được kích hoạt. Mã xác nhận mặc định của bạn là {AccountConstants.DefaultStudentSignaturePassword}; bạn có thể đổi tại mục Tổng quan & Hồ sơ sinh viên.",
                    "Account",
                    user.Id.ToString(),
                    skipEmail: true);
            }
        }
        else if (_inAppNotificationService != null
            && roles.Any(r => !r.RoleName.Equals(AccountConstants.Roles.Admin, StringComparison.OrdinalIgnoreCase)))
        {
            var rolesStr = string.Join(", ", roles.Select(r => r.RoleName));
            await _inAppNotificationService.NotifyUserAsync(
                user.Id,
                "Chào mừng đến với KTX FUD",
                $"Tài khoản {username} với vai trò [{rolesStr}] đã được tạo và kích hoạt.",
                "Account",
                user.Id.ToString());
        }

        _logger.LogInformation("Admin {AdminId} đã tạo tài khoản {Username} với vai trò {Roles}",
            adminUserId, username, string.Join(", ", roles.Select(r => r.RoleName)));

        var created = await _accountRepo.GetByIdAsync(user.Id);
        return MapToDto(created ?? user);
    }

    // ─────────────────────────────────────────────
    // ASSIGN ROLES
    // ─────────────────────────────────────────────

    public async Task<AccountDto> AssignRolesAsync(int userId, AssignRolesDto dto, int adminUserId)
    {
        var user = await _accountRepo.GetTrackedByIdAsync(userId)
                   ?? throw new KeyNotFoundException($"Tài khoản id {userId} không tồn tại.");

        var oldRoleNames = await _accountRepo.GetUserRoleNamesAsync(userId);

        var newRoleNames = dto.Roles
            .Where(r => !string.IsNullOrWhiteSpace(r))
            .Select(r => r.Trim())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        var allowedRoles = AccountConstants.Roles.All;
        if (newRoleNames.Any(r => !allowedRoles.Contains(r, StringComparer.OrdinalIgnoreCase)))
            throw new InvalidOperationException("Vai trò không hợp lệ. Chỉ chấp nhận: Student, Manager, Guard, Admin.");

        // Quy tắc 1: Admin không tự nâng quyền cho chính mình
        var isSelf = adminUserId == userId;
        var selfHadAdmin = oldRoleNames.Any(r => r.Equals(AccountConstants.Roles.Admin, StringComparison.OrdinalIgnoreCase));
        var selfHasAdmin = newRoleNames.Any(r => r.Equals(AccountConstants.Roles.Admin, StringComparison.OrdinalIgnoreCase));

        if (isSelf && !selfHadAdmin && selfHasAdmin)
            throw new ForbiddenException("Bạn không thể tự nâng quyền Admin cho chính mình.");

        // Quy tắc 2: Admin không tự thu hồi quyền Admin của chính mình
        if (isSelf && selfHadAdmin && !selfHasAdmin)
            throw new ForbiddenException("Bạn không thể tự thu hồi quyền Admin của chính mình.");

        // Quy tắc 3: Không cho thu hồi quyền Admin của Admin cuối cùng
        // (chỉ kiểm tra khi tài khoản đang Active — nếu đã bị tạm ngưng thì việc thu hồi không làm hệ thống mất Admin)
        if (selfHadAdmin && !selfHasAdmin
            && user.AccountStatus == AccountConstants.Statuses.Active)
        {
            var remainingActiveAdmins = await _accountRepo.CountActiveAdminsAsync(excludeUserId: userId);
            if (remainingActiveAdmins == 0)
                throw new InvalidOperationException("Không thể thu hồi quyền Admin của Admin cuối cùng trong hệ thống.");
        }

        // Không có thay đổi → không làm gì
        if (oldRoleNames.Count == newRoleNames.Count
            && oldRoleNames.All(r => newRoleNames.Contains(r, StringComparer.OrdinalIgnoreCase)))
        {
            return MapToDto(user);
        }

        var roles = await _accountRepo.GetRolesByNamesAsync(newRoleNames);
        if (roles.Count != newRoleNames.Count)
            throw new InvalidOperationException("Một hoặc nhiều vai trò không tồn tại trong hệ thống.");

        // Áp dụng thay đổi: xóa role không còn giữ, thêm role mới
        var existingRoleIds = user.UserRoleUsers.Select(ur => ur.RoleId).ToList();

        var action = oldRoleNames.Count == 0
            ? AccountConstants.RoleActions.Grant
            : newRoleNames.Count == 0
                ? AccountConstants.RoleActions.Revoke
                : AccountConstants.RoleActions.Adjust;

        await using var transaction = await _accountRepo.BeginTransactionAsync();
        try
        {
            await _accountRepo.RemoveUserRolesAsync(userId, roles.Select(r => r.Id));
            await _accountRepo.SaveChangesAsync();

            var toAdd = roles.Where(r => !existingRoleIds.Contains(r.Id)).ToList();
            if (toAdd.Count > 0)
            {
                await _accountRepo.AddUserRolesAsync(userId, toAdd, adminUserId);
                await _accountRepo.SaveChangesAsync();
            }

            // Ghi lịch sử thay đổi vai trò
            await _historyRepo.AddRoleChangeHistoryAsync(new RoleChangeHistory
            {
                UserId = userId,
                Action = action,
                OldRoles = string.Join(", ", oldRoleNames),
                NewRoles = string.Join(", ", newRoleNames),
                ChangedBy = adminUserId,
                ChangedAt = DateTime.UtcNow
            });
            await _historyRepo.SaveChangesAsync();

            await transaction.CommitAsync();
        }
        catch
        {
            await transaction.RollbackAsync();
            throw;
        }

        // Quyền mới có hiệu lực thật: làm mới cache + buộc client làm mới token
        InvalidateUserCache(userId);

        if (_inAppNotificationService != null
            && newRoleNames.Any(r => !r.Equals(AccountConstants.Roles.Admin, StringComparison.OrdinalIgnoreCase)))
        {
            var oldStr = oldRoleNames.Count > 0 ? string.Join(", ", oldRoleNames) : "Chưa có";
            var newStr = newRoleNames.Count > 0 ? string.Join(", ", newRoleNames) : "Chưa có";
            await _inAppNotificationService.NotifyUserAsync(
                userId,
                "Cập nhật vai trò tài khoản",
                $"Vai trò tài khoản {user.Code} đã được cập nhật từ [{oldStr}] thành [{newStr}].",
                "Account",
                userId.ToString());
        }

        _logger.LogInformation("Admin {AdminId} đã {Action} vai trò cho tài khoản {UserId}: [{Old}] -> [{New}]",
            adminUserId, action, userId, string.Join(", ", oldRoleNames), string.Join(", ", newRoleNames));

        var updated = await _accountRepo.GetByIdAsync(userId);
        return MapToDto(updated ?? user);
    }

    // ─────────────────────────────────────────────
    // SUSPEND ACCOUNT
    // ─────────────────────────────────────────────

    public async Task<AccountDto> SuspendAsync(int userId, SuspendAccountDto dto, int adminUserId)
    {
        var user = await _accountRepo.GetTrackedByIdAsync(userId)
                   ?? throw new KeyNotFoundException($"Tài khoản id {userId} không tồn tại.");

        // 1. Admin không tự khóa chính mình
        if (adminUserId == userId)
            throw new ForbiddenException("Bạn không thể tạm ngưng tài khoản của chính mình.");

        // 2. Không khóa tài khoản đã bị khóa
        if (user.AccountStatus == AccountConstants.Statuses.Suspended)
            throw new InvalidOperationException("Tài khoản đã bị tạm ngưng trước đó.");

        // 3. Không khóa Admin cuối cùng
        var userRoleNames = await _accountRepo.GetUserRoleNamesAsync(userId);
        if (userRoleNames.Any(r => r.Equals(AccountConstants.Roles.Admin, StringComparison.OrdinalIgnoreCase)))
        {
            var remainingActiveAdmins = await _accountRepo.CountActiveAdminsAsync(excludeUserId: userId);
            if (remainingActiveAdmins == 0)
                throw new InvalidOperationException("Không thể tạm ngưng tài khoản của Admin cuối cùng trong hệ thống.");
        }

        var oldStatus = user.AccountStatus;
        var reason = dto.Reason.Trim().ToLowerInvariant();
        AccountStatusHistory history;

        await using var transaction = await _accountRepo.BeginTransactionAsync();
        try
        {
            // 4. Chỉ đổi Status — tuyệt đối không xóa bản ghi
            user.AccountStatus = AccountConstants.Statuses.Suspended;
            user.SuspensionReason = reason;
            user.SuspendedAt = DateTime.UtcNow;
            user.SuspendedById = adminUserId;
            user.UpdatedAt = DateTime.UtcNow;
            await _accountRepo.SaveChangesAsync();

            // 5. Ghi lịch sử trạng thái
            history = new AccountStatusHistory
            {
                UserId = userId,
                OldStatus = oldStatus,
                NewStatus = AccountConstants.Statuses.Suspended,
                Reason = reason,
                Notes = string.IsNullOrWhiteSpace(dto.Notes) ? null : dto.Notes.Trim(),
                ChangedBy = adminUserId,
                ChangedAt = DateTime.UtcNow,
                NotificationStatus = AccountConstants.NotificationStatus.None
            };
            await _historyRepo.AddStatusHistoryAsync(history);
            await _historyRepo.SaveChangesAsync();

            // 6. Thu hồi toàn bộ refresh token (kết thúc phiên)
            await _refreshTokenRepo.RevokeAllUserTokensAsync(userId, "AccountSuspended");

            await transaction.CommitAsync();
        }
        catch
        {
            await transaction.RollbackAsync();
            throw;
        }

        // 7. Đồng bộ cache trạng thái để chặn ngay ở Middleware Pipeline
        InvalidateUserCache(userId);

        // 8. Gửi email — thất bại KHÔNG rollback trạng thái, chỉ ghi NotificationStatus = Failed
        var sent = await _notificationService.SendAccountSuspendedAsync(
            user.Email, user.FullName, reason, dto.Notes);

        await _historyRepo.UpdateNotificationStatusAsync(
            history.Id,
            sent ? AccountConstants.NotificationStatus.Sent : AccountConstants.NotificationStatus.Failed);

        _logger.LogInformation("Admin {AdminId} đã tạm ngưng tài khoản {UserId} (lý do: {Reason}, email: {Sent})",
            adminUserId, userId, reason, sent);

        var updated = await _accountRepo.GetByIdAsync(userId);
        return MapToDto(updated ?? user);
    }

    // ─────────────────────────────────────────────
    // RESTORE ACCOUNT
    // ─────────────────────────────────────────────

    public async Task<AccountDto> RestoreAsync(int userId, RestoreAccountDto dto, int adminUserId)
    {
        var user = await _accountRepo.GetTrackedByIdAsync(userId)
                   ?? throw new KeyNotFoundException($"Tài khoản id {userId} không tồn tại.");

        // 1. Chỉ khôi phục tài khoản đang Suspended
        if (user.AccountStatus != AccountConstants.Statuses.Suspended)
            throw new InvalidOperationException("Tài khoản không ở trạng thái tạm ngưng, không thể khôi phục.");

        var oldStatus = user.AccountStatus;
        var reason = string.IsNullOrWhiteSpace(dto.Reason) ? null : dto.Reason.Trim();
        AccountStatusHistory history;

        await using var transaction = await _accountRepo.BeginTransactionAsync();
        try
        {
            // 2. Đổi Status về Active — KHÔNG tự động cấp quyền Admin
            user.AccountStatus = AccountConstants.Statuses.Active;
            user.SuspensionReason = null;
            user.SuspendedAt = null;
            user.SuspendedById = null;
            user.UpdatedAt = DateTime.UtcNow;
            await _accountRepo.SaveChangesAsync();

            // 3. Ghi lịch sử trạng thái
            history = new AccountStatusHistory
            {
                UserId = userId,
                OldStatus = oldStatus,
                NewStatus = AccountConstants.Statuses.Active,
                Reason = reason ?? "restore",
                Notes = null,
                ChangedBy = adminUserId,
                ChangedAt = DateTime.UtcNow,
                NotificationStatus = AccountConstants.NotificationStatus.None
            };
            await _historyRepo.AddStatusHistoryAsync(history);
            await _historyRepo.SaveChangesAsync();

            await transaction.CommitAsync();
        }
        catch
        {
            await transaction.RollbackAsync();
            throw;
        }

        // 4. Đồng bộ cache trạng thái
        InvalidateUserCache(userId);

        // 5. Gửi email — thất bại KHÔNG rollback, chỉ ghi NotificationStatus = Failed
        var sent = await _notificationService.SendAccountRestoredAsync(user.Email, user.FullName, reason);

        await _historyRepo.UpdateNotificationStatusAsync(
            history.Id,
            sent ? AccountConstants.NotificationStatus.Sent : AccountConstants.NotificationStatus.Failed);

        _logger.LogInformation("Admin {AdminId} đã khôi phục tài khoản {UserId} (email: {Sent})",
            adminUserId, userId, sent);

        if (_inAppNotificationService != null
            && user.UserRoleUsers.Any(ur => !ur.Role.RoleName.Equals(AccountConstants.Roles.Admin, StringComparison.OrdinalIgnoreCase)))
        {
            await _inAppNotificationService.NotifyUserAsync(
                userId,
                "Tài khoản đã được khôi phục",
                $"Tài khoản {user.Code} đã được kích hoạt hoạt động trở lại.{(string.IsNullOrWhiteSpace(reason) ? string.Empty : $" Lý do: {reason}")}",
                "Account",
                userId.ToString(),
                skipEmail: true);
        }

        var updated = await _accountRepo.GetByIdAsync(userId);
        return MapToDto(updated ?? user);
    }

    // ─────────────────────────────────────────────
    // BATCH IMPORT ACCOUNTS FROM EXCEL / CSV (OR-04 / UC34)
    // ─────────────────────────────────────────────

    private static readonly Regex BatchUsernameRegex = new(@"^[a-zA-Z0-9._\-]+$", RegexOptions.Compiled);
    private static readonly Regex BatchEmailRegex = new(@"^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$", RegexOptions.Compiled);
    private static readonly Regex BatchPhoneRegex = new(@"^[0-9+\-\s]*$", RegexOptions.Compiled);

    public byte[] GenerateImportTemplateExcel()
    {
        using var workbook = new XLWorkbook();
        var ws = workbook.Worksheets.Add("Accounts");

        var headers = new[]
        {
            "Username",
            "FullName",
            "Email",
            "Role",
            "Gender",
            "Phone",
            "Password"
        };

        for (var i = 0; i < headers.Length; i++)
        {
            var cell = ws.Cell(1, i + 1);
            cell.Value = headers[i];
            cell.Style.Font.Bold = true;
            cell.Style.Fill.BackgroundColor = XLColor.FromHtml("#EA580C");
            cell.Style.Font.FontColor = XLColor.White;
        }

        // Dòng mẫu hợp lệ 1 (Sinh viên)
        ws.Cell(2, 1).Value = "he180001";
        ws.Cell(2, 2).Value = "Nguyen Van An";
        ws.Cell(2, 3).Value = "annvhe180001@fpt.edu.vn";
        ws.Cell(2, 4).Value = "Student";
        ws.Cell(2, 5).Value = "Male";
        ws.Cell(2, 6).Value = "0901234567";
        ws.Cell(2, 7).Value = AccountConstants.DefaultStudentSignaturePassword;

        // Dòng mẫu hợp lệ 2 (Sinh viên Nữ)
        ws.Cell(3, 1).Value = "he180002";
        ws.Cell(3, 2).Value = "Tran Thi Binh";
        ws.Cell(3, 3).Value = "binhtthe180002@fpt.edu.vn";
        ws.Cell(3, 4).Value = "Student";
        ws.Cell(3, 5).Value = "Female";
        ws.Cell(3, 6).Value = "0912345678";
        ws.Cell(3, 7).Value = AccountConstants.DefaultStudentSignaturePassword;

        // Dòng mẫu hợp lệ 3 (Bảo vệ)
        ws.Cell(4, 1).Value = "guard_dom_a";
        ws.Cell(4, 2).Value = "Le Van Cuong";
        ws.Cell(4, 3).Value = "cuonglv_guard@fpt.edu.vn";
        ws.Cell(4, 4).Value = "Guard";
        ws.Cell(4, 5).Value = "Male";
        ws.Cell(4, 6).Value = "0987654321";
        ws.Cell(4, 7).Value = "Fpt@2026";

        ws.Columns().AdjustToContents();

        using var ms = new MemoryStream();
        workbook.SaveAs(ms);
        return ms.ToArray();
    }

    public async Task<BatchImportPreviewResponseDto> PreviewBatchImportAsync(Stream fileStream, string fileName)
    {
        if (fileStream == null)
            throw new InvalidOperationException("Invalid file format or template. Please use the standard template (max 10 MB).");

        var ext = Path.GetExtension(fileName ?? string.Empty).ToLowerInvariant();
        if (ext != ".xlsx" && ext != ".csv")
            throw new InvalidOperationException("Invalid file format or template. Please use the standard template (.xlsx or .csv, max 10 MB).");

        List<BatchImportAccountRowDto> rawRows;
        try
        {
            rawRows = ext == ".csv"
                ? ParseCsvRows(fileStream)
                : ParseExcelRows(fileStream);
        }
        catch (InvalidOperationException)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Lỗi đọc file import tài khoản {FileName}", fileName);
            throw new InvalidOperationException("Invalid file format or template. Please use the standard template (max 10 MB).");
        }

        if (rawRows.Count == 0)
            throw new InvalidOperationException("File không chứa dòng dữ liệu nào. Vui lòng nhập ít nhất 1 dòng tài khoản vào file mẫu.");

        var previewRows = new List<BatchImportPreviewRowDto>();
        var seenUsernames = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var seenEmails = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);

        foreach (var raw in rawRows)
        {
            var errors = new List<string>();
            var username = (raw.Username ?? string.Empty).Trim();
            var fullName = (raw.FullName ?? string.Empty).Trim();
            var email = (raw.Email ?? string.Empty).Trim().ToLowerInvariant();
            var phone = string.IsNullOrWhiteSpace(raw.Phone) ? null : raw.Phone.Trim();
            var normalizedGender = NormalizeGender(raw.Gender, out var genderValid);
            var normalizedRole = NormalizeRole(raw.Role, out var roleValid);
            var isStudentRow = roleValid && string.Equals(normalizedRole, AccountConstants.Roles.Student, StringComparison.OrdinalIgnoreCase);
            var password = isStudentRow
                ? AccountConstants.DefaultStudentSignaturePassword
                : string.IsNullOrWhiteSpace(raw.Password) ? "Fpt@2026" : raw.Password.Trim();

            // 1. Validate Username
            if (string.IsNullOrWhiteSpace(username))
                errors.Add("Thiếu Mã định danh / Username");
            else if (username.Length > 50)
                errors.Add("Username vượt quá 50 ký tự");
            else if (!BatchUsernameRegex.IsMatch(username))
                errors.Add("Username chỉ được chứa chữ, số và ký tự . _ -");

            // 2. Validate FullName
            if (string.IsNullOrWhiteSpace(fullName))
                errors.Add("Thiếu Họ và tên");
            else if (fullName.Length > 100)
                errors.Add("Họ tên vượt quá 100 ký tự");

            // 3. Validate Email
            if (string.IsNullOrWhiteSpace(email))
                errors.Add("Thiếu Email");
            else if (email.Length > 100 || !BatchEmailRegex.IsMatch(email))
                errors.Add("Email không đúng định dạng");

            // 4. Validate Role
            if (!roleValid)
                errors.Add($"Vai trò '{raw.Role}' không hợp lệ (chỉ chấp nhận Student, Manager, Guard, Admin)");

            // 5. Validate Gender
            if (!genderValid)
                errors.Add($"Giới tính '{raw.Gender}' không hợp lệ (chỉ chấp nhận Male/Nam hoặc Female/Nữ)");

            // 6. Validate Phone
            if (!string.IsNullOrEmpty(phone) && (phone.Length > 20 || !BatchPhoneRegex.IsMatch(phone)))
                errors.Add("Số điện thoại không hợp lệ");

            // 7. Validate Password
            if (password.Length < 8 || !Regex.IsMatch(password, "[A-Z]") || !Regex.IsMatch(password, "[a-z]") || !Regex.IsMatch(password, "[0-9]"))
                errors.Add("Mật khẩu phải tối thiểu 8 ký tự, gồm chữ hoa, chữ thường và chữ số");

            // 8. Kiểm tra trùng lặp ngay trong file
            if (!string.IsNullOrWhiteSpace(username))
            {
                if (seenUsernames.TryGetValue(username, out var firstRow))
                    errors.Add($"Trùng Username '{username}' với dòng #{firstRow} trong file");
                else
                    seenUsernames[username] = raw.RowNumber;
            }

            if (!string.IsNullOrWhiteSpace(email))
            {
                if (seenEmails.TryGetValue(email, out var firstEmailRow))
                    errors.Add($"Trùng Email '{email}' với dòng #{firstEmailRow} trong file");
                else
                    seenEmails[email] = raw.RowNumber;
            }

            // 9. Kiểm tra trùng lặp trong CSDL
            if (errors.Count == 0)
            {
                var existsInDb = await _accountRepo.ExistsByUsernameOrEmailAsync(username, email);
                if (existsInDb)
                    errors.Add($"Username '{username}' hoặc Email '{email}' đã tồn tại trong hệ thống");
            }

            previewRows.Add(new BatchImportPreviewRowDto
            {
                RowNumber = raw.RowNumber,
                Username = username,
                FullName = fullName,
                Email = email,
                Phone = phone,
                Gender = normalizedGender,
                Role = normalizedRole,
                Password = password,
                IsValid = errors.Count == 0,
                Errors = errors
            });
        }

        var validCount = previewRows.Count(r => r.IsValid);
        var errorCount = previewRows.Count - validCount;

        return new BatchImportPreviewResponseDto
        {
            FileName = fileName ?? "accounts.xlsx",
            TotalRows = previewRows.Count,
            ValidRows = validCount,
            ErrorRows = errorCount,
            Rows = previewRows
        };
    }

    public async Task<BatchImportConfirmResponseDto> ConfirmBatchImportAsync(BatchImportConfirmRequestDto dto, int adminUserId)
    {
        if (dto == null || dto.Rows == null || dto.Rows.Count == 0)
            throw new InvalidOperationException("Không có dòng dữ liệu hợp lệ nào để nhập vào hệ thống.");

        var createdAccounts = new List<AccountDto>();
        var skippedRows = new List<BatchImportPreviewRowDto>();

        foreach (var row in dto.Rows)
        {
            var username = (row.Username ?? string.Empty).Trim();
            var fullName = (row.FullName ?? string.Empty).Trim();
            var email = (row.Email ?? string.Empty).Trim().ToLowerInvariant();
            var normalizedRole = NormalizeRole(row.Role, out var roleValid);
            var normalizedGender = NormalizeGender(row.Gender, out var genderValid);
            var isStudentRow = roleValid && string.Equals(normalizedRole, AccountConstants.Roles.Student, StringComparison.OrdinalIgnoreCase);
            var password = isStudentRow
                ? AccountConstants.DefaultStudentSignaturePassword
                : string.IsNullOrWhiteSpace(row.Password) ? "Fpt@2026" : row.Password.Trim();

            if (string.IsNullOrWhiteSpace(username) || string.IsNullOrWhiteSpace(fullName) || string.IsNullOrWhiteSpace(email) || !roleValid || !genderValid)
            {
                if (!dto.SkipInvalidRows)
                    throw new InvalidOperationException($"Dòng #{row.RowNumber} ({username}) chứa dữ liệu không hợp lệ.");

                skippedRows.Add(new BatchImportPreviewRowDto
                {
                    RowNumber = row.RowNumber,
                    Username = username,
                    FullName = fullName,
                    Email = email,
                    Phone = row.Phone,
                    Gender = normalizedGender,
                    Role = normalizedRole,
                    IsValid = false,
                    Errors = new List<string> { "Dữ liệu dòng không hợp lệ khi xác nhận nhập" }
                });
                continue;
            }

            try
            {
                var created = await CreateAsync(new CreateAccountDto
                {
                    Username = username,
                    FullName = fullName,
                    Email = email,
                    Password = password,
                    Phone = row.Phone,
                    Gender = normalizedGender,
                    Roles = new List<string> { normalizedRole }
                }, adminUserId);

                createdAccounts.Add(created);
            }
            catch (Exception ex)
            {
                if (!dto.SkipInvalidRows)
                    throw;

                skippedRows.Add(new BatchImportPreviewRowDto
                {
                    RowNumber = row.RowNumber,
                    Username = username,
                    FullName = fullName,
                    Email = email,
                    Phone = row.Phone,
                    Gender = normalizedGender,
                    Role = normalizedRole,
                    IsValid = false,
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        var totalSkipped = Math.Max(dto.SkippedErrorRows, 0) + skippedRows.Count;
        var totalRows = dto.TotalScannedRows > 0
            ? dto.TotalScannedRows
            : createdAccounts.Count + totalSkipped;

        _logger.LogInformation("Admin {AdminId} đã hoàn tất Batch Import tài khoản (OR-04): Tạo mới {CreatedCount}, Bỏ qua {SkippedCount}",
            adminUserId, createdAccounts.Count, totalSkipped);

        return new BatchImportConfirmResponseDto
        {
            TotalRows = totalRows,
            CreatedCount = createdAccounts.Count,
            SkippedCount = totalSkipped,
            CreatedAccounts = createdAccounts,
            SkippedRows = skippedRows
        };
    }

    private static List<BatchImportAccountRowDto> ParseExcelRows(Stream stream)
    {
        using var workbook = new XLWorkbook(stream);
        var ws = workbook.Worksheets.FirstOrDefault()
                 ?? throw new InvalidOperationException("Invalid file format or template. Please use the standard template (max 10 MB).");

        var lastRowUsed = ws.LastRowUsed()?.RowNumber() ?? 0;
        var lastColUsed = ws.LastColumnUsed()?.ColumnNumber() ?? 0;
        if (lastRowUsed < 1 || lastColUsed < 3)
            throw new InvalidOperationException("Invalid file format or template. Please use the standard template (max 10 MB).");

        var colMap = MapHeaderColumns(
            Enumerable.Range(1, lastColUsed)
                .Select(c => ws.Cell(1, c).GetString()?.Trim() ?? string.Empty)
                .ToList());

        var rows = new List<BatchImportAccountRowDto>();
        for (var r = 2; r <= lastRowUsed; r++)
        {
            var username = GetExcelCell(ws, r, colMap.UsernameCol);
            var fullName = GetExcelCell(ws, r, colMap.FullNameCol);
            var email = GetExcelCell(ws, r, colMap.EmailCol);
            var role = GetExcelCell(ws, r, colMap.RoleCol);
            var gender = GetExcelCell(ws, r, colMap.GenderCol);
            var phone = GetExcelCell(ws, r, colMap.PhoneCol);
            var password = GetExcelCell(ws, r, colMap.PasswordCol);

            if (string.IsNullOrWhiteSpace(username) &&
                string.IsNullOrWhiteSpace(fullName) &&
                string.IsNullOrWhiteSpace(email) &&
                string.IsNullOrWhiteSpace(role))
            {
                continue;
            }

            rows.Add(new BatchImportAccountRowDto
            {
                RowNumber = r,
                Username = username,
                FullName = fullName,
                Email = email,
                Role = string.IsNullOrWhiteSpace(role) ? "Student" : role,
                Gender = string.IsNullOrWhiteSpace(gender) ? "Male" : gender,
                Phone = phone,
                Password = password
            });
        }

        return rows;
    }

    private static string GetExcelCell(IXLWorksheet ws, int row, int col)
    {
        if (col <= 0) return string.Empty;
        return ws.Cell(row, col).GetString()?.Trim() ?? string.Empty;
    }

    private static List<BatchImportAccountRowDto> ParseCsvRows(Stream stream)
    {
        using var reader = new StreamReader(stream, Encoding.UTF8, detectEncodingFromByteOrderMarks: true, leaveOpen: true);
        var content = reader.ReadToEnd();
        var lines = content
            .Split(new[] { "\r\n", "\n" }, StringSplitOptions.None)
            .ToList();

        if (lines.Count == 0 || string.IsNullOrWhiteSpace(lines[0]))
            throw new InvalidOperationException("Invalid file format or template. Please use the standard template (max 10 MB).");

        var headerCells = SplitCsvLine(lines[0]);
        var colMap = MapHeaderColumns(headerCells);

        var rows = new List<BatchImportAccountRowDto>();
        for (var i = 1; i < lines.Count; i++)
        {
            if (string.IsNullOrWhiteSpace(lines[i])) continue;
            var cells = SplitCsvLine(lines[i]);
            string CellAt(int col) => col > 0 && col <= cells.Count ? cells[col - 1].Trim() : string.Empty;

            var username = CellAt(colMap.UsernameCol);
            var fullName = CellAt(colMap.FullNameCol);
            var email = CellAt(colMap.EmailCol);
            var role = CellAt(colMap.RoleCol);
            var gender = CellAt(colMap.GenderCol);
            var phone = CellAt(colMap.PhoneCol);
            var password = CellAt(colMap.PasswordCol);

            if (string.IsNullOrWhiteSpace(username) &&
                string.IsNullOrWhiteSpace(fullName) &&
                string.IsNullOrWhiteSpace(email) &&
                string.IsNullOrWhiteSpace(role))
            {
                continue;
            }

            rows.Add(new BatchImportAccountRowDto
            {
                RowNumber = i + 1,
                Username = username,
                FullName = fullName,
                Email = email,
                Role = string.IsNullOrWhiteSpace(role) ? "Student" : role,
                Gender = string.IsNullOrWhiteSpace(gender) ? "Male" : gender,
                Phone = phone,
                Password = password
            });
        }

        return rows;
    }

    private static List<string> SplitCsvLine(string line)
    {
        var result = new List<string>();
        var sb = new StringBuilder();
        var inQuotes = false;
        for (var i = 0; i < line.Length; i++)
        {
            var c = line[i];
            if (c == '"')
            {
                if (inQuotes && i + 1 < line.Length && line[i + 1] == '"')
                {
                    sb.Append('"');
                    i++;
                }
                else
                {
                    inQuotes = !inQuotes;
                }
            }
            else if (c == ',' && !inQuotes)
            {
                result.Add(sb.ToString());
                sb.Clear();
            }
            else
            {
                sb.Append(c);
            }
        }
        result.Add(sb.ToString());
        return result;
    }

    private sealed record HeaderColumnMap(
        int UsernameCol,
        int FullNameCol,
        int EmailCol,
        int RoleCol,
        int GenderCol,
        int PhoneCol,
        int PasswordCol);

    private static HeaderColumnMap MapHeaderColumns(List<string> headers)
    {
        int FindCol(params string[] aliases)
        {
            for (var i = 0; i < headers.Count; i++)
            {
                var h = (headers[i] ?? string.Empty).Trim().Replace(" ", "").Replace("_", "").ToLowerInvariant();
                if (aliases.Any(a => h == a || h.Contains(a)))
                    return i + 1;
            }
            return -1;
        }

        var usernameCol = FindCol("username", "code", "studentcode", "identificationcode", "mssv", "madinhdanh");
        var fullNameCol = FindCol("fullname", "name", "hoten", "hovaten");
        var emailCol = FindCol("email", "mail");
        var roleCol = FindCol("role", "roles", "systemrole", "vaitro");
        var genderCol = FindCol("gender", "sex", "gioitinh");
        var phoneCol = FindCol("phone", "phonenumber", "sdt", "sodienthoai");
        var passwordCol = FindCol("password", "matkhau", "initialpassword");

        if (usernameCol <= 0 || fullNameCol <= 0 || emailCol <= 0)
        {
            throw new InvalidOperationException("Invalid file format or template. Required columns: Username (or Code), FullName, Email.");
        }

        return new HeaderColumnMap(usernameCol, fullNameCol, emailCol, roleCol, genderCol, phoneCol, passwordCol);
    }

    private static string NormalizeRole(string? rawRole, out bool isValid)
    {
        var r = (rawRole ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(r))
        {
            isValid = true;
            return AccountConstants.Roles.Student;
        }

        switch (r.ToLowerInvariant())
        {
            case "student":
            case "sinh viên":
            case "sinhvien":
            case "sv":
                isValid = true;
                return AccountConstants.Roles.Student;
            case "manager":
            case "dom manager":
            case "quản lý":
            case "quản lý ktx":
            case "ban quản lý":
            case "quanly":
                isValid = true;
                return AccountConstants.Roles.Manager;
            case "guard":
            case "security guard":
            case "bảo vệ":
            case "baove":
                isValid = true;
                return AccountConstants.Roles.GuardRole;
            case "admin":
            case "administrator":
            case "quản trị viên":
            case "quantrivien":
                isValid = true;
                return AccountConstants.Roles.Admin;
            default:
                isValid = false;
                return r;
        }
    }

    private static string NormalizeGender(string? rawGender, out bool isValid)
    {
        var g = (rawGender ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(g))
        {
            isValid = true;
            return "Male";
        }

        switch (g.ToLowerInvariant())
        {
            case "male":
            case "nam":
            case "m":
                isValid = true;
                return "Male";
            case "female":
            case "nữ":
            case "nu":
            case "f":
                isValid = true;
                return "Female";
            default:
                isValid = false;
                return g;
        }
    }

    // ─────────────────────────────────────────────
    // HELPERS
    // ─────────────────────────────────────────────

    /// <summary>Xóa cache trạng thái/vai trò để thay đổi có hiệu lực ngay ở Middleware Pipeline.</summary>
    private void InvalidateUserCache(int userId)
    {
        _cache.Remove($"user_status_{userId}");
        _cache.Remove($"user_roles_{userId}");
    }

    private static AccountDto MapToDto(User user)
    {
        var dto = new AccountDto();
        CopyBase(dto, user);
        return dto;
    }

    private static void CopyBase(AccountDto dto, User user)
    {
        var roleNames = user.UserRoleUsers
            .Select(ur => ur.Role.RoleName)
            .ToList();

        dto.Id = user.Id;
        dto.Username = user.Code;
        dto.FullName = user.FullName;
        dto.Email = user.Email;
        dto.Phone = user.Phone;
        dto.Gender = user.Gender;
        dto.Status = user.AccountStatus;
        dto.SuspensionReason = user.SuspensionReason;
        dto.SuspendedAt = user.SuspendedAt;
        dto.SuspendedById = user.SuspendedById;
        dto.CreatedAt = user.CreatedAt;
        dto.UpdatedAt = user.UpdatedAt;
        dto.Roles = roleNames;
        dto.PrimaryRole = RoleHelper.ResolvePrimaryRole(roleNames);
    }
}
