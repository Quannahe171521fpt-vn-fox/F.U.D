using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using FUD.DTOs.Requests;
using FUD.Infrastructure.Auth;
using FUD.Infrastructure.Email;
using FUD.Infrastructure.Storage;
using FUD.Models;
using FUD.Repositories.Interfaces.Requests;
using FUD.Repositories.Interfaces.Violations;
using FUD.Services.Interfaces;
using FUD.Services.Interfaces.Requests;
using Microsoft.Extensions.Caching.Memory;

namespace FUD.Services.Requests
{
    public class RequestService : IRequestService
    {
        private readonly IRequestRepository _requestRepo;
        private readonly IViolationRepository _violationRepo;
        private readonly IFileStorage _fileStorage;
        private readonly IEmailSender _emailSender;
        private readonly IInAppNotificationService? _inAppNotificationService;
        private readonly Microsoft.Extensions.Configuration.IConfiguration? _configuration;
        private readonly IMemoryCache? _cache;
        private readonly INotificationRealtimeDispatcher? _realtimeDispatcher;
        private readonly IPasswordHasher _passwordHasher;

        private const decimal MonthlyElectricityQuota = 50m;
        private const decimal MonthlyWaterQuota = 3m;

        private static string Enc(string? v) => System.Net.WebUtility.HtmlEncode(v ?? string.Empty);

        private static string TruncDesc(string s) => s.Length > 250 ? s[..250] : s;

        private Task PushRealtimeAsync(IEnumerable<Notification> notifications) =>
            _realtimeDispatcher?.PushNotificationsAsync(notifications) ?? Task.CompletedTask;

        public RequestService(
            IRequestRepository requestRepo,
            IViolationRepository violationRepo,
            IFileStorage fileStorage,
            IEmailSender emailSender,
            IInAppNotificationService? inAppNotificationService = null,
            Microsoft.Extensions.Configuration.IConfiguration? configuration = null,
            IMemoryCache? cache = null,
            INotificationRealtimeDispatcher? realtimeDispatcher = null,
            IPasswordHasher? passwordHasher = null)
        {
            _requestRepo = requestRepo;
            _violationRepo = violationRepo;
            _fileStorage = fileStorage;
            _emailSender = emailSender;
            _inAppNotificationService = inAppNotificationService;
            _configuration = configuration;
            _cache = cache;
            _realtimeDispatcher = realtimeDispatcher;
            _passwordHasher = passwordHasher ?? new PasswordHasher();
        }

        public async Task<List<RequestItemDto>> GetAllRequestsAsync(string? requestType = null, string? status = null)
        {
            var requests = await _requestRepo.GetAllRequestsAsync(requestType, status);
            return await MapRequestsToDtosAsync(requests);
        }

        public async Task<List<RequestItemDto>> GetStudentRequestsAsync(int studentId)
        {
            var requests = await _requestRepo.GetStudentRequestsAsync(studentId);
            return await MapRequestsToDtosAsync(requests);
        }

        public async Task<BedTransferContextDto> GetBedTransferContextAsync(int studentId)
        {
            var studentUser = await _requestRepo.GetUserByIdAsync(studentId);
            if (studentUser == null)
            {
                return new BedTransferContextDto
                {
                    Eligible = false,
                    IneligibleReason = "Không tìm thấy thông tin tài khoản sinh viên."
                };
            }

            if (studentUser.AccountStatus == "Suspended" || !string.IsNullOrEmpty(studentUser.SuspensionReason))
            {
                return new BedTransferContextDto
                {
                    Eligible = false,
                    IneligibleReason = $"Tài khoản của bạn đang bị đình chỉ nội trú ({studentUser.SuspensionReason ?? "Vi phạm quy chế"})."
                };
            }

            var activeResidency = await _requestRepo.GetStudentActiveResidencyAsync(studentId);
            if (activeResidency == null)
            {
                return new BedTransferContextDto
                {
                    Eligible = false,
                    IneligibleReason = "Bạn chưa có đợt lưu trú nào đang hoạt động (Active) trong ký túc xá nên không thể yêu cầu chuyển giường."
                };
            }

            var prices = await _requestRepo.GetPublishedRoomPricesAsync(activeResidency.TermId);
            var currentDormId = activeResidency.Bed.Room.Block.DormId;
            var currentRoomTypeId = activeResidency.Bed.Room.RoomTypeId;
            prices.TryGetValue((currentDormId, currentRoomTypeId), out var currentPrice);

            var currentStayDto = new CurrentResidencyTransferDto
            {
                ResidencyId = activeResidency.Id,
                TermId = activeResidency.TermId,
                TermName = activeResidency.Term.Name,
                AcademicYear = activeResidency.Term.AcademicYear,
                TermStartDate = activeResidency.Term.StartDate,
                TermEndDate = activeResidency.Term.EndDate,
                DormName = activeResidency.Bed.Room.Block.Dorm.Name,
                BlockCode = activeResidency.Bed.Room.Block.Code,
                BlockName = activeResidency.Bed.Room.Block.Name,
                RoomId = activeResidency.Bed.RoomId,
                RoomNumber = activeResidency.Bed.Room.RoomNumber,
                RoomTypeName = activeResidency.Bed.Room.RoomType.Name,
                BedId = activeResidency.BedId,
                BedCode = activeResidency.Bed.BedCode,
                PositionInRoom = activeResidency.Bed.PositionInRoom,
                CheckInDate = activeResidency.CheckInDate,
                CurrentTermPrice = currentPrice > 0 ? currentPrice : null
            };

            if (await _requestRepo.HasOverdueInvoicesAsync(studentId))
            {
                return new BedTransferContextDto
                {
                    Eligible = false,
                    IneligibleReason = "Bạn đang có hóa đơn quá hạn thanh toán. Vui lòng thanh toán trước khi gửi yêu cầu chuyển giường.",
                    CurrentResidency = currentStayDto
                };
            }

            if (await _requestRepo.HasPendingBedTransferAsync(studentId, activeResidency.TermId))
            {
                return new BedTransferContextDto
                {
                    Eligible = false,
                    IneligibleReason = "Bạn đã có một đơn yêu cầu chuyển giường đang chờ xét duyệt trong học kỳ này.",
                    CurrentResidency = currentStayDto
                };
            }

            if (await _requestRepo.HasPendingCheckoutAsync(studentId, activeResidency.TermId))
            {
                return new BedTransferContextDto
                {
                    Eligible = false,
                    IneligibleReason = "Bạn đang có một đơn yêu cầu trả phòng đang chờ xử lý trong học kỳ này nên không thể chuyển giường.",
                    CurrentResidency = currentStayDto
                };
            }

            var availableBeds = await _requestRepo.GetAvailableBedsForTransferAsync(
                studentUser.Gender,
                activeResidency.BedId,
                activeResidency.TermId);

            var bedDtos = availableBeds.Select(b =>
            {
                prices.TryGetValue((b.Room.Block.DormId, b.Room.RoomTypeId), out var bedPrice);
                return new AvailableTransferBedDto
                {
                    BedId = b.Id,
                    BedCode = b.BedCode,
                    PositionInRoom = b.PositionInRoom,
                    RoomId = b.RoomId,
                    RoomNumber = b.Room.RoomNumber,
                    FloorLevel = b.Room.FloorLevel,
                    RoomTypeId = b.Room.RoomTypeId,
                    RoomTypeName = b.Room.RoomType.Name,
                    BedCapacity = b.Room.RoomType.BedCapacity,
                    BlockId = b.Room.BlockId,
                    BlockCode = b.Room.Block.Code,
                    BlockName = b.Room.Block.Name,
                    DormId = b.Room.Block.DormId,
                    DormCode = b.Room.Block.Dorm.Code,
                    DormName = b.Room.Block.Dorm.Name,
                    TermPrice = bedPrice > 0 ? bedPrice : null
                };
            }).ToList();

            return new BedTransferContextDto
            {
                Eligible = true,
                CurrentResidency = currentStayDto,
                AvailableBeds = bedDtos
            };
        }

        public async Task<RequestItemDto> CreateRequestAsync(int studentId, CreateRequestDto dto)
        {
            // Kiểm tra trạng thái tài khoản sinh viên: Nếu bị đình chỉ thì khóa toàn bộ quyền gửi đơn (Request), bao gồm Booking, BedTransfer, v.v.
            var studentUser = await _requestRepo.GetUserByIdAsync(studentId);
            if (studentUser != null && (studentUser.AccountStatus == "Suspended" || !string.IsNullOrEmpty(studentUser.SuspensionReason)))
            {
                throw new InvalidOperationException(
                    $"Tài khoản của bạn đã bị ĐÌNH CHỈ NỘI TRÚ ({studentUser.SuspensionReason ?? "Đình chỉ nội trú do vi phạm quy chế"}). " +
                    "Hệ thống đã khóa toàn bộ quyền gửi đơn từ & booking giữ chỗ. Chỉ khi Ban Quản lý mở lại tài khoản bạn mới có thể thực hiện thao tác tiếp.");
            }

            if (dto.RequestType == "BedTransfer")
            {
                return await CreateBedTransferInternalAsync(studentId, studentUser, dto);
            }

            if (dto.RequestType == "Checkout")
            {
                return await CreateCheckoutInternalAsync(studentId, studentUser, dto);
            }

            if (string.Equals(dto.RequestType, "Complaint", StringComparison.OrdinalIgnoreCase))
            {
                throw new ArgumentException("Chức năng khiếu nại đã ngừng hỗ trợ.");
            }

            int termId = dto.TermId ?? 0;
            if (termId == 0)
            {
                var activeTerm = await _requestRepo.GetCurrentActiveTermAsync();
                if (activeTerm == null)
                    throw new InvalidOperationException("Không tìm thấy học kỳ hoạt động.");
                termId = activeTerm.Id;
            }

            var request = new Request
            {
                StudentId = studentId,
                TermId = termId,
                RequestType = dto.RequestType,
                Status = "Pending",
                Reason = dto.Reason ?? dto.Content,
                CreatedTime = DateTime.UtcNow,
            };

            await _requestRepo.CreateRequestAsync(request);

            var reloaded = await _requestRepo.GetRequestByIdAsync(request.Id);

            if (_inAppNotificationService != null)
            {
                var studentLabel = studentUser != null
                    ? $"{studentUser.FullName} ({studentUser.Code})"
                    : (reloaded?.Student?.User != null
                        ? $"{reloaded.Student.User.FullName} ({reloaded.Student.User.Code})"
                        : $"SV #{studentId}");
                var reqCode = $"REQ-{request.Id:D6}";
                var title = dto.RequestType switch
                {
                    "Checkout" => $"Yêu cầu trả phòng mới ({reqCode})",
                    _ => $"Đơn yêu cầu mới ({reqCode})"
                };
                var kindLabel = dto.RequestType == "Checkout"
                    ? "trả phòng"
                    : "yêu cầu";
                var content = $"Sinh viên {studentLabel} vừa gửi đơn {kindLabel}. Lý do: {request.Reason ?? "Không có"}.";

                await _inAppNotificationService.NotifyRolesAsync(
                    new[] { AccountConstants.Roles.Manager },
                    title,
                    content,
                    "Request",
                    request.Id.ToString());
            }

            return MapToDto(reloaded!);
        }

        private async Task<RequestItemDto> CreateBedTransferInternalAsync(int studentId, User? studentUser, CreateRequestDto dto)
        {
            if (!dto.ToBedId.HasValue || dto.ToBedId.Value <= 0)
            {
                throw new InvalidOperationException("Vui lòng chọn giường đích muốn chuyển đến.");
            }

            var reason = (dto.Reason ?? dto.Content)?.Trim();
            if (string.IsNullOrWhiteSpace(reason))
            {
                throw new InvalidOperationException("Vui lòng nhập lý do chuyển giường.");
            }

            var activeResidency = await _requestRepo.GetStudentActiveResidencyAsync(studentId);
            if (activeResidency == null)
            {
                throw new InvalidOperationException("Bạn chưa có đợt lưu trú nào đang hoạt động (Active) để thực hiện chuyển giường.");
            }

            if (await _requestRepo.HasOverdueInvoicesAsync(studentId))
            {
                throw new InvalidOperationException("Sinh viên đang có hóa đơn quá hạn, không thể gửi yêu cầu chuyển giường.");
            }

            if (await _requestRepo.HasPendingBedTransferAsync(studentId, activeResidency.TermId))
            {
                throw new InvalidOperationException("Bạn đã có một đơn yêu cầu chuyển giường đang chờ xét duyệt trong học kỳ này.");
            }

            if (await _requestRepo.HasPendingCheckoutAsync(studentId, activeResidency.TermId))
            {
                throw new InvalidOperationException("Bạn đang có một đơn yêu cầu trả phòng đang chờ xử lý trong học kỳ này nên không thể chuyển giường.");
            }

            var toBed = await _requestRepo.GetBedWithLocationByIdAsync(dto.ToBedId.Value);
            if (toBed == null)
            {
                throw new InvalidOperationException("Không tìm thấy giường đích được chọn.");
            }

            if (toBed.Id == activeResidency.BedId)
            {
                throw new InvalidOperationException("Giường đích phải khác với giường bạn đang ở hiện tại.");
            }

            if (toBed.Status != "Free"
                || toBed.Room.Status != "Active"
                || toBed.Room.Block.Status != "Active"
                || toBed.Room.Block.Dorm.Status != "Active")
            {
                throw new InvalidOperationException("Giường đích hiện không ở trạng thái trống (Free) hoặc khu/phòng không hoạt động.");
            }

            if (studentUser != null && !string.Equals(studentUser.Gender, toBed.Room.Block.GenderType, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Giới tính sinh viên không khớp với khu (Block) của giường đích.");
            }

            if (!await _requestRepo.IsBedAvailableForTransferAsync(toBed.Id, activeResidency.TermId))
            {
                throw new InvalidOperationException("Giường đích đã có sinh viên khác giữ chỗ hoặc đang chờ chuyển đến.");
            }

            if (dto.TransferDate.HasValue)
            {
                var todayVn = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
                if (dto.TransferDate.Value < todayVn)
                {
                    throw new InvalidOperationException(
                        $"Ngày dự kiến chuyển giường phải sau ngày hiện tại (từ ngày {todayVn:dd/MM/yyyy} trở đi).");
                }
                if (dto.TransferDate.Value > activeResidency.Term.EndDate)
                {
                    throw new InvalidOperationException(
                        $"Ngày dự kiến chuyển phải nằm trong thời gian của học kỳ hiện tại (không vượt quá ngày {activeResidency.Term.EndDate:dd/MM/yyyy}).");
                }
            }

            var now = DateTime.UtcNow;
            var request = new Request
            {
                StudentId = studentId,
                TermId = activeResidency.TermId,
                RequestType = "BedTransfer",
                Status = "Pending",
                Reason = reason,
                CreatedTime = now
            };

            var transferRequest = new BedTransferRequest
            {
                FromResidencyId = activeResidency.Id,
                FromBedId = activeResidency.BedId,
                ToBedId = toBed.Id,
                TransferReason = reason,
                TransferDate = dto.TransferDate
            };

            var log = new RequestLog
            {
                FromStatus = null,
                ToStatus = "Pending",
                Note = $"Sinh viên gửi yêu cầu chuyển từ giường {activeResidency.Bed.BedCode} sang giường {toBed.BedCode}.",
                ChangeTime = now,
                ChangedById = studentId
            };

            toBed.Status = "Pending Transfer";
            await _requestRepo.CreateBedTransferRequestAsync(request, transferRequest, log);

            if (_inAppNotificationService != null)
            {
                var reqCode = $"REQ-{request.Id:D6}";
                var studentLabel = studentUser != null
                    ? $"{studentUser.FullName} ({studentUser.Code})"
                    : $"SV #{studentId}";

                await _inAppNotificationService.NotifyRolesAsync(
                    new[] { AccountConstants.Roles.Manager },
                    $"Yêu cầu chuyển giường mới ({reqCode})",
                    $"Sinh viên {studentLabel} yêu cầu chuyển từ giường {activeResidency.Bed.BedCode} sang giường {toBed.BedCode}.",
                    "Request",
                    request.Id.ToString());
            }

            var reloaded = await _requestRepo.GetRequestByIdAsync(request.Id);
            return MapToDto(reloaded!);
        }

        public async Task<List<GuardLookupDto>> GetGuardsAsync(int? dormId = null)
        {
            var guards = await _requestRepo.GetGuardsAsync(dormId);
            return guards.Select(g => new GuardLookupDto
            {
                UserId = g.UserId,
                FullName = g.User?.FullName ?? string.Empty,
                GuardCode = g.User?.Code ?? string.Empty,
                PhoneNumber = g.User?.Phone,
                AssignedDormId = g.DormId,
                AssignedDormName = g.Dorm?.Name ?? string.Empty
            }).ToList();
        }

        public async Task<List<TransferInspectionTaskDto>> GetGuardTransferInspectionsAsync(int guardUserId)
        {
            var tasks = await _requestRepo.GetTransferInspectionTasksForGuardAsync(guardUserId);
            var roomIds = tasks
                .Where(t => t.BedTransferRequest?.FromBed != null)
                .Select(t => t.BedTransferRequest!.FromBed.RoomId)
                .Distinct()
                .ToList();

            var prevReadingsByRoom = new Dictionary<int, Dictionary<string, decimal>>();
            var midMonthReadingsCache = new Dictionary<int, List<MeterReading>>();
            var residenciesCache = new Dictionary<(int RoomId, int TermId), List<Residency>>();
            foreach (var roomId in roomIds)
            {
                prevReadingsByRoom[roomId] = await _requestRepo.GetLatestRoomMeterReadingsAsync(roomId);
                midMonthReadingsCache[roomId] = await _requestRepo.GetRoomMidMonthReadingsAsync(roomId) ?? new List<MeterReading>();
            }

            var result = new List<TransferInspectionTaskDto>(tasks.Count);
            foreach (var t in tasks)
            {
                var roomId = t.BedTransferRequest!.FromBed.RoomId;
                prevReadingsByRoom.TryGetValue(roomId, out var prev);
                var quotas = await ResolveBedTransferQuotasAsync(t, midMonthReadingsCache, residenciesCache);
                result.Add(MapToGuardTaskDto(t, prev, quotas));
            }
            return result;
        }

        public async Task<StudentInspectionConfirmationResponseDto> VerifyStudentInspectionConfirmationAsync(
            int requestId,
            int guardUserId,
            string password)
        {
            if (string.IsNullOrWhiteSpace(password))
                throw new ArgumentException("Vui lòng nhập mật khẩu của sinh viên để xác nhận.");

            var req = await _requestRepo.GetRequestByIdAsync(requestId);
            if (req == null)
                throw new KeyNotFoundException("Không tìm thấy đơn yêu cầu.");

            if (req.RequestType == "BedTransfer" && req.BedTransferRequest != null)
            {
                if (req.Status != "Approved")
                    throw new InvalidOperationException("Chỉ có thể xác nhận khi đơn chuyển giường đã được Quản lý duyệt Bước 1 (Approved).");

                var bt = req.BedTransferRequest;
                if (bt.AssignedGuardId != guardUserId)
                    throw new InvalidOperationException("Bạn không phải Bảo vệ được phân công kiểm tra đơn chuyển giường này.");

                if (req.Handover != null || (bt.MeterReadings != null && bt.MeterReadings.Count > 0))
                    throw new InvalidOperationException("Đơn chuyển giường này đã được kiểm tra và lập biên bản bàn giao trước đó.");
            }
            else if (req.RequestType == "Checkout" && req.CheckoutRequest != null)
            {
                if (req.Status != "Pending" && req.Status != "Approved")
                    throw new InvalidOperationException("Chỉ có thể xác nhận khi đơn trả phòng đang chờ xử lý (Pending) hoặc đã duyệt Bước 1 (Approved).");

                var co = req.CheckoutRequest;
                if (co.AssignedGuardId.HasValue && co.AssignedGuardId != guardUserId)
                    throw new InvalidOperationException("Bạn không phải Bảo vệ được phân công kiểm tra đơn trả phòng này.");

                if (!co.AssignedGuardId.HasValue)
                {
                    var guard = await _requestRepo.GetGuardByUserIdAsync(guardUserId);
                    var roomDormId = co.Residency?.Bed?.Room?.Block?.DormId ?? 0;
                    if (guard == null || (roomDormId > 0 && guard.DormId != roomDormId))
                        throw new InvalidOperationException("Bạn không phải Bảo vệ phụ trách tòa KTX của đơn trả phòng này.");
                }

                if (req.Handover != null || (co.MeterReadings != null && co.MeterReadings.Count > 0))
                    throw new InvalidOperationException("Đơn trả phòng này đã được kiểm tra và lập biên bản bàn giao trước đó.");
            }
            else
            {
                throw new InvalidOperationException("Đơn yêu cầu không hỗ trợ xác nhận kiểm tra.");
            }

            var studentUser = req.Student?.User;
            InspectionConfirmationTokenHelper.VerifyStudentPasswordOrThrow(
                password,
                studentUser,
                $"insp_pwd_fail:{requestId}:{guardUserId}",
                _passwordHasher,
                _cache);

            var (token, expiresAtUtc) = InspectionConfirmationTokenHelper.IssueToken(
                _configuration,
                "request",
                req.Id,
                req.StudentId,
                guardUserId);

            return new StudentInspectionConfirmationResponseDto
            {
                Verified = true,
                ConfirmationToken = token,
                ExpiresAtUtc = expiresAtUtc,
                StudentName = studentUser!.FullName,
                StudentCode = studentUser.Code
            };
        }

        public async Task<TransferInspectionTaskDto> SubmitTransferInspectionAsync(
            int requestId,
            int guardUserId,
            SubmitTransferInspectionDto dto)
        {
            var req = await _requestRepo.GetRequestByIdAsync(requestId);
            if (req == null)
                throw new KeyNotFoundException("Không tìm thấy đơn chuyển giường.");

            if (req.RequestType != "BedTransfer" || req.BedTransferRequest == null)
                throw new InvalidOperationException("Đơn yêu cầu không phải loại chuyển giường.");

            if (req.Status != "Approved")
                throw new InvalidOperationException("Chỉ có thể lập biên bản kiểm tra khi đơn chuyển giường đã được Quản lý duyệt Bước 1 (Approved).");

            var bt = req.BedTransferRequest;
            if (bt.AssignedGuardId != guardUserId)
                throw new InvalidOperationException("Bạn không phải Bảo vệ được phân công kiểm tra đơn chuyển giường này.");

            if (req.Handover != null || (bt.MeterReadings != null && bt.MeterReadings.Count > 0))
                throw new InvalidOperationException("Đơn chuyển giường này đã được kiểm tra và lập biên bản bàn giao trước đó.");

            if (!dto.GuardConfirmed)
                throw new InvalidOperationException("Vui lòng nhấn xác nhận của Bảo vệ trước khi hoàn tất kiểm tra.");

            if (!InspectionConfirmationTokenHelper.ValidateToken(_configuration, dto.StudentConfirmationToken, "request", req.Id, req.StudentId, guardUserId))
                throw new InvalidOperationException("Bắt buộc có xác nhận bằng mật khẩu hợp lệ của sinh viên trước khi hoàn tất kiểm tra.");

            var fromRoomId = bt.FromBed.RoomId;
            var prevReadings = await _requestRepo.GetLatestRoomMeterReadingsAsync(fromRoomId);
            var prevElec = prevReadings.GetValueOrDefault("Electricity", 0m);
            var prevWater = prevReadings.GetValueOrDefault("Water", 0m);

            if (dto.CurrentElectricityReading < 0 || dto.CurrentWaterReading < 0)
                throw new InvalidOperationException("Chỉ số điện, nước không được nhỏ hơn 0.");

            if (dto.CurrentElectricityReading < prevElec)
                throw new InvalidOperationException($"Chỉ số điện hiện tại ({dto.CurrentElectricityReading}) không được nhỏ hơn chỉ số cũ ({prevElec}).");

            if (dto.CurrentWaterReading < prevWater)
                throw new InvalidOperationException($"Chỉ số nước hiện tại ({dto.CurrentWaterReading}) không được nhỏ hơn chỉ số cũ ({prevWater}).");

            string? validElecUrl;
            string? validWaterUrl;
            try
            {
                validElecUrl = FUD.Services.Utilities.MeterEvidenceUrlValidator.ValidateOrNull(dto.ElectricityEvidenceImageUrl, _configuration);
                validWaterUrl = FUD.Services.Utilities.MeterEvidenceUrlValidator.ValidateOrNull(dto.WaterEvidenceImageUrl, _configuration);
            }
            catch (ArgumentException ex)
            {
                throw new InvalidOperationException(ex.Message);
            }

            var roomEquipments = await _requestRepo.GetRoomAndBedEquipmentsAsync(fromRoomId, bt.FromBedId);
            var validEquipMap = roomEquipments.ToDictionary(e => e.Id);

            var allowedConditions = new HashSet<string>(StringComparer.Ordinal) { "Good", "Damaged", "Missing" };
            var handoverItems = new List<HandoverItem>();
            var equipmentUpdates = new List<(int EquipmentId, string Condition, string? Note)>();
            var seenEquipIds = new HashSet<int>();

            foreach (var itemInput in dto.Items ?? new List<TransferInspectionItemInputDto>())
            {
                if (!seenEquipIds.Add(itemInput.EquipmentId))
                    continue;

                if (!validEquipMap.ContainsKey(itemInput.EquipmentId))
                    throw new InvalidOperationException($"Thiết bị #{itemInput.EquipmentId} không thuộc phòng/giường cũ của sinh viên.");

                if (!allowedConditions.Contains(itemInput.ItemCondition))
                    throw new InvalidOperationException($"Tình trạng thiết bị '{itemInput.ItemCondition}' không hợp lệ (chỉ chấp nhận Good, Damaged, Missing).");

                if (itemInput.CompensationAmount < 0)
                    throw new InvalidOperationException("Số tiền bồi thường thiết bị không được âm.");

                var compensation = itemInput.ItemCondition == "Good" ? 0m : Math.Round(itemInput.CompensationAmount, 2);
                var note = string.IsNullOrWhiteSpace(itemInput.Description) ? null : itemInput.Description.Trim();

                handoverItems.Add(new HandoverItem
                {
                    EquipmentId = itemInput.EquipmentId,
                    ItemCondition = itemInput.ItemCondition,
                    Note = note,
                    CompensationAmount = compensation
                });

                if (itemInput.ItemCondition == "Damaged")
                {
                    equipmentUpdates.Add((itemInput.EquipmentId, "Broken", note));
                }
                else if (itemInput.ItemCondition == "Missing")
                {
                    equipmentUpdates.Add((itemInput.EquipmentId, "Broken", note ?? "Thất lạc khi bàn giao chuyển giường"));
                }
            }

            var now = DateTime.UtcNow;
            var totalCompensation = handoverItems.Sum(i => i.CompensationAmount);
            var hasDamageOrMissing = handoverItems.Any(i => i.ItemCondition != "Good");
            var trimmedNote = string.IsNullOrWhiteSpace(dto.Note) ? null : dto.Note.Trim();

            var handover = new Handover
            {
                HandoverType = "BedTransfer",
                RequestId = req.Id,
                ResidencyId = null,
                RoomId = fromRoomId,
                GuardId = guardUserId,
                BelongingsRemainingFlag = false,
                BelongingsNote = trimmedNote,
                HasDamageOrMissingFlag = hasDamageOrMissing,
                TotalCompensation = totalCompensation,
                Status = "Completed",
                StudentAcceptedFlag = true,
                StudentAcceptedTime = now,
                CreatedTime = now,
                CompletedTime = now
            };

            var meterReadings = new List<MeterReading>
            {
                new MeterReading
                {
                    RoomId = fromRoomId,
                    TransferRequestId = req.Id,
                    MeterType = "Electricity",
                    PreviousValue = prevElec,
                    CurrentValue = dto.CurrentElectricityReading,
                    Source = "Handover",
                    Status = "Recorded",
                    RecordedById = guardUserId,
                    RecordedTime = now,
                    Note = trimmedNote,
                    EvidenceImageUrl = validElecUrl
                },
                new MeterReading
                {
                    RoomId = fromRoomId,
                    TransferRequestId = req.Id,
                    MeterType = "Water",
                    PreviousValue = prevWater,
                    CurrentValue = dto.CurrentWaterReading,
                    Source = "Handover",
                    Status = "Recorded",
                    RecordedById = guardUserId,
                    RecordedTime = now,
                    Note = trimmedNote,
                    EvidenceImageUrl = validWaterUrl
                }
            };

            var utilityPrices = await _requestRepo.GetUtilityPricesByTermAsync(req.TermId);
            var residentCount = await _requestRepo.GetActiveRoomResidentCountAsync(fromRoomId, req.TermId);
            var roomMidMonthReadings = await _requestRepo.GetRoomMidMonthReadingsAsync(fromRoomId) ?? new List<MeterReading>();
            var roomResidencies = await _requestRepo.GetRoomTermResidenciesAsync(fromRoomId, req.TermId)
                ?? req.BedTransferRequest?.FromBed?.Room?.Beds?.SelectMany(b => b.Residencies).ToList()
                ?? new List<Residency>();
            var nowVnDate = DateOnly.FromDateTime(now.AddHours(7));
            var elecQuota = CalculateRemainingQuotaPerStudent("Electricity", nowVnDate, null, roomMidMonthReadings, roomResidencies, req.TermId, residentCount);
            var waterQuota = CalculateRemainingQuotaPerStudent("Water", nowVnDate, null, roomMidMonthReadings, roomResidencies, req.TermId, residentCount);
            var elecCons = Math.Max(0m, dto.CurrentElectricityReading - prevElec);
            var waterCons = Math.Max(0m, dto.CurrentWaterReading - prevWater);
            var elecBillable = Math.Max(0m, Math.Round((elecCons / Math.Max(1, residentCount)) - elecQuota, 2, MidpointRounding.AwayFromZero));
            var waterBillable = Math.Max(0m, Math.Round((waterCons / Math.Max(1, residentCount)) - waterQuota, 2, MidpointRounding.AwayFromZero));
            var elecShare = Math.Round(elecBillable * utilityPrices.GetValueOrDefault("Electricity", 0m), 2);
            var waterShare = Math.Round(waterBillable * utilityPrices.GetValueOrDefault("Water", 0m), 2);
            var requestCode = $"REQ-{req.Id:D6}";

            var log = new RequestLog
            {
                RequestId = req.Id,
                FromStatus = req.Status,
                ToStatus = req.Status,
                Note = $"Bảo vệ và Sinh viên đã xác nhận hoàn tất kiểm tra chuyển giường. Điện: {prevElec:0.##}→{dto.CurrentElectricityReading:0.##} (miễn {elecQuota:0.##} kWh/SV, tính tiền {elecBillable:0.##} kWh/SV), Nước: {prevWater:0.##}→{dto.CurrentWaterReading:0.##} (miễn {waterQuota:0.##} m³/SV, tính tiền {waterBillable:0.##} m³/SV). Tiền điện/nước sau định mức ({residentCount} SV): {(elecShare + waterShare):N0}đ. Bồi thường thiết bị: {totalCompensation:N0}đ.",
                ChangeTime = now,
                ChangedById = guardUserId
            };

            var notifications = new List<Notification>
            {
                new Notification
                {
                    UserId = req.StudentId,
                    Channel = "InApp",
                    Title = $"Đã lập biên bản kiểm tra chuyển giường ({requestCode})",
                    Content = $"Bảo vệ đã hoàn tất kiểm tra phòng {bt.FromBed.Room?.RoomNumber} với sự xác nhận của Sinh viên và Bảo vệ. Điện nước chốt: {(elecShare + waterShare):N0}đ, bồi thường thiết bị: {totalCompensation:N0}đ. Đơn đang chờ Quản lý phát hành hóa đơn và chuyển giường.",
                    ReferenceType = "Request",
                    ReferenceId = req.Id.ToString(),
                    ReadFlag = false,
                    SentTime = now
                }
            };

            if (req.ProcessedById.HasValue)
            {
                notifications.Add(new Notification
                {
                    UserId = req.ProcessedById.Value,
                    Channel = "InApp",
                    Title = $"Biên bản kiểm tra chuyển giường đã sẵn sàng ({requestCode})",
                    Content = $"Bảo vệ đã gửi biên bản kiểm tra & chỉ số điện nước cuối cho đơn {requestCode}. Tổng điện/nước + bồi thường: {(elecShare + waterShare + totalCompensation):N0}đ. Vui lòng xem xét và hoàn tất chuyển giường.",
                    ReferenceType = "Request",
                    ReferenceId = req.Id.ToString(),
                    ReadFlag = false,
                    SentTime = now
                });
            }

            await _requestRepo.SubmitTransferInspectionAsync(req, handover, handoverItems, meterReadings, equipmentUpdates, log, notifications);
            await PushRealtimeAsync(notifications);

            var reloaded = await _requestRepo.GetRequestByIdAsync(requestId) ?? req;
            if (reloaded.Handover == null)
            {
                handover.HandoverItems = handoverItems;
                reloaded.Handover = handover;
            }
            if (reloaded.BedTransferRequest != null && reloaded.BedTransferRequest.MeterReadings.Count == 0)
            {
                reloaded.BedTransferRequest.MeterReadings = meterReadings;
            }

            var submittedQuotas = new Dictionary<string, decimal>
            {
                ["Electricity"] = elecQuota,
                ["Water"] = waterQuota
            };
            return MapToGuardTaskDto(reloaded, prevReadings, submittedQuotas);
        }

        public async Task<RequestItemDto> ProcessRequestAsync(int requestId, int managerId, ProcessRequestDto dto)
        {
            var req = await _requestRepo.GetRequestByIdAsync(requestId);
            if (req == null)
                throw new KeyNotFoundException("Không tìm thấy đơn yêu cầu.");

            if (req.RequestType == "BedTransfer")
            {
                return await ProcessBedTransferRequestAsync(req, managerId, dto);
            }

            if (req.RequestType == "Checkout")
            {
                return await ProcessCheckoutRequestAsync(req, managerId, dto);
            }

            req.Status = dto.Decision;
            req.ProcessedById = managerId;
            req.ProcessedTime = DateTime.UtcNow;

            if (dto.Decision == "Rejected")
            {
                req.RejectReason = dto.Note;
            }

            await _requestRepo.UpdateRequestAsync(req);

            if (_inAppNotificationService != null)
            {
                var reqCode = $"REQ-{req.Id:D6}";
                var decisionText = dto.Decision == "Approved" ? "được chấp thuận" : "bị từ chối";
                var noteText = string.IsNullOrWhiteSpace(dto.Note)
                    ? string.Empty
                    : $" Ghi chú từ Ban Quản lý: {dto.Note.Trim()}.";

                await _inAppNotificationService.NotifyUserAsync(
                    req.StudentId,
                    $"Đơn yêu cầu {reqCode} đã {decisionText}",
                    $"Đơn {req.RequestType} ({reqCode}) của bạn đã {decisionText}.{noteText}",
                    "Request",
                    req.Id.ToString());
            }

            return MapToDto(req);
        }

        private async Task<List<RequestItemDto>> MapRequestsToDtosAsync(List<Request> requests)
        {
            var readingsCache = new Dictionary<int, List<MeterReading>>();
            var residenciesCache = new Dictionary<(int RoomId, int TermId), List<Residency>>();
            var result = new List<RequestItemDto>(requests.Count);
            foreach (var req in requests)
            {
                Dictionary<string, decimal>? quotas = null;
                if (req.BedTransferRequest != null && req.BedTransferRequest.MeterReadings.Count > 0)
                {
                    quotas = await ResolveBedTransferQuotasAsync(req, readingsCache, residenciesCache);
                }
                result.Add(MapToDto(req, quotas));
            }
            return result;
        }

        private async Task<RequestItemDto> MapRequestToDtoAsync(Request req)
        {
            Dictionary<string, decimal>? quotas = null;
            if (req.BedTransferRequest != null && req.BedTransferRequest.MeterReadings.Count > 0)
            {
                quotas = await ResolveBedTransferQuotasAsync(req);
            }
            return MapToDto(req, quotas);
        }

        private async Task<Dictionary<string, decimal>> ResolveBedTransferQuotasAsync(
            Request req,
            Dictionary<int, List<MeterReading>>? readingsCache = null,
            Dictionary<(int RoomId, int TermId), List<Residency>>? residenciesCache = null)
        {
            var bt = req.BedTransferRequest!;
            var roomId = bt.FromBed?.RoomId ?? 0;
            var residentCount = CountRoomTransferResidents(req);
            var fallbackResidencies = bt.FromBed?.Room?.Beds?.SelectMany(b => b.Residencies).ToList() ?? new List<Residency>();

            List<MeterReading> roomMidMonthReadings;
            List<Residency> roomResidencies;
            if (roomId > 0)
            {
                if (readingsCache != null && readingsCache.TryGetValue(roomId, out var cachedReadings))
                {
                    roomMidMonthReadings = cachedReadings;
                }
                else
                {
                    roomMidMonthReadings = await _requestRepo.GetRoomMidMonthReadingsAsync(roomId) ?? new List<MeterReading>();
                    if (readingsCache != null) readingsCache[roomId] = roomMidMonthReadings;
                }

                var key = (roomId, req.TermId);
                if (residenciesCache != null && residenciesCache.TryGetValue(key, out var cachedResidencies))
                {
                    roomResidencies = cachedResidencies;
                }
                else
                {
                    roomResidencies = await _requestRepo.GetRoomTermResidenciesAsync(roomId, req.TermId) ?? fallbackResidencies;
                    if (residenciesCache != null) residenciesCache[key] = roomResidencies;
                }
            }
            else
            {
                roomMidMonthReadings = new List<MeterReading>();
                roomResidencies = fallbackResidencies;
            }

            var todayVn = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
            var elecMr = bt.MeterReadings?.FirstOrDefault(m => string.Equals(m.MeterType, "Electricity", StringComparison.OrdinalIgnoreCase));
            var waterMr = bt.MeterReadings?.FirstOrDefault(m => string.Equals(m.MeterType, "Water", StringComparison.OrdinalIgnoreCase));

            var elecTargetDate = elecMr != null ? DateOnly.FromDateTime(elecMr.RecordedTime.AddHours(7)) : todayVn;
            var waterTargetDate = waterMr != null ? DateOnly.FromDateTime(waterMr.RecordedTime.AddHours(7)) : todayVn;

            return new Dictionary<string, decimal>
            {
                ["Electricity"] = CalculateRemainingQuotaPerStudent("Electricity", elecTargetDate, elecMr, roomMidMonthReadings, roomResidencies, req.TermId, residentCount),
                ["Water"] = CalculateRemainingQuotaPerStudent("Water", waterTargetDate, waterMr, roomMidMonthReadings, roomResidencies, req.TermId, residentCount)
            };
        }

        private static decimal GetBaseMonthlyQuota(string meterType) =>
            string.Equals(meterType, "Electricity", StringComparison.OrdinalIgnoreCase)
                ? MonthlyElectricityQuota
                : string.Equals(meterType, "Water", StringComparison.OrdinalIgnoreCase)
                    ? MonthlyWaterQuota
                    : 0m;

        private static decimal CalculateRemainingQuotaPerStudent(
            string meterType,
            DateOnly targetDateVn,
            MeterReading? currentReading,
            IEnumerable<MeterReading>? roomMidMonthReadings,
            IEnumerable<Residency>? roomResidencies,
            int termId,
            int fallbackResidentCount)
        {
            var baseQuota = GetBaseMonthlyQuota(meterType);
            if (baseQuota <= 0m || roomMidMonthReadings == null)
                return baseQuota;

            var priorReadings = roomMidMonthReadings
                .Where(r =>
                    string.Equals(r.MeterType, meterType, StringComparison.OrdinalIgnoreCase)
                    && r.BillingPeriodId == null
                    && (r.TransferRequestId != null || r.CheckoutRequestId != null)
                    && r.RecordedTime.AddHours(7).Year == targetDateVn.Year
                    && r.RecordedTime.AddHours(7).Month == targetDateVn.Month
                    && (currentReading == null || (
                        r.Id != currentReading.Id
                        && (currentReading.TransferRequestId == null || r.TransferRequestId != currentReading.TransferRequestId)
                        && (r.RecordedTime < currentReading.RecordedTime
                            || (r.RecordedTime == currentReading.RecordedTime && r.Id < currentReading.Id)))))
                .OrderBy(r => r.RecordedTime)
                .ThenBy(r => r.Id)
                .ToList();

            decimal remaining = baseQuota;
            var residencyList = roomResidencies?.ToList() ?? new List<Residency>();

            foreach (var prior in priorReadings)
            {
                var priorDate = DateOnly.FromDateTime(prior.RecordedTime.AddHours(7));
                var priorResCount = residencyList.Count(res =>
                    res.TermId == termId
                    && (!res.CheckInDate.HasValue || res.CheckInDate.Value <= priorDate)
                    && (!res.ActualCheckOutDate.HasValue || res.ActualCheckOutDate.Value >= priorDate));
                if (priorResCount <= 0)
                {
                    priorResCount = Math.Max(1, fallbackResidentCount);
                }

                var priorCons = Math.Max(0m, prior.Consumption ?? (prior.CurrentValue - prior.PreviousValue));
                var priorPerStudent = priorCons / priorResCount;
                var usedByPrior = Math.Min(remaining, priorPerStudent);
                remaining = Math.Max(0m, remaining - usedByPrior);
            }

            return Math.Round(remaining, 2, MidpointRounding.AwayFromZero);
        }

        private static RequestItemDto MapToDto(Request req) => MapToDto(req, null);

        private static RequestItemDto MapToDto(Request req, Dictionary<string, decimal>? transferFreeQuotas)
        {
            var res = req.Student?.Residencies?.FirstOrDefault();
            var roomInfo = res?.Bed?.Room != null ? $"P.{res.Bed.Room.RoomNumber} ({res.Bed.Room.Block?.Name})" : "Chưa xếp phòng";

            var dto = new RequestItemDto
            {
                Id = req.Id,
                RequestCode = $"REQ-{req.Id:D6}",
                StudentId = req.StudentId,
                StudentName = req.Student?.User?.FullName ?? string.Empty,
                StudentCode = req.Student?.User?.Code ?? string.Empty,
                RoomInfo = roomInfo,
                RequestType = req.RequestType,
                Status = req.Status,
                Reason = req.Reason,
                RejectReason = req.RejectReason,
                CreatedTime = req.CreatedTime,
                ProcessedTime = req.ProcessedTime,
                ProcessedByName = req.ProcessedBy?.User?.FullName,
                StudentAccountStatus = req.Student?.User?.AccountStatus ?? "Active",
                SuspensionReason = req.Student?.User?.SuspensionReason,
            };

            if (req.BedTransferRequest != null)
            {
                dto.BedTransfer = BuildBedTransferDetailDto(req, transferFreeQuotas);
            }

            if (req.CheckoutRequest != null)
            {
                dto.Checkout = BuildCheckoutDetailDto(req);
            }

            return dto;
        }

        private async Task<RequestItemDto> ProcessBedTransferRequestAsync(Request req, int managerId, ProcessRequestDto dto)
        {
            var bt = req.BedTransferRequest
                ?? throw new InvalidOperationException("Không tìm thấy thông tin chi tiết đơn chuyển giường.");

            if (dto.Decision != "Approved" && dto.Decision != "Rejected" && dto.Decision != "Completed")
            {
                throw new InvalidOperationException("Quyết định xử lý không hợp lệ cho đơn chuyển giường (chỉ chấp nhận Approved, Rejected, Completed).");
            }

            var requestCode = $"REQ-{req.Id:D6}";
            var now = DateTime.UtcNow;

            if (dto.Decision == "Rejected")
            {
                if (req.Status != "Pending" && req.Status != "Approved")
                {
                    throw new InvalidOperationException("Chỉ có thể từ chối đơn chuyển giường đang chờ xử lý hoặc đang trong quá trình kiểm tra.");
                }

                if (string.IsNullOrWhiteSpace(dto.Note))
                {
                    throw new InvalidOperationException("Vui lòng nhập lý do từ chối đơn chuyển giường.");
                }

                var previousStatus = req.Status;
                var rejectReason = dto.Note.Trim();
                req.Status = "Rejected";
                req.RejectReason = rejectReason;
                req.ProcessedById = managerId;
                req.ProcessedTime = now;

                var log = new RequestLog
                {
                    RequestId = req.Id,
                    FromStatus = previousStatus,
                    ToStatus = "Rejected",
                    Note = $"Quản lý từ chối đơn chuyển giường: {rejectReason}. Giường đích đã được giải phóng về trạng thái trống.",
                    ChangeTime = now,
                    ChangedById = managerId
                };

                var notification = new Notification
                {
                    UserId = req.StudentId,
                    Channel = "InApp",
                    Title = $"Đơn chuyển giường {requestCode} bị từ chối",
                    Content = $"Yêu cầu chuyển giường từ {bt.FromBed?.BedCode} sang {bt.ToBed?.BedCode} đã bị từ chối. Lý do: {rejectReason}.",
                    ReferenceType = "Request",
                    ReferenceId = req.Id.ToString(),
                    ReadFlag = false,
                    SentTime = now
                };

                await _requestRepo.RejectBedTransferAsync(req, log, notification);
                await PushRealtimeAsync(new[] { notification });

                await TrySendEmailAsync(
                    req.Student?.User?.Email,
                    $"[KTX FUD] Thông báo từ chối đơn chuyển giường {requestCode}",
                    $@"<div style='font-family: Arial, sans-serif; line-height: 1.6; color: #333;'>
                        <h2 style='color: #dc2626;'>Đơn chuyển giường bị từ chối</h2>
                        <p>Xin chào <strong>{Enc(req.Student?.User?.FullName)}</strong>,</p>
                        <p>Đơn yêu cầu chuyển giường <strong>{Enc(requestCode)}</strong> của bạn đã bị Ban Quản lý từ chối.</p>
                        <div style='background: #fef2f2; border-left: 4px solid #dc2626; padding: 12px; margin: 16px 0;'>
                            <p><strong>Giường hiện tại:</strong> {Enc(bt.FromBed?.BedCode)} - P.{Enc(bt.FromBed?.Room?.RoomNumber)}</p>
                            <p><strong>Giường đăng ký chuyển:</strong> {Enc(bt.ToBed?.BedCode)} - P.{Enc(bt.ToBed?.Room?.RoomNumber)}</p>
                            <p><strong>Lý do từ chối:</strong> {Enc(rejectReason)}</p>
                        </div>
                        <p>Bạn vẫn tiếp tục lưu trú tại giường hiện tại.</p>
                    </div>");

                var reloadedReject = await _requestRepo.GetRequestByIdAsync(req.Id) ?? req;
                return MapToDto(reloadedReject);
            }

            if (dto.Decision == "Approved")
            {
                if (req.Status != "Pending")
                {
                    throw new InvalidOperationException("Đơn chuyển giường không ở trạng thái Chờ xử lý (Pending) để duyệt Bước 1.");
                }

                var oldDormId = bt.FromBed?.Room?.Block?.DormId ?? 0;
                Guard? guard;
                if (dto.AssignedGuardId.HasValue && dto.AssignedGuardId.Value > 0)
                {
                    guard = await _requestRepo.GetGuardByUserIdAsync(dto.AssignedGuardId.Value);
                    if (oldDormId > 0 && guard.DormId != oldDormId)
                    {
                        throw new InvalidOperationException("Chỉ được phân công Bảo vệ đang phụ trách tòa KTX phòng cũ của sinh viên.");
                    }
                }
                else
                {
                    if (oldDormId <= 0)
                    {
                        throw new InvalidOperationException("Không xác định được tòa KTX phòng cũ để tự động phân công Bảo vệ.");
                    }

                    var dormGuards = await _requestRepo.GetGuardsAsync(oldDormId);
                    guard = dormGuards.FirstOrDefault(g => g.DormId == oldDormId);
                    if (guard == null)
                    {
                        throw new InvalidOperationException("Tòa KTX phòng cũ của sinh viên hiện chưa có Bảo vệ đang hoạt động để phân công.");
                    }
                }

                var term = bt.FromResidency?.Term ?? req.Term
                    ?? throw new InvalidOperationException("Không xác định được học kỳ của đợt lưu trú hiện tại.");

                var todayVn = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
                var transferDate = dto.TransferDate ?? bt.TransferDate ?? todayVn;
                if (transferDate > term.EndDate)
                {
                    throw new InvalidOperationException("Ngày chuyển giường không được vượt quá ngày kết thúc học kỳ.");
                }

                var roomPrices = await _requestRepo.GetPublishedRoomPricesAsync(req.TermId);
                var oldRoomTypeId = bt.FromBed?.Room?.RoomTypeId ?? 0;
                var newDormId = bt.ToBed?.Room?.Block?.DormId ?? 0;
                var newRoomTypeId = bt.ToBed?.Room?.RoomTypeId ?? 0;

                roomPrices.TryGetValue((oldDormId, oldRoomTypeId), out var oldRoomPrice);
                roomPrices.TryGetValue((newDormId, newRoomTypeId), out var newRoomPrice);

                var totalTermDays = Math.Max(1, term.EndDate.DayNumber - term.StartDate.DayNumber);
                var stayStart = bt.FromResidency?.CheckInDate is DateOnly ci && ci > term.StartDate
                    ? ci
                    : term.StartDate;
                var clampedTransferDate = transferDate < stayStart ? stayStart : transferDate;

                var daysStayed = Math.Clamp(clampedTransferDate.DayNumber - stayStart.DayNumber, 0, totalTermDays);
                var daysRemaining = Math.Max(0, term.EndDate.DayNumber - clampedTransferDate.DayNumber);
                var oldDailyRate = Math.Round(oldRoomPrice / totalTermDays, 2);
                var newDailyRate = Math.Round(newRoomPrice / totalTermDays, 2);

                var paidFromInvoices = await _requestRepo.GetStudentPaidRoomAmountAsync(req.StudentId, req.TermId);
                var amountAlreadyPaid = paidFromInvoices > 0m ? paidFromInvoices : oldRoomPrice;

                bt.TransferDate = transferDate;
                bt.AssignedGuardId = guard.UserId;
                bt.ReviewedById = managerId;
                bt.ReviewedTime = now;
                bt.OldBedDailyRate = oldDailyRate;
                bt.NewBedDailyRate = newDailyRate;
                bt.DaysStayed = daysStayed;
                bt.DaysRemaining = daysRemaining;
                bt.AmountAlreadyPaid = amountAlreadyPaid;

                req.Status = "Approved";
                req.ProcessedById = managerId;
                req.ProcessedTime = now;

                var log = new RequestLog
                {
                    RequestId = req.Id,
                    FromStatus = "Pending",
                    ToStatus = "Approved",
                    Note = $"Quản lý duyệt Bước 1, chốt ngày chuyển {transferDate:dd/MM/yyyy} và phân công Bảo vệ {guard.User?.FullName} kiểm tra phòng cũ."
                           + (string.IsNullOrWhiteSpace(dto.Note) ? string.Empty : $" Ghi chú: {dto.Note.Trim()}"),
                    ChangeTime = now,
                    ChangedById = managerId
                };

                var guardDisplayName = guard.User?.FullName ?? $"#{guard.UserId}";
                var notifications = new List<Notification>
                {
                    new Notification
                    {
                        UserId = req.StudentId,
                        Channel = "InApp",
                        Title = $"Đơn chuyển giường {requestCode} đã được chấp thuận Bước 1",
                        Content = $"Ban Quản lý đã duyệt đơn chuyển sang giường {bt.ToBed?.BedCode} (ngày {transferDate:dd/MM/yyyy}). Bảo vệ {guardDisplayName} sẽ kiểm tra thiết bị phòng cũ và chốt chỉ số điện nước cùng bạn.",
                        ReferenceType = "Request",
                        ReferenceId = req.Id.ToString(),
                        ReadFlag = false,
                        SentTime = now
                    },
                    new Notification
                    {
                        UserId = guard.UserId,
                        Channel = "InApp",
                        Title = $"Nhiệm vụ kiểm tra chuyển giường mới ({requestCode})",
                        Content = $"Bạn được phân công kiểm tra phòng {bt.FromBed?.Room?.RoomNumber} - Giường {bt.FromBed?.BedCode} cho sinh viên {req.Student?.User?.FullName} (ngày dự kiến {transferDate:dd/MM/yyyy}).",
                        ReferenceType = "Request",
                        ReferenceId = req.Id.ToString(),
                        ReadFlag = false,
                        SentTime = now
                    }
                };

                await _requestRepo.ApproveBedTransferStep1Async(req, bt, log, notifications);
                await PushRealtimeAsync(notifications);

                await TrySendEmailAsync(
                    req.Student?.User?.Email,
                    $"[KTX FUD] Chấp thuận Bước 1 đơn chuyển giường {requestCode}",
                    $@"<div style='font-family: Arial, sans-serif; line-height: 1.6; color: #333;'>
                        <h2 style='color: #2563eb;'>Đơn chuyển giường đã được chấp thuận Bước 1</h2>
                        <p>Xin chào <strong>{Enc(req.Student?.User?.FullName)}</strong>,</p>
                        <p>Ban Quản lý KTX đã chấp thuận yêu cầu chuyển giường <strong>{Enc(requestCode)}</strong> và phân công cán bộ Bảo vệ phối hợp kiểm tra bàn giao phòng cũ.</p>
                        <div style='background: #eff6ff; border-left: 4px solid #2563eb; padding: 12px; margin: 16px 0;'>
                            <p><strong>Giường cũ:</strong> {Enc(bt.FromBed?.BedCode)} - P.{Enc(bt.FromBed?.Room?.RoomNumber)}</p>
                            <p><strong>Giường mới:</strong> {Enc(bt.ToBed?.BedCode)} - P.{Enc(bt.ToBed?.Room?.RoomNumber)}</p>
                            <p><strong>Ngày chuyển dự kiến:</strong> {transferDate:dd/MM/yyyy}</p>
                            <p><strong>Bảo vệ phụ trách:</strong> {Enc(guardDisplayName)} ({Enc(guard.User?.Phone ?? "N/A")})</p>
                        </div>
                        <p>Vui lòng phối hợp cùng Bảo vệ và bạn cùng phòng để kiểm tra thiết bị, chốt điện nước phòng cũ trước khi Quản lý phát hành hóa đơn và cập nhật giường mới.</p>
                    </div>");

                var reloadedApprove = await _requestRepo.GetRequestByIdAsync(req.Id);
                if (reloadedApprove == null)
                {
                    bt.AssignedGuard = guard;
                    reloadedApprove = req;
                }
                return MapToDto(reloadedApprove);
            }

            // Decision == "Completed" (Manager Bước 2: Phát hành hóa đơn & cập nhật Residency/Bed)
            if (req.Status != "Approved")
            {
                throw new InvalidOperationException("Đơn chuyển giường phải ở trạng thái Đã duyệt Bước 1 (Approved) trước khi hoàn tất chuyển giường.");
            }

            if (req.Handover == null)
            {
                throw new InvalidOperationException("Chưa có biên bản kiểm tra phòng cũ & chốt điện nước từ Bảo vệ. Không thể hoàn tất chuyển giường.");
            }

            var transferFreeQuotas = await ResolveBedTransferQuotasAsync(req);
            var detail = BuildBedTransferDetailDto(req, transferFreeQuotas);
            var positiveProrate = detail.PriceDifference.HasValue && detail.PriceDifference.Value > 0m
                ? Math.Round(detail.PriceDifference.Value, 2)
                : 0m;
            var refundDue = detail.PriceDifference.HasValue && detail.PriceDifference.Value < 0m
                ? Math.Round(Math.Abs(detail.PriceDifference.Value), 2)
                : 0m;
            var utilityShareTotal = Math.Round(detail.UtilityShareAmount ?? 0m, 2);
            var compensationTotal = Math.Round(req.Handover.TotalCompensation, 2);

            var today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
            var dueDate = today.AddDays(7);
            var suffix = now.Ticks.ToString()[^6..];
            var invoices = new List<Invoice>();

            if (positiveProrate > 0m || utilityShareTotal > 0m)
            {
                var transferInvoice = new Invoice
                {
                    InvoiceNumber = $"INV-TRF-{req.Id}-{suffix}",
                    StudentId = req.StudentId,
                    TermId = req.TermId,
                    InvoiceType = positiveProrate > 0m ? "BedTransfer" : "Utility",
                    TransferRequestId = req.Id,
                    Amount = Math.Round(positiveProrate + utilityShareTotal, 2),
                    Status = "Unpaid",
                    IssuedTime = now,
                    DueDate = dueDate
                };

                if (positiveProrate > 0m)
                {
                    transferInvoice.InvoiceItems.Add(new InvoiceItem
                    {
                        Description = $"Chênh lệch phí giường chuyển giữa kỳ ({bt.FromBed?.BedCode} → {bt.ToBed?.BedCode}, {detail.DaysRemaining ?? 0} ngày còn lại)",
                        Quantity = 1m,
                        UnitPrice = positiveProrate,
                        Amount = positiveProrate
                    });
                }

                foreach (var mr in detail.MeterReadings.Where(m => m.StudentShareCost > 0m))
                {
                    var label = mr.MeterType == "Electricity" ? "Điện" : "Nước";
                    var unit = mr.MeterType == "Electricity" ? "kWh" : "m³";
                    var share = Math.Round(mr.StudentShareCost, 2);
                    var perStudent = Math.Round(mr.Consumption / Math.Max(1, mr.ResidentCount), 2, MidpointRounding.AwayFromZero);
                    transferInvoice.InvoiceItems.Add(new InvoiceItem
                    {
                        Description = TruncDesc($"Tiền {label} chốt khi rời P.{bt.FromBed?.Room?.RoomNumber} ({mr.Consumption:0.##} {unit} / {mr.ResidentCount} SV = {perStudent:0.##} {unit}/SV - ĐM {mr.FreeQuota:0.##} {unit} = vượt {mr.BillableConsumption:0.##} {unit})"),
                        Quantity = mr.BillableConsumption > 0m ? mr.BillableConsumption : 1m,
                        UnitPrice = mr.BillableConsumption > 0m && mr.UnitPrice > 0m ? mr.UnitPrice : share,
                        Amount = share
                    });
                }

                if (transferInvoice.InvoiceItems.Count > 0)
                {
                    transferInvoice.Amount = transferInvoice.InvoiceItems.Sum(i => i.Amount);
                    invoices.Add(transferInvoice);
                }
            }

            if (compensationTotal > 0m)
            {
                var compInvoice = new Invoice
                {
                    InvoiceNumber = $"INV-CMP-{req.Id}-{suffix}",
                    StudentId = req.StudentId,
                    TermId = req.TermId,
                    InvoiceType = "Compensation",
                    HandoverId = req.Handover.Id,
                    Amount = compensationTotal,
                    Status = "Unpaid",
                    IssuedTime = now,
                    DueDate = dueDate
                };

                foreach (var item in req.Handover.HandoverItems.Where(i => i.CompensationAmount > 0m))
                {
                    var equipName = item.Equipment?.Catalog?.Name ?? item.Equipment?.AssetCode ?? $"Thiết bị #{item.EquipmentId}";
                    var itemAmount = Math.Round(item.CompensationAmount, 2);
                    compInvoice.InvoiceItems.Add(new InvoiceItem
                    {
                        Description = $"Bồi thường hư hỏng/mất thiết bị: {equipName} ({item.ItemCondition})",
                        Quantity = 1m,
                        UnitPrice = itemAmount,
                        Amount = itemAmount
                    });
                }

                if (compInvoice.InvoiceItems.Count > 0)
                {
                    compInvoice.Amount = compInvoice.InvoiceItems.Sum(i => i.Amount);
                    invoices.Add(compInvoice);
                }
            }

            var transferTerm = bt.FromResidency?.Term ?? req.Term;
            var actualTransferDate = bt.TransferDate ?? today;
            var termEnd = transferTerm?.EndDate ?? actualTransferDate;
            var newCheckInDate = actualTransferDate > termEnd ? termEnd : actualTransferDate;

            var newResidency = new Residency
            {
                StudentId = req.StudentId,
                BedId = bt.ToBedId,
                TermId = req.TermId,
                RegistrationType = "Transfer",
                Status = "Active",
                CheckInDate = newCheckInDate,
                PlannedCheckOutDate = termEnd
            };

            req.Status = "Completed";
            req.ProcessedById = managerId;
            req.ProcessedTime = now;

            var totalBilled = invoices.Sum(i => i.Amount);
            var invoiceCodes = invoices.Count > 0
                ? string.Join(", ", invoices.Select(i => $"{i.InvoiceNumber} ({i.Amount:N0}đ)"))
                : "Không phát sinh công nợ";

            var completeLog = new RequestLog
            {
                RequestId = req.Id,
                FromStatus = "Approved",
                ToStatus = "Completed",
                Note = $"Quản lý hoàn tất chuyển giường ({bt.FromBed?.BedCode} → {bt.ToBed?.BedCode}). Hóa đơn phát hành: {invoiceCodes}."
                       + (refundDue > 0m ? $" Ghi nhận chênh lệch hoàn trả dự kiến: {refundDue:N0}đ." : string.Empty)
                       + (string.IsNullOrWhiteSpace(dto.Note) ? string.Empty : $" Ghi chú: {dto.Note.Trim()}"),
                ChangeTime = now,
                ChangedById = managerId
            };

            var completeNotification = new Notification
            {
                UserId = req.StudentId,
                Channel = "InApp",
                Title = $"Hoàn tất chuyển giường ({requestCode}) - Giường mới {bt.ToBed?.BedCode}",
                Content = $"Yêu cầu chuyển giường sang P.{bt.ToBed?.Room?.RoomNumber} - Giường {bt.ToBed?.BedCode} đã hoàn tất."
                          + (totalBilled > 0m ? $" Hóa đơn công nợ đã phát hành và đẩy sang mục Thanh toán hóa đơn: {invoiceCodes} (hạn thanh toán {dueDate:dd/MM/yyyy})." : " Không có khoản công nợ phát sinh.")
                          + (refundDue > 0m ? $" Số tiền chênh lệch giảm phòng ({refundDue:N0}đ) sẽ được Ban Quản lý đối soát hoàn/cấn trừ." : string.Empty),
                ReferenceType = "Request",
                ReferenceId = req.Id.ToString(),
                ReadFlag = false,
                SentTime = now
            };

            var invoiceNotifications = invoices.Select(inv =>
            {
                var typeTitle = inv.InvoiceType == "Compensation"
                    ? "Hóa đơn bồi thường chuyển giường"
                    : inv.InvoiceType == "Utility"
                        ? "Hóa đơn điện nước chốt chuyển giường"
                        : "Hóa đơn phí chuyển giường";

                return new Notification
                {
                    UserId = req.StudentId,
                    Channel = "InApp",
                    Title = $"{typeTitle} ({inv.InvoiceNumber})",
                    Content = $"Ban Quản lý đã phát hành hóa đơn {inv.InvoiceNumber} ({inv.Amount:N0}đ) từ đơn chuyển giường {requestCode}, hạn thanh toán {inv.DueDate:dd/MM/yyyy}. Bấm để mở mục Thanh toán hóa đơn.",
                    ReferenceType = "Invoice",
                    ReferenceId = null,
                    ReadFlag = false,
                    SentTime = now
                };
            }).ToList();

            await _requestRepo.CompleteBedTransferAsync(
                req,
                bt,
                bt.FromResidencyId,
                bt.FromBedId,
                bt.ToBedId,
                actualTransferDate,
                newResidency,
                invoices,
                req.Handover.Id,
                managerId,
                string.IsNullOrWhiteSpace(dto.Note) ? null : dto.Note.Trim(),
                completeLog,
                completeNotification,
                invoiceNotifications);

            await PushRealtimeAsync(invoiceNotifications.Prepend(completeNotification));

            var paymentGuidanceHtml = totalBilled > 0m
                ? "<p>Hóa đơn công nợ đã được đẩy sang mục <strong>Thanh toán hóa đơn</strong> trên Cổng Sinh viên F.U.D. Vui lòng truy cập để quét mã VietQR và hoàn tất thanh toán đúng hạn.</p>"
                : "<p>Đơn chuyển giường không phát sinh khoản công nợ cần thanh toán.</p>";

            await TrySendEmailAsync(
                req.Student?.User?.Email,
                $"[KTX FUD] Hoàn tất chuyển giường {requestCode} - Nhận giường mới {bt.ToBed?.BedCode}",
                $@"<div style='font-family: Arial, sans-serif; line-height: 1.6; color: #333;'>
                    <h2 style='color: #16a34a;'>Hoàn tất chuyển giường giữa kỳ</h2>
                    <p>Xin chào <strong>{Enc(req.Student?.User?.FullName)}</strong>,</p>
                    <p>Ban Quản lý Ký túc xá xác nhận đã hoàn tất thủ tục chuyển giường <strong>{Enc(requestCode)}</strong> cho bạn.</p>
                    <div style='background: #f0fdf4; border-left: 4px solid #16a34a; padding: 12px; margin: 16px 0;'>
                        <p><strong>Giường cũ (đã trả):</strong> {Enc(bt.FromBed?.BedCode)} - P.{Enc(bt.FromBed?.Room?.RoomNumber)} ({Enc(bt.FromBed?.Room?.Block?.Dorm?.Name)})</p>
                        <p><strong>Giường mới (đang lưu trú):</strong> {Enc(bt.ToBed?.BedCode)} - P.{Enc(bt.ToBed?.Room?.RoomNumber)} ({Enc(bt.ToBed?.Room?.Block?.Dorm?.Name)})</p>
                        <p><strong>Ngày hiệu lực:</strong> {newCheckInDate:dd/MM/yyyy}</p>
                        <p><strong>Hóa đơn công nợ:</strong> {Enc(invoiceCodes)}</p>
                    </div>
                    {paymentGuidanceHtml}
                </div>");

            var reloadedComplete = await _requestRepo.GetRequestByIdAsync(req.Id) ?? req;
            return await MapRequestToDtoAsync(reloadedComplete);
        }

        private static BedTransferDetailDto BuildBedTransferDetailDto(Request req, Dictionary<string, decimal>? freeQuotas = null)
        {
            var bt = req.BedTransferRequest!;
            var oldBedAmount = bt.OldBedAmount ?? (bt.OldBedDailyRate.HasValue && bt.DaysStayed.HasValue
                ? Math.Round(bt.OldBedDailyRate.Value * bt.DaysStayed.Value, 2)
                : (decimal?)null);
            var newBedAmount = bt.NewBedAmount ?? (bt.NewBedDailyRate.HasValue && bt.DaysRemaining.HasValue
                ? Math.Round(bt.NewBedDailyRate.Value * bt.DaysRemaining.Value, 2)
                : (decimal?)null);
            var totalAmount = bt.TotalAmount ?? (oldBedAmount.HasValue && newBedAmount.HasValue
                ? Math.Round(oldBedAmount.Value + newBedAmount.Value, 2)
                : (decimal?)null);
            var priceDifference = bt.PriceDifference ?? (totalAmount.HasValue && bt.AmountAlreadyPaid.HasValue
                ? Math.Round(totalAmount.Value - bt.AmountAlreadyPaid.Value, 2)
                : (decimal?)null);

            var utilityPrices = req.Term?.UtilityPrices?
                .GroupBy(u => u.MeterType)
                .ToDictionary(g => g.Key, g => g.First().UnitPrice)
                ?? new Dictionary<string, decimal>();

            var activeResidentCount = CountRoomTransferResidents(req);
            var meterReadings = BuildMeterReadingDtos(bt.MeterReadings, utilityPrices, activeResidentCount, freeQuotas);
            var handoverDto = BuildHandoverInfoDto(req.Handover);

            var utilityShare = meterReadings.Count > 0 ? Math.Round(meterReadings.Sum(m => m.StudentShareCost), 2) : (decimal?)null;
            var equipmentComp = handoverDto != null ? Math.Round(handoverDto.TotalCompensation, 2) : (decimal?)null;
            var positiveProrate = priceDifference.HasValue && priceDifference.Value > 0m ? priceDifference.Value : 0m;
            var refundDue = priceDifference.HasValue && priceDifference.Value < 0m ? Math.Round(Math.Abs(priceDifference.Value), 2) : 0m;
            var totalOutstanding = priceDifference.HasValue || utilityShare.HasValue || equipmentComp.HasValue
                ? Math.Round(positiveProrate + (utilityShare ?? 0m) + (equipmentComp ?? 0m), 2)
                : (decimal?)null;

            var combinedInvoices = (bt.Invoices ?? Enumerable.Empty<Invoice>())
                .Concat(req.Handover?.Invoices ?? Enumerable.Empty<Invoice>())
                .GroupBy(i => i.Id)
                .Select(g => g.First())
                .OrderBy(i => i.Id)
                .Select(i => new BedTransferInvoiceSummaryDto
                {
                    Id = i.Id,
                    InvoiceNumber = i.InvoiceNumber,
                    InvoiceType = i.InvoiceType,
                    Status = i.Status,
                    TotalAmount = i.Amount,
                    IssueDate = DateOnly.FromDateTime(i.IssuedTime),
                    DueDate = i.DueDate,
                    Description = i.InvoiceType == "Compensation"
                        ? "Hóa đơn bồi thường thiết bị chuyển giường"
                        : i.InvoiceType == "Utility"
                            ? "Hóa đơn điện nước chốt chuyển giường"
                            : "Hóa đơn công nợ chuyển giường giữa kỳ"
                })
                .ToList();

            return new BedTransferDetailDto
            {
                FromResidencyId = bt.FromResidencyId,
                FromBedId = bt.FromBedId,
                FromRoomId = bt.FromBed?.RoomId ?? 0,
                FromDormId = bt.FromBed?.Room?.Block?.DormId ?? 0,
                FromBedCode = bt.FromBed?.BedCode ?? string.Empty,
                FromRoomNumber = bt.FromBed?.Room?.RoomNumber ?? string.Empty,
                FromBlockCode = bt.FromBed?.Room?.Block?.Code ?? string.Empty,
                FromBlockName = bt.FromBed?.Room?.Block?.Name ?? string.Empty,
                FromDormName = bt.FromBed?.Room?.Block?.Dorm?.Name ?? string.Empty,
                ToBedId = bt.ToBedId,
                ToBedCode = bt.ToBed?.BedCode ?? string.Empty,
                ToRoomNumber = bt.ToBed?.Room?.RoomNumber ?? string.Empty,
                ToBlockCode = bt.ToBed?.Room?.Block?.Code ?? string.Empty,
                ToBlockName = bt.ToBed?.Room?.Block?.Name ?? string.Empty,
                ToDormName = bt.ToBed?.Room?.Block?.Dorm?.Name ?? string.Empty,
                ToRoomTypeName = bt.ToBed?.Room?.RoomType?.Name ?? string.Empty,
                TransferReason = bt.TransferReason,
                TransferDate = bt.TransferDate,
                OldBedDailyRate = bt.OldBedDailyRate,
                NewBedDailyRate = bt.NewBedDailyRate,
                DaysStayed = bt.DaysStayed,
                DaysRemaining = bt.DaysRemaining,
                OldBedAmount = oldBedAmount,
                NewBedAmount = newBedAmount,
                AmountAlreadyPaid = bt.AmountAlreadyPaid,
                TotalAmount = totalAmount,
                PriceDifference = priceDifference,
                AssignedGuardId = bt.AssignedGuardId,
                AssignedGuardName = bt.AssignedGuard?.User?.FullName,
                AssignedGuardCode = bt.AssignedGuard?.User?.Code,
                ReviewedById = bt.ReviewedById,
                ReviewedTime = bt.ReviewedTime,
                NewResidencyId = bt.NewResidencyId,
                Handover = handoverDto,
                MeterReadings = meterReadings,
                UtilityShareAmount = utilityShare,
                EquipmentCompensationAmount = equipmentComp,
                TotalOutstandingAmount = totalOutstanding,
                RefundDueAmount = refundDue > 0m ? refundDue : null,
                Invoices = combinedInvoices
            };
        }

        private static TransferInspectionTaskDto MapToGuardTaskDto(
            Request req,
            Dictionary<string, decimal>? prevReadings,
            Dictionary<string, decimal>? freeQuotas = null)
        {
            var bt = req.BedTransferRequest!;
            var utilityPrices = req.Term?.UtilityPrices?
                .GroupBy(u => u.MeterType)
                .ToDictionary(g => g.Key, g => g.First().UnitPrice)
                ?? new Dictionary<string, decimal>();
            var residentCount = CountRoomTransferResidents(req);
            var meterReadings = BuildMeterReadingDtos(bt.MeterReadings, utilityPrices, residentCount, freeQuotas);
            var elecMr = meterReadings.FirstOrDefault(m => m.MeterType == "Electricity");
            var waterMr = meterReadings.FirstOrDefault(m => m.MeterType == "Water");

            var elecFreeQuota = elecMr?.FreeQuota ?? (freeQuotas?.GetValueOrDefault("Electricity", MonthlyElectricityQuota) ?? MonthlyElectricityQuota);
            var waterFreeQuota = waterMr?.FreeQuota ?? (freeQuotas?.GetValueOrDefault("Water", MonthlyWaterQuota) ?? MonthlyWaterQuota);

            return new TransferInspectionTaskDto
            {
                RequestId = req.Id,
                RequestCode = $"REQ-{req.Id:D6}",
                Status = req.Status,
                StudentId = req.StudentId,
                StudentName = req.Student?.User?.FullName ?? string.Empty,
                StudentCode = req.Student?.User?.Code ?? string.Empty,
                StudentPhone = req.Student?.User?.Phone,
                FromResidencyId = bt.FromResidencyId,
                FromDormName = bt.FromBed?.Room?.Block?.Dorm?.Name ?? string.Empty,
                FromBlockName = bt.FromBed?.Room?.Block?.Name ?? string.Empty,
                FromRoomId = bt.FromBed?.RoomId ?? 0,
                FromRoomNumber = bt.FromBed?.Room?.RoomNumber ?? string.Empty,
                FromBedId = bt.FromBedId,
                FromBedCode = bt.FromBed?.BedCode ?? string.Empty,
                ToDormName = bt.ToBed?.Room?.Block?.Dorm?.Name ?? string.Empty,
                ToBlockName = bt.ToBed?.Room?.Block?.Name ?? string.Empty,
                ToRoomNumber = bt.ToBed?.Room?.RoomNumber ?? string.Empty,
                ToBedCode = bt.ToBed?.BedCode ?? string.Empty,
                TransferDate = bt.TransferDate,
                TransferReason = bt.TransferReason,
                AssignedGuardId = bt.AssignedGuardId,
                AssignedGuardName = bt.AssignedGuard?.User?.FullName,
                PreviousElectricityReading = elecMr?.PreviousValue ?? (prevReadings?.GetValueOrDefault("Electricity", 0m) ?? 0m),
                PreviousWaterReading = waterMr?.PreviousValue ?? (prevReadings?.GetValueOrDefault("Water", 0m) ?? 0m),
                ElectricityUnitPrice = utilityPrices.GetValueOrDefault("Electricity", 0m),
                WaterUnitPrice = utilityPrices.GetValueOrDefault("Water", 0m),
                ElectricityFreeQuota = elecFreeQuota,
                WaterFreeQuota = waterFreeQuota,
                ActiveResidentCount = residentCount,
                HandoverCompleted = req.Handover != null,
                Handover = BuildHandoverInfoDto(req.Handover),
                MeterReadings = meterReadings
            };
        }

        private static int CountRoomTransferResidents(Request req)
        {
            var bt = req.BedTransferRequest;
            if (bt?.FromBed?.Room?.Beds == null || bt.FromBed.Room.Beds.Count == 0)
                return 1;

            var count = bt.FromBed.Room.Beds
                .SelectMany(b => b.Residencies)
                .Count(r => r.TermId == req.TermId && (r.Status == "Active" || r.Id == bt.FromResidencyId));

            return count > 0 ? count : 1;
        }

        private static List<BedTransferMeterReadingDto> BuildMeterReadingDtos(
            IEnumerable<MeterReading>? readings,
            Dictionary<string, decimal> utilityPrices,
            int residentCount,
            Dictionary<string, decimal>? freeQuotas = null)
        {
            if (readings == null)
                return new List<BedTransferMeterReadingDto>();

            var safeResidentCount = Math.Max(1, residentCount);

            return readings
                .OrderBy(m => m.MeterType)
                .Select(m =>
                {
                    var consumption = m.Consumption ?? Math.Max(0m, m.CurrentValue - m.PreviousValue);
                    var unitPrice = utilityPrices.GetValueOrDefault(m.MeterType, 0m);
                    var freeQuota = freeQuotas != null
                        ? Math.Max(0m, freeQuotas.GetValueOrDefault(m.MeterType, 0m))
                        : 0m;
                    var perStudentConsumption = consumption / safeResidentCount;
                    var billableConsumption = freeQuotas != null
                        ? Math.Max(0m, Math.Round(perStudentConsumption - freeQuota, 2, MidpointRounding.AwayFromZero))
                        : Math.Round(perStudentConsumption, 2, MidpointRounding.AwayFromZero);
                    var totalCost = freeQuotas != null
                        ? Math.Round(Math.Max(0m, consumption - freeQuota * safeResidentCount) * unitPrice, 2)
                        : Math.Round(consumption * unitPrice, 2);
                    var shareCost = freeQuotas != null
                        ? Math.Round(billableConsumption * unitPrice, 2)
                        : Math.Round(totalCost / safeResidentCount, 2);
                    return new BedTransferMeterReadingDto
                    {
                        Id = m.Id,
                        MeterType = m.MeterType,
                        PreviousValue = m.PreviousValue,
                        CurrentValue = m.CurrentValue,
                        Consumption = consumption,
                        FreeQuota = freeQuota,
                        BillableConsumption = billableConsumption,
                        UnitPrice = unitPrice,
                        TotalCost = totalCost,
                        StudentShareCost = shareCost,
                        ResidentCount = safeResidentCount,
                        RecordedTime = m.RecordedTime,
                        Note = m.Note,
                        EvidenceImageUrl = m.EvidenceImageUrl
                    };
                })
                .ToList();
        }

        private static BedTransferHandoverInfoDto? BuildHandoverInfoDto(Handover? h)
        {
            if (h == null)
                return null;

            return new BedTransferHandoverInfoDto
            {
                Id = h.Id,
                HandoverCode = $"BBN-{h.Id:D5}",
                Status = h.Status,
                InspectorName = h.Guard?.User?.FullName ?? string.Empty,
                InspectionNote = h.BelongingsNote ?? h.ManagerNote,
                TotalCompensation = h.TotalCompensation,
                StudentAcceptedFlag = h.StudentAcceptedFlag,
                StudentAcceptedTime = h.StudentAcceptedTime,
                CompletedTime = h.CompletedTime,
                Items = (h.HandoverItems ?? Enumerable.Empty<HandoverItem>())
                    .OrderBy(i => i.Id)
                    .Select(i => new BedTransferHandoverItemDto
                    {
                        Id = i.Id,
                        EquipmentId = i.EquipmentId,
                        EquipmentCode = i.Equipment?.AssetCode ?? string.Empty,
                        EquipmentName = i.Equipment?.Catalog?.Name ?? string.Empty,
                        Category = i.Equipment?.Catalog?.Category ?? string.Empty,
                        ItemCondition = i.ItemCondition,
                        Description = i.Note,
                        CompensationAmount = i.CompensationAmount,
                        PhotoUrls = (i.HandoverPhotos ?? Enumerable.Empty<HandoverPhoto>())
                            .Select(p => p.FileUrl)
                            .Where(u => !string.IsNullOrWhiteSpace(u))
                            .ToList()
                    })
                    .ToList()
            };
        }

        private async Task TrySendEmailAsync(string? email, string subject, string htmlBody)
        {
            if (string.IsNullOrWhiteSpace(email))
                return;

            try
            {
                await _emailSender.SendEmailAsync(email, subject, htmlBody);
            }
            catch
            {
                // Ignore email sending error so completed DB workflow is not rolled back
            }
        }

        // ==================== CHECK-OUT (TRẢ PHÒNG KTX) ====================

        public async Task<CheckoutContextDto> GetCheckoutContextAsync(int studentId)
        {
            var studentUser = await _requestRepo.GetUserByIdAsync(studentId);
            if (studentUser == null)
            {
                return new CheckoutContextDto
                {
                    Eligible = false,
                    IneligibleReason = "Không tìm thấy thông tin tài khoản sinh viên."
                };
            }

            if (studentUser.AccountStatus == "Suspended" || !string.IsNullOrEmpty(studentUser.SuspensionReason))
            {
                return new CheckoutContextDto
                {
                    Eligible = false,
                    IneligibleReason = $"Tài khoản của bạn đang bị đình chỉ nội trú ({studentUser.SuspensionReason ?? "Vi phạm quy chế"})."
                };
            }

            var activeResidency = await _requestRepo.GetStudentActiveResidencyAsync(studentId);
            if (activeResidency == null)
            {
                return new CheckoutContextDto
                {
                    Eligible = false,
                    IneligibleReason = "Bạn chưa có đợt lưu trú nào đang hoạt động (Active) trong ký túc xá nên không thể gửi đơn trả phòng."
                };
            }

            var currentStayDto = new CurrentResidencyTransferDto
            {
                ResidencyId = activeResidency.Id,
                TermId = activeResidency.TermId,
                TermName = activeResidency.Term.Name,
                AcademicYear = activeResidency.Term.AcademicYear,
                TermStartDate = activeResidency.Term.StartDate,
                TermEndDate = activeResidency.Term.EndDate,
                DormName = activeResidency.Bed.Room.Block.Dorm.Name,
                BlockCode = activeResidency.Bed.Room.Block.Code,
                BlockName = activeResidency.Bed.Room.Block.Name,
                RoomId = activeResidency.Bed.RoomId,
                RoomNumber = activeResidency.Bed.Room.RoomNumber,
                RoomTypeName = activeResidency.Bed.Room.RoomType.Name,
                BedId = activeResidency.BedId,
                BedCode = activeResidency.Bed.BedCode,
                PositionInRoom = activeResidency.Bed.PositionInRoom,
                CheckInDate = activeResidency.CheckInDate
            };

            var hasOverdue = await _requestRepo.HasOverdueInvoicesAsync(studentId);

            if (await _requestRepo.HasPendingCheckoutAsync(studentId, activeResidency.TermId))
            {
                return new CheckoutContextDto
                {
                    Eligible = false,
                    HasOverdueInvoices = hasOverdue,
                    IneligibleReason = "Bạn đã có một đơn yêu cầu trả phòng đang chờ xử lý trong học kỳ này.",
                    CurrentResidency = currentStayDto
                };
            }

            if (await _requestRepo.HasPendingBedTransferAsync(studentId, activeResidency.TermId))
            {
                return new CheckoutContextDto
                {
                    Eligible = false,
                    HasOverdueInvoices = hasOverdue,
                    IneligibleReason = "Bạn đang có một đơn yêu cầu chuyển giường đang chờ xử lý trong học kỳ này nên không thể gửi đơn trả phòng.",
                    CurrentResidency = currentStayDto
                };
            }

            var todayVn = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
            var minCheckOutDate = todayVn.AddDays(7);
            var maxCheckOutDate = activeResidency.Term.EndDate.AddDays(-14);
            if (minCheckOutDate > maxCheckOutDate)
            {
                return new CheckoutContextDto
                {
                    Eligible = false,
                    HasOverdueInvoices = hasOverdue,
                    IneligibleReason = $"Thời gian còn lại của học kỳ không đủ để đăng ký trả phòng (ngày dự kiến trả phải sau ít nhất 1 tuần kể từ ngày tạo đơn và trước ngày kết thúc học kỳ {activeResidency.Term.EndDate:dd/MM/yyyy} ít nhất 2 tuần).",
                    CurrentResidency = currentStayDto
                };
            }

            return new CheckoutContextDto
            {
                Eligible = true,
                HasOverdueInvoices = hasOverdue,
                CurrentResidency = currentStayDto
            };
        }

        private async Task<RequestItemDto> CreateCheckoutInternalAsync(int studentId, User? studentUser, CreateRequestDto dto)
        {
            var reason = (dto.Reason ?? dto.Content)?.Trim();
            if (string.IsNullOrWhiteSpace(reason))
            {
                throw new InvalidOperationException("Vui lòng nhập lý do trả phòng.");
            }

            var activeResidency = await _requestRepo.GetStudentActiveResidencyAsync(studentId);
            if (activeResidency == null)
            {
                throw new InvalidOperationException("Bạn chưa có đợt lưu trú nào đang hoạt động (Active) để gửi đơn trả phòng.");
            }

            if (await _requestRepo.HasPendingCheckoutAsync(studentId, activeResidency.TermId))
            {
                throw new InvalidOperationException("Bạn đã có một đơn yêu cầu trả phòng đang chờ xử lý trong học kỳ này.");
            }

            if (await _requestRepo.HasPendingBedTransferAsync(studentId, activeResidency.TermId))
            {
                throw new InvalidOperationException("Bạn đang có một đơn yêu cầu chuyển giường đang chờ xử lý trong học kỳ này nên không thể gửi đơn trả phòng.");
            }

            if (!dto.ExpectedCheckOutDate.HasValue)
            {
                throw new InvalidOperationException("Vui lòng chọn ngày dự kiến trả phòng.");
            }

            var todayVn = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
            var minCheckOutDate = todayVn.AddDays(7);
            var maxCheckOutDate = activeResidency.Term.EndDate.AddDays(-14);

            if (minCheckOutDate > maxCheckOutDate)
            {
                throw new InvalidOperationException(
                    $"Thời gian còn lại của học kỳ không đủ để đăng ký trả phòng (ngày dự kiến trả phải sau ít nhất 1 tuần kể từ ngày tạo đơn và trước ngày kết thúc học kỳ {activeResidency.Term.EndDate:dd/MM/yyyy} ít nhất 2 tuần).");
            }

            if (dto.ExpectedCheckOutDate.Value < minCheckOutDate)
            {
                throw new InvalidOperationException(
                    $"Ngày dự kiến trả phòng phải sau ít nhất 1 tuần kể từ ngày tạo đơn (từ ngày {minCheckOutDate:dd/MM/yyyy} trở đi).");
            }

            if (dto.ExpectedCheckOutDate.Value > maxCheckOutDate)
            {
                throw new InvalidOperationException(
                    $"Ngày dự kiến trả phòng phải trước ngày kết thúc học kỳ ít nhất 2 tuần (chậm nhất ngày {maxCheckOutDate:dd/MM/yyyy}).");
            }

            var now = DateTime.UtcNow;
            var request = new Request
            {
                StudentId = studentId,
                TermId = activeResidency.TermId,
                RequestType = "Checkout",
                Status = "Pending",
                Reason = reason,
                CreatedTime = now
            };

            var dormId = activeResidency.Bed?.Room?.Block?.DormId ?? 0;
            var dormGuards = dormId > 0 ? (await _requestRepo.GetGuardsAsync(dormId) ?? new List<Guard>()) : new List<Guard>();
            var defaultGuard = dormGuards.FirstOrDefault();

            var checkoutRequest = new CheckoutRequest
            {
                ResidencyId = activeResidency.Id,
                ExpectedCheckOutDate = dto.ExpectedCheckOutDate.Value,
                AssignedGuardId = defaultGuard?.UserId,
                IsExceptionalCase = dto.IsExceptionalCase,
                ExceptionNote = string.IsNullOrWhiteSpace(dto.ExceptionNote) ? null : dto.ExceptionNote.Trim()
            };

            var log = new RequestLog
            {
                FromStatus = null,
                ToStatus = "Pending",
                Note = $"Sinh viên gửi yêu cầu trả phòng P.{activeResidency.Bed?.Room?.RoomNumber} - Giường {activeResidency.Bed?.BedCode} (ngày dự kiến {dto.ExpectedCheckOutDate.Value:dd/MM/yyyy}).",
                ChangeTime = now,
                ChangedById = studentId
            };

            await _requestRepo.CreateCheckoutRequestAsync(request, checkoutRequest, log);

            if (_inAppNotificationService != null)
            {
                var reqCode = $"REQ-{request.Id:D6}";
                var studentLabel = studentUser != null
                    ? $"{studentUser.FullName} ({studentUser.Code})"
                    : $"SV #{studentId}";

                var guardIds = dormGuards.Select(g => g.UserId).Distinct().ToList();
                if (guardIds.Count > 0)
                {
                    await _inAppNotificationService.NotifyUsersAsync(
                        guardIds,
                        $"Nhiệm vụ kiểm tra trả phòng mới ({reqCode})",
                        $"Sinh viên {studentLabel} vừa gửi yêu cầu trả phòng P.{activeResidency.Bed?.Room?.RoomNumber} - Giường {activeResidency.Bed?.BedCode} (dự kiến {dto.ExpectedCheckOutDate.Value:dd/MM/yyyy}).",
                        "Request",
                        request.Id.ToString());
                }

                await _inAppNotificationService.NotifyRolesAsync(
                    new[] { AccountConstants.Roles.Manager },
                    $"Yêu cầu trả phòng mới ({reqCode})",
                    $"Sinh viên {studentLabel} yêu cầu trả phòng P.{activeResidency.Bed?.Room?.RoomNumber} - Giường {activeResidency.Bed?.BedCode} (dự kiến ngày {dto.ExpectedCheckOutDate.Value:dd/MM/yyyy}).",
                    "Request",
                    request.Id.ToString());
            }

            var reloaded = await _requestRepo.GetRequestByIdAsync(request.Id);
            return MapToDto(reloaded ?? request);
        }

        public async Task<RequestItemDto> CancelCheckoutRequestAsync(int requestId, int studentId, string? cancelReason = null)
        {
            var req = await _requestRepo.GetRequestByIdAsync(requestId);
            if (req == null || req.RequestType != "Checkout" || req.CheckoutRequest == null)
                throw new KeyNotFoundException("Không tìm thấy đơn trả phòng.");

            if (req.StudentId != studentId)
                throw new UnauthorizedAccessException("Bạn chỉ được hủy đơn trả phòng của chính mình.");

            if (req.Handover != null || (req.CheckoutRequest.MeterReadings != null && req.CheckoutRequest.MeterReadings.Count > 0))
                throw new InvalidOperationException("Không thể hủy đơn vì Bảo vệ đã kiểm tra và gửi biên bản bàn giao phòng thực tế.");

            if (req.Status != "Pending")
                throw new InvalidOperationException("Chỉ có thể hủy đơn trả phòng đang ở trạng thái chờ xử lý.");

            var now = DateTime.UtcNow;
            var trimmedReason = string.IsNullOrWhiteSpace(cancelReason) ? null : cancelReason.Trim();
            req.Status = "Cancelled";
            req.ProcessedTime = now;

            var log = new RequestLog
            {
                RequestId = req.Id,
                FromStatus = "Pending",
                ToStatus = "Cancelled",
                Note = trimmedReason != null
                    ? $"Sinh viên đã chủ động hủy đơn trả phòng. Lý do: {trimmedReason}"
                    : "Sinh viên đã chủ động hủy đơn trả phòng trước khi Bảo vệ kiểm tra.",
                ChangeTime = now,
                ChangedById = studentId
            };

            await _requestRepo.CancelCheckoutRequestAsync(req, log);
            var reloaded = await _requestRepo.GetRequestByIdAsync(req.Id);
            return MapToDto(reloaded ?? req);
        }

        public async Task<List<CheckoutInspectionTaskDto>> GetGuardCheckoutInspectionsAsync(int guardUserId)
        {
            var tasks = await _requestRepo.GetCheckoutInspectionTasksForGuardAsync(guardUserId);
            var roomIds = tasks
                .Where(t => t.CheckoutRequest?.Residency?.Bed != null)
                .Select(t => t.CheckoutRequest!.Residency.Bed.RoomId)
                .Distinct()
                .ToList();

            var prevReadingsByRoom = new Dictionary<int, Dictionary<string, decimal>>();
            foreach (var roomId in roomIds)
            {
                prevReadingsByRoom[roomId] = await _requestRepo.GetLatestRoomMeterReadingsAsync(roomId);
            }

            return tasks.Select(t =>
            {
                var roomId = t.CheckoutRequest!.Residency.Bed.RoomId;
                prevReadingsByRoom.TryGetValue(roomId, out var prev);
                return MapToGuardCheckoutTaskDto(t, prev);
            }).ToList();
        }

        public async Task<CheckoutInspectionTaskDto> SubmitCheckoutInspectionAsync(
            int requestId,
            int guardUserId,
            SubmitCheckoutInspectionDto dto)
        {
            var req = await _requestRepo.GetRequestByIdAsync(requestId);
            if (req == null)
                throw new KeyNotFoundException("Không tìm thấy đơn trả phòng.");

            if (req.RequestType != "Checkout" || req.CheckoutRequest == null)
                throw new InvalidOperationException("Đơn yêu cầu không phải loại trả phòng (Checkout).");

            if (req.Status != "Pending" && req.Status != "Approved")
                throw new InvalidOperationException("Chỉ có thể lập biên bản kiểm tra khi đơn trả phòng đang chờ xử lý (Pending) hoặc đã duyệt Bước 1 (Approved).");

            var co = req.CheckoutRequest;
            if (co.AssignedGuardId.HasValue && co.AssignedGuardId != guardUserId)
                throw new InvalidOperationException("Bạn không phải Bảo vệ được phân công kiểm tra đơn trả phòng này.");

            if (!co.AssignedGuardId.HasValue)
            {
                var guard = await _requestRepo.GetGuardByUserIdAsync(guardUserId);
                var roomDormId = co.Residency?.Bed?.Room?.Block?.DormId ?? 0;
                if (guard == null || (roomDormId > 0 && guard.DormId != roomDormId))
                {
                    throw new InvalidOperationException("Bạn không phải Bảo vệ phụ trách tòa KTX của đơn trả phòng này.");
                }
                co.AssignedGuardId = guardUserId;
            }

            if (co.Residency == null)
                throw new InvalidOperationException("Không tìm thấy đợt lưu trú hiện tại của đơn trả phòng.");

            if (co.Residency.Status != "Active")
                throw new InvalidOperationException($"Đợt lưu trú #{co.Residency.Id} không còn ở trạng thái Active (hiện tại: {co.Residency.Status}).");

            if (req.Handover != null || (co.MeterReadings != null && co.MeterReadings.Count > 0))
                throw new InvalidOperationException("Đơn trả phòng này đã được kiểm tra và lập biên bản bàn giao trước đó.");

            var isExpiredStay = IsExpiredStayCheckout(co);
            if (!isExpiredStay && !dto.BelongingsCleared)
                throw new InvalidOperationException("Bắt buộc xác nhận sinh viên đã dọn sạch toàn bộ đồ đạc cá nhân trước khi lập biên bản trả phòng.");

            if (!dto.GuardConfirmed)
                throw new InvalidOperationException("Vui lòng nhấn xác nhận của Bảo vệ trước khi hoàn tất kiểm tra.");

            if (!isExpiredStay && !InspectionConfirmationTokenHelper.ValidateToken(_configuration, dto.StudentConfirmationToken, "request", req.Id, req.StudentId, guardUserId))
                throw new InvalidOperationException("Bắt buộc có xác nhận bằng mật khẩu hợp lệ của sinh viên trước khi hoàn tất kiểm tra.");

            var roomId = co.Residency.Bed.RoomId;
            var bedId = co.Residency.BedId;
            var prevReadings = await _requestRepo.GetLatestRoomMeterReadingsAsync(roomId);
            var prevElec = prevReadings.GetValueOrDefault("Electricity", 0m);
            var prevWater = prevReadings.GetValueOrDefault("Water", 0m);

            if (dto.CurrentElectricityReading < 0 || dto.CurrentWaterReading < 0)
                throw new InvalidOperationException("Chỉ số điện, nước không được nhỏ hơn 0.");

            if (dto.CurrentElectricityReading < prevElec)
                throw new InvalidOperationException($"Chỉ số điện hiện tại ({dto.CurrentElectricityReading}) không được nhỏ hơn chỉ số cũ ({prevElec}).");

            if (dto.CurrentWaterReading < prevWater)
                throw new InvalidOperationException($"Chỉ số nước hiện tại ({dto.CurrentWaterReading}) không được nhỏ hơn chỉ số cũ ({prevWater}).");

            string? validElecUrl;
            string? validWaterUrl;
            try
            {
                validElecUrl = FUD.Services.Utilities.MeterEvidenceUrlValidator.ValidateOrNull(dto.ElectricityEvidenceImageUrl, _configuration);
                validWaterUrl = FUD.Services.Utilities.MeterEvidenceUrlValidator.ValidateOrNull(dto.WaterEvidenceImageUrl, _configuration);
            }
            catch (ArgumentException ex)
            {
                throw new InvalidOperationException(ex.Message);
            }

            var roomEquipments = await _requestRepo.GetRoomAndBedEquipmentsAsync(roomId, bedId);
            var validEquipMap = roomEquipments.ToDictionary(e => e.Id);

            var allowedConditions = new HashSet<string>(StringComparer.Ordinal) { "Good", "Damaged", "Missing" };
            var handoverItems = new List<HandoverItem>();
            var equipmentUpdates = new List<(int EquipmentId, string Condition, string? Note)>();
            var seenEquipIds = new HashSet<int>();

            foreach (var itemInput in dto.Items ?? new List<TransferInspectionItemInputDto>())
            {
                if (!seenEquipIds.Add(itemInput.EquipmentId))
                    continue;

                if (!validEquipMap.ContainsKey(itemInput.EquipmentId))
                    throw new InvalidOperationException($"Thiết bị #{itemInput.EquipmentId} không thuộc phòng/giường trả của sinh viên.");

                if (!allowedConditions.Contains(itemInput.ItemCondition))
                    throw new InvalidOperationException($"Tình trạng thiết bị '{itemInput.ItemCondition}' không hợp lệ (chỉ chấp nhận Good, Damaged, Missing).");

                if (itemInput.CompensationAmount < 0)
                    throw new InvalidOperationException("Số tiền bồi thường thiết bị không được âm.");

                var compensation = itemInput.ItemCondition == "Good" ? 0m : Math.Round(itemInput.CompensationAmount, 2);
                var note = string.IsNullOrWhiteSpace(itemInput.Description) ? null : itemInput.Description.Trim();

                handoverItems.Add(new HandoverItem
                {
                    EquipmentId = itemInput.EquipmentId,
                    ItemCondition = itemInput.ItemCondition,
                    Note = note,
                    CompensationAmount = compensation
                });

                if (itemInput.ItemCondition == "Damaged")
                {
                    equipmentUpdates.Add((itemInput.EquipmentId, "Broken", note));
                }
                else if (itemInput.ItemCondition == "Missing")
                {
                    equipmentUpdates.Add((itemInput.EquipmentId, "Broken", note ?? "Thất lạc khi bàn giao trả phòng"));
                }
            }

            var now = DateTime.UtcNow;
            var totalCompensation = handoverItems.Sum(i => i.CompensationAmount);
            var hasDamageOrMissing = handoverItems.Any(i => i.ItemCondition != "Good");
            var trimmedNote = string.IsNullOrWhiteSpace(dto.Note) ? null : dto.Note.Trim();

            var studentAccepted = !isExpiredStay;
            var handover = new Handover
            {
                HandoverType = "Checkout",
                RequestId = req.Id,
                ResidencyId = null,
                RoomId = roomId,
                GuardId = guardUserId,
                BelongingsRemainingFlag = isExpiredStay && !dto.BelongingsCleared,
                BelongingsNote = trimmedNote,
                HasDamageOrMissingFlag = hasDamageOrMissing,
                TotalCompensation = totalCompensation,
                Status = "Completed",
                StudentAcceptedFlag = studentAccepted,
                StudentAcceptedTime = studentAccepted ? now : null,
                CreatedTime = now,
                CompletedTime = now
            };

            var meterReadings = new List<MeterReading>
            {
                new MeterReading
                {
                    RoomId = roomId,
                    CheckoutRequestId = req.Id,
                    MeterType = "Electricity",
                    PreviousValue = prevElec,
                    CurrentValue = dto.CurrentElectricityReading,
                    Source = "Handover",
                    Status = "Recorded",
                    RecordedById = guardUserId,
                    RecordedTime = now,
                    Note = trimmedNote,
                    EvidenceImageUrl = validElecUrl
                },
                new MeterReading
                {
                    RoomId = roomId,
                    CheckoutRequestId = req.Id,
                    MeterType = "Water",
                    PreviousValue = prevWater,
                    CurrentValue = dto.CurrentWaterReading,
                    Source = "Handover",
                    Status = "Recorded",
                    RecordedById = guardUserId,
                    RecordedTime = now,
                    Note = trimmedNote,
                    EvidenceImageUrl = validWaterUrl
                }
            };

            var utilityPrices = await _requestRepo.GetUtilityPricesByTermAsync(req.TermId);
            var residentCount = await _requestRepo.GetActiveRoomResidentCountAsync(roomId, req.TermId);
            var elecShare = Math.Round((dto.CurrentElectricityReading - prevElec) * utilityPrices.GetValueOrDefault("Electricity", 0m) / residentCount, 2);
            var waterShare = Math.Round((dto.CurrentWaterReading - prevWater) * utilityPrices.GetValueOrDefault("Water", 0m) / residentCount, 2);
            var requestCode = $"REQ-{req.Id:D6}";

            var log = new RequestLog
            {
                RequestId = req.Id,
                FromStatus = req.Status,
                ToStatus = req.Status,
                Note = $"Bảo vệ hoàn tất kiểm tra trả phòng (đã dọn sạch đồ cá nhân). Điện: {prevElec:0.##}→{dto.CurrentElectricityReading:0.##}, Nước: {prevWater:0.##}→{dto.CurrentWaterReading:0.##}. Tiền điện/nước chia đầu người ({residentCount} SV): {(elecShare + waterShare):N0}đ. Bồi thường thiết bị: {totalCompensation:N0}đ.",
                ChangeTime = now,
                ChangedById = guardUserId
            };

            var notifications = new List<Notification>
            {
                new Notification
                {
                    UserId = req.StudentId,
                    Channel = "InApp",
                    Title = $"Đã lập biên bản kiểm tra trả phòng ({requestCode})",
                    Content = $"Bảo vệ đã hoàn tất kiểm tra phòng {co.Residency.Bed.Room?.RoomNumber} (đã xác nhận dọn sạch đồ cá nhân). Điện nước chốt: {(elecShare + waterShare):N0}đ, bồi thường thiết bị: {totalCompensation:N0}đ. Đơn đang chờ Quản lý duyệt hoàn tất trả phòng.",
                    ReferenceType = "Request",
                    ReferenceId = req.Id.ToString(),
                    ReadFlag = false,
                    SentTime = now
                }
            };

            if (req.ProcessedById.HasValue)
            {
                notifications.Add(new Notification
                {
                    UserId = req.ProcessedById.Value,
                    Channel = "InApp",
                    Title = $"Biên bản kiểm tra trả phòng đã sẵn sàng ({requestCode})",
                    Content = $"Bảo vệ đã gửi biên bản kiểm tra trả phòng & chỉ số điện nước cuối cho đơn {requestCode}. Tổng điện/nước + bồi thường: {(elecShare + waterShare + totalCompensation):N0}đ. Vui lòng xem xét và hoàn tất trả phòng.",
                    ReferenceType = "Request",
                    ReferenceId = req.Id.ToString(),
                    ReadFlag = false,
                    SentTime = now
                });
            }

            await _requestRepo.SubmitCheckoutInspectionAsync(req, handover, handoverItems, meterReadings, equipmentUpdates, log, notifications);
            await PushRealtimeAsync(notifications);

            var reloaded = await _requestRepo.GetRequestByIdAsync(requestId) ?? req;
            if (reloaded.Handover == null)
            {
                handover.HandoverItems = handoverItems;
                reloaded.Handover = handover;
            }
            if (reloaded.CheckoutRequest != null && reloaded.CheckoutRequest.MeterReadings.Count == 0)
            {
                reloaded.CheckoutRequest.MeterReadings = meterReadings;
            }

            return MapToGuardCheckoutTaskDto(reloaded, prevReadings);
        }

        private async Task<RequestItemDto> ProcessCheckoutRequestAsync(Request req, int managerId, ProcessRequestDto dto)
        {
            var co = req.CheckoutRequest
                ?? throw new InvalidOperationException("Không tìm thấy thông tin chi tiết đơn trả phòng.");

            if (dto.Decision != "Approved" && dto.Decision != "Rejected" && dto.Decision != "Completed")
            {
                throw new InvalidOperationException("Quyết định xử lý không hợp lệ cho đơn trả phòng (chỉ chấp nhận Approved, Rejected, Completed).");
            }

            var requestCode = $"REQ-{req.Id:D6}";
            var now = DateTime.UtcNow;

            if (dto.Decision == "Rejected")
            {
                if (req.Status != "Pending" && req.Status != "Approved")
                {
                    throw new InvalidOperationException("Chỉ có thể từ chối đơn trả phòng đang chờ xử lý hoặc đang trong quá trình kiểm tra.");
                }

                if (string.IsNullOrWhiteSpace(dto.Note))
                {
                    throw new InvalidOperationException("Vui lòng nhập lý do từ chối đơn trả phòng.");
                }

                var previousStatus = req.Status;
                var rejectReason = dto.Note.Trim();
                req.Status = "Rejected";
                req.RejectReason = rejectReason;
                req.ProcessedById = managerId;
                req.ProcessedTime = now;

                var log = new RequestLog
                {
                    RequestId = req.Id,
                    FromStatus = previousStatus,
                    ToStatus = "Rejected",
                    Note = $"Quản lý từ chối đơn trả phòng: {rejectReason}.",
                    ChangeTime = now,
                    ChangedById = managerId
                };

                var notification = new Notification
                {
                    UserId = req.StudentId,
                    Channel = "InApp",
                    Title = $"Đơn trả phòng {requestCode} bị từ chối",
                    Content = $"Yêu cầu trả phòng {co.Residency?.Bed?.Room?.RoomNumber} - Giường {co.Residency?.Bed?.BedCode} đã bị từ chối. Lý do: {rejectReason}.",
                    ReferenceType = "Request",
                    ReferenceId = req.Id.ToString(),
                    ReadFlag = false,
                    SentTime = now
                };

                await _requestRepo.RejectCheckoutAsync(req, log, notification);
                await PushRealtimeAsync(new[] { notification });

                await TrySendEmailAsync(
                    req.Student?.User?.Email,
                    $"[KTX FUD] Thông báo từ chối đơn trả phòng {requestCode}",
                    $@"<div style='font-family: Arial, sans-serif; line-height: 1.6; color: #333;'>
                        <h2 style='color: #dc2626;'>Đơn yêu cầu trả phòng bị từ chối</h2>
                        <p>Xin chào <strong>{Enc(req.Student?.User?.FullName)}</strong>,</p>
                        <p>Đơn yêu cầu trả phòng <strong>{Enc(requestCode)}</strong> của bạn đã bị Ban Quản lý từ chối.</p>
                        <div style='background: #fef2f2; border-left: 4px solid #dc2626; padding: 12px; margin: 16px 0;'>
                            <p><strong>Phòng / Giường:</strong> P.{Enc(co.Residency?.Bed?.Room?.RoomNumber)} - Giường {Enc(co.Residency?.Bed?.BedCode)}</p>
                            <p><strong>Lý do từ chối:</strong> {Enc(rejectReason)}</p>
                        </div>
                        <p>Bạn vẫn tiếp tục lưu trú tại phòng hiện tại.</p>
                    </div>");

                var reloadedReject = await _requestRepo.GetRequestByIdAsync(req.Id) ?? req;
                return MapToDto(reloadedReject);
            }

            // Chỉ chạy Bước 1 (Phân công Bảo vệ) khi Decision == "Approved" VÀ chưa có biên bản bàn giao / chưa gửi dữ liệu quyết toán
            bool isSettlementSubmission = dto.Decision == "Completed"
                                       || req.Handover != null
                                       || dto.ReplaceDamageItems
                                       || (dto.ItemCompensations != null && dto.ItemCompensations.Count > 0);

            if (dto.Decision == "Approved" && !isSettlementSubmission)
            {
                if (req.Status != "Pending")
                {
                    throw new InvalidOperationException("Đơn trả phòng không ở trạng thái Chờ xử lý (Pending) để duyệt Bước 1.");
                }

                if (co.Residency != null && co.Residency.Status != "Active")
                {
                    throw new InvalidOperationException($"Đợt lưu trú #{co.Residency.Id} không còn ở trạng thái Active (hiện tại: {co.Residency.Status}).");
                }

                var dormId = co.Residency?.Bed?.Room?.Block?.DormId ?? 0;
                Guard? guard;
                if (dto.AssignedGuardId.HasValue && dto.AssignedGuardId.Value > 0)
                {
                    guard = await _requestRepo.GetGuardByUserIdAsync(dto.AssignedGuardId.Value);
                    if (dormId > 0 && guard.DormId != dormId)
                    {
                        throw new InvalidOperationException("Chỉ được phân công Bảo vệ đang phụ trách tòa KTX phòng hiện tại của sinh viên.");
                    }
                }
                else
                {
                    if (dormId <= 0)
                    {
                        throw new InvalidOperationException("Không xác định được tòa KTX để tự động phân công Bảo vệ.");
                    }

                    var dormGuards = await _requestRepo.GetGuardsAsync(dormId);
                    guard = dormGuards.FirstOrDefault(g => g.DormId == dormId);
                    if (guard == null)
                    {
                        throw new InvalidOperationException("Tòa KTX phòng hiện tại của sinh viên chưa có Bảo vệ đang hoạt động để phân công.");
                    }
                }

                var term = co.Residency?.Term ?? req.Term
                    ?? throw new InvalidOperationException("Không xác định được học kỳ của đợt lưu trú hiện tại.");

                var expectedDate = dto.ExpectedCheckOutDate ?? co.ExpectedCheckOutDate;
                var maxCheckOutDate = term.EndDate.AddDays(-14);
                if (expectedDate > maxCheckOutDate)
                {
                    throw new InvalidOperationException(
                        $"Ngày dự kiến trả phòng phải trước ngày kết thúc học kỳ ít nhất 2 tuần (chậm nhất ngày {maxCheckOutDate:dd/MM/yyyy}).");
                }

                co.ExpectedCheckOutDate = expectedDate;
                co.AssignedGuardId = guard.UserId;
                co.ReviewedById = managerId;
                co.ReviewedTime = now;

                req.Status = "Approved";
                req.ProcessedById = managerId;
                req.ProcessedTime = now;

                var log = new RequestLog
                {
                    RequestId = req.Id,
                    FromStatus = "Pending",
                    ToStatus = "Approved",
                    Note = $"Quản lý duyệt Bước 1 đơn trả phòng, chốt ngày dự kiến {expectedDate:dd/MM/yyyy} và phân công Bảo vệ {guard.User?.FullName} kiểm tra phòng."
                           + (string.IsNullOrWhiteSpace(dto.Note) ? string.Empty : $" Ghi chú: {dto.Note.Trim()}"),
                    ChangeTime = now,
                    ChangedById = managerId
                };

                var guardDisplayName = guard.User?.FullName ?? $"#{guard.UserId}";
                var notifications = new List<Notification>
                {
                    new Notification
                    {
                        UserId = req.StudentId,
                        Channel = "InApp",
                        Title = $"Đơn trả phòng {requestCode} đã được duyệt Bước 1",
                        Content = $"Ban Quản lý đã duyệt yêu cầu trả phòng P.{co.Residency?.Bed?.Room?.RoomNumber} - Giường {co.Residency?.Bed?.BedCode} (ngày dự kiến {expectedDate:dd/MM/yyyy}). Vui lòng dọn sạch đồ cá nhân để Bảo vệ {guardDisplayName} kiểm tra thiết bị và chốt điện nước.",
                        ReferenceType = "Request",
                        ReferenceId = req.Id.ToString(),
                        ReadFlag = false,
                        SentTime = now
                    },
                    new Notification
                    {
                        UserId = guard.UserId,
                        Channel = "InApp",
                        Title = $"Nhiệm vụ kiểm tra trả phòng mới ({requestCode})",
                        Content = $"Bạn được phân công kiểm tra trả phòng P.{co.Residency?.Bed?.Room?.RoomNumber} - Giường {co.Residency?.Bed?.BedCode} cho sinh viên {req.Student?.User?.FullName} (ngày dự kiến {expectedDate:dd/MM/yyyy}).",
                        ReferenceType = "Request",
                        ReferenceId = req.Id.ToString(),
                        ReadFlag = false,
                        SentTime = now
                    }
                };

                await _requestRepo.ApproveCheckoutStep1Async(req, co, log, notifications);
                await PushRealtimeAsync(notifications);

                await TrySendEmailAsync(
                    req.Student?.User?.Email,
                    $"[KTX FUD] Chấp thuận Bước 1 đơn trả phòng {requestCode}",
                    $@"<div style='font-family: Arial, sans-serif; line-height: 1.6; color: #333;'>
                        <h2 style='color: #2563eb;'>Đơn trả phòng đã được chấp thuận Bước 1</h2>
                        <p>Xin chào <strong>{Enc(req.Student?.User?.FullName)}</strong>,</p>
                        <p>Ban Quản lý KTX đã chấp thuận yêu cầu trả phòng <strong>{Enc(requestCode)}</strong> và phân công cán bộ Bảo vệ phối hợp kiểm tra bàn giao phòng.</p>
                        <div style='background: #eff6ff; border-left: 4px solid #2563eb; padding: 12px; margin: 16px 0;'>
                            <p><strong>Phòng / Giường:</strong> P.{Enc(co.Residency?.Bed?.Room?.RoomNumber)} - Giường {Enc(co.Residency?.Bed?.BedCode)}</p>
                            <p><strong>Ngày trả dự kiến:</strong> {expectedDate:dd/MM/yyyy}</p>
                            <p><strong>Bảo vệ phụ trách:</strong> {Enc(guardDisplayName)} ({Enc(guard.User?.Phone ?? "N/A")})</p>
                        </div>
                        <p>Vui lòng dọn sạch toàn bộ đồ đạc cá nhân và phối hợp cùng Bảo vệ để kiểm tra thiết bị, chốt chỉ số điện nước trước khi Quản lý hoàn tất trả phòng.</p>
                    </div>");

                var reloadedApprove = await _requestRepo.GetRequestByIdAsync(req.Id);
                if (reloadedApprove == null)
                {
                    co.AssignedGuard = guard;
                    reloadedApprove = req;
                }
                return MapToDto(reloadedApprove);
            }

            // Tạo thanh toán quyết toán Check-out & tự động chuyển đã duyệt/hoàn tất trong 1 DB Transaction nguyên tử
            if (req.Status != "Pending" && req.Status != "Approved")
            {
                throw new InvalidOperationException($"Đơn trả phòng đã ở trạng thái '{req.Status}', không thể tạo thanh toán trùng lặp.");
            }

            if (req.Handover == null)
            {
                throw new InvalidOperationException("Chưa có biên bản kiểm tra trả phòng & chốt điện nước từ Bảo vệ. Không thể hoàn tất trả phòng.");
            }

            var today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
            var defaultCheckoutDate = req.Handover.CompletedTime.HasValue
                ? DateOnly.FromDateTime(req.Handover.CompletedTime.Value.AddHours(7))
                : today;
            var actualCheckOutDate = dto.ActualCheckOutDate ?? defaultCheckoutDate;
            if (co.Residency?.CheckInDate != null && actualCheckOutDate < co.Residency.CheckInDate.Value)
            {
                actualCheckOutDate = co.Residency.CheckInDate.Value;
            }

            // Chuẩn bị danh sách hư hỏng / bồi thường tách rời hoàn toàn khỏi EF ChangeTracker để không xung đột tracking trước Transaction
            var handoverCompUpdates = new List<HandoverItem>();
            var newDamageItems = new List<HandoverItem>();
            var removedHandoverItemIds = new List<int>();
            var effectiveDamageLines = new List<(string EquipName, string ItemCondition, string? Note, decimal Amount)>();

            var roomId = co.Residency?.Bed?.RoomId ?? req.Handover.RoomId;
            var bedId = co.Residency?.BedId ?? 0;

            if (dto.ReplaceDamageItems || (dto.ItemCompensations != null && dto.ItemCompensations.Count > 0))
            {
                var roomEquips = await _requestRepo.GetRoomAndBedEquipmentsAsync(roomId, bedId) ?? new List<Equipment>();
                var validEquipMap = roomEquips.ToDictionary(e => e.Id);
                foreach (var existingHi in req.Handover.HandoverItems)
                {
                    if (existingHi.Equipment != null && !validEquipMap.ContainsKey(existingHi.EquipmentId))
                    {
                        validEquipMap[existingHi.EquipmentId] = existingHi.Equipment;
                    }
                }

                var existingItemMap = req.Handover.HandoverItems.ToDictionary(i => i.Id);
                var keptHandoverItemIds = new HashSet<int>();
                var allowedDamageConditions = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "Damaged", "Missing" };

                foreach (var compInput in dto.ItemCompensations ?? new List<CheckoutItemCompensationInputDto>())
                {
                    if (compInput.CompensationAmount < 0)
                        throw new ArgumentException("Số tiền bồi thường thiết bị không được nhỏ hơn 0.");

                    var normalizedCond = string.IsNullOrWhiteSpace(compInput.ItemCondition) || !allowedDamageConditions.Contains(compInput.ItemCondition.Trim())
                        ? "Damaged"
                        : (compInput.ItemCondition.Trim().Equals("Missing", StringComparison.OrdinalIgnoreCase) ? "Missing" : "Damaged");

                    var sanitizedPhotos = (compInput.PhotoUrls ?? new List<string>())
                        .Where(u => !string.IsNullOrWhiteSpace(u) && u.Trim().StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                        .Select(u => new HandoverPhoto { FileUrl = u.Trim() })
                        .ToList();

                    var roundedComp = Math.Round(compInput.CompensationAmount, 0, MidpointRounding.AwayFromZero);
                    var trimmedDesc = string.IsNullOrWhiteSpace(compInput.Description) ? null : compInput.Description.Trim();

                    if (compInput.HandoverItemId.HasValue && existingItemMap.TryGetValue(compInput.HandoverItemId.Value, out var existingHi))
                    {
                        keptHandoverItemIds.Add(existingHi.Id);
                        handoverCompUpdates.Add(new HandoverItem
                        {
                            Id = existingHi.Id,
                            HandoverId = req.Handover.Id,
                            EquipmentId = existingHi.EquipmentId,
                            ItemCondition = normalizedCond,
                            Note = trimmedDesc,
                            CompensationAmount = roundedComp,
                            HandoverPhotos = sanitizedPhotos
                        });

                        var equipLabel = existingHi.Equipment?.Catalog?.Name
                            ?? existingHi.Equipment?.AssetCode
                            ?? $"Thiết bị #{existingHi.EquipmentId}";
                        effectiveDamageLines.Add((equipLabel, normalizedCond, trimmedDesc, roundedComp));
                    }
                    else if (compInput.EquipmentId.HasValue && compInput.EquipmentId.Value > 0)
                    {
                        if (validEquipMap.Count > 0 && !validEquipMap.ContainsKey(compInput.EquipmentId.Value))
                            throw new ArgumentException($"Thiết bị #{compInput.EquipmentId.Value} không thuộc phòng/giường của sinh viên.");

                        validEquipMap.TryGetValue(compInput.EquipmentId.Value, out var eqMeta);
                        newDamageItems.Add(new HandoverItem
                        {
                            HandoverId = req.Handover.Id,
                            EquipmentId = compInput.EquipmentId.Value,
                            ItemCondition = normalizedCond,
                            Note = trimmedDesc,
                            CompensationAmount = roundedComp,
                            HandoverPhotos = sanitizedPhotos
                        });

                        var equipLabel = eqMeta?.Catalog?.Name ?? eqMeta?.AssetCode ?? $"Thiết bị #{compInput.EquipmentId.Value}";
                        effectiveDamageLines.Add((equipLabel, normalizedCond, trimmedDesc, roundedComp));
                    }
                }

                if (dto.ReplaceDamageItems)
                {
                    foreach (var oldHi in existingItemMap.Values)
                    {
                        if (oldHi.ItemCondition != "Good" && !keptHandoverItemIds.Contains(oldHi.Id))
                        {
                            removedHandoverItemIds.Add(oldHi.Id);
                        }
                    }
                }
                else
                {
                    foreach (var oldHi in existingItemMap.Values)
                    {
                        if (oldHi.ItemCondition != "Good" && !keptHandoverItemIds.Contains(oldHi.Id))
                        {
                            var equipLabel = oldHi.Equipment?.Catalog?.Name ?? oldHi.Equipment?.AssetCode ?? $"Thiết bị #{oldHi.EquipmentId}";
                            effectiveDamageLines.Add((equipLabel, oldHi.ItemCondition, oldHi.Note, oldHi.CompensationAmount));
                        }
                    }
                }
            }
            else
            {
                foreach (var oldHi in req.Handover.HandoverItems.Where(i => i.ItemCondition != "Good"))
                {
                    var equipLabel = oldHi.Equipment?.Catalog?.Name ?? oldHi.Equipment?.AssetCode ?? $"Thiết bị #{oldHi.EquipmentId}";
                    effectiveDamageLines.Add((equipLabel, oldHi.ItemCondition, oldHi.Note, oldHi.CompensationAmount));
                }
            }

            // Tính toán tiền Điện - Nước theo quy tắc Gộp kỳ (Pooled) + Prorate ngày lẻ + Khấu trừ hóa đơn đã lập
            var termReadings = await _requestRepo.GetRoomTermReadingsForSettlementAsync(roomId, req.TermId, req.Id);
            var dueDate = today.AddDays(7);
            var suffix = now.Ticks.ToString()[^6..];
            var invoices = new List<Invoice>();

            if (termReadings != null)
            {
                var settlement = await BuildCheckoutSettlementInternalAsync(req, actualCheckOutDate, termReadings);
                var utilityPayable = settlement.PayableUtilityAmount;

                if (utilityPayable > 0m)
                {
                    var utilityInvoice = new Invoice
                    {
                        InvoiceNumber = $"INV-CO-UTL-{req.Id}-{suffix}",
                        StudentId = req.StudentId,
                        TermId = req.TermId,
                        InvoiceType = "Utility",
                        HandoverId = req.Handover.Id,
                        Amount = utilityPayable,
                        Status = "Unpaid",
                        IssuedTime = now,
                        DueDate = dueDate
                    };

                    if (settlement.Electricity.TermSurchargeAmount > 0m)
                    {
                        var qty = settlement.Electricity.ExcessConsumption > 0m ? settlement.Electricity.ExcessConsumption : 1m;
                        utilityInvoice.InvoiceItems.Add(new InvoiceItem
                        {
                            Description = TruncDesc($"[Điện] Quyết toán trả phòng P.{co.Residency?.Bed?.Room?.RoomNumber} cả kỳ (Tổng dùng {settlement.Electricity.TotalConsumption:0.##} kWh - Định mức {settlement.Electricity.TotalQuota:0.##} kWh = Vượt {settlement.Electricity.ExcessConsumption:0.##} kWh)"),
                            Quantity = qty,
                            UnitPrice = settlement.Electricity.UnitPrice,
                            Amount = settlement.Electricity.TermSurchargeAmount
                        });
                    }

                    if (settlement.Water.TermSurchargeAmount > 0m)
                    {
                        var qty = settlement.Water.ExcessConsumption > 0m ? settlement.Water.ExcessConsumption : 1m;
                        utilityInvoice.InvoiceItems.Add(new InvoiceItem
                        {
                            Description = TruncDesc($"[Nước] Quyết toán trả phòng P.{co.Residency?.Bed?.Room?.RoomNumber} cả kỳ (Tổng dùng {settlement.Water.TotalConsumption:0.##} m³ - Định mức {settlement.Water.TotalQuota:0.##} m³ = Vượt {settlement.Water.ExcessConsumption:0.##} m³)"),
                            Quantity = qty,
                            UnitPrice = settlement.Water.UnitPrice,
                            Amount = settlement.Water.TermSurchargeAmount
                        });
                    }

                    if (settlement.AlreadyBilledUtilityAmount > 0m && utilityInvoice.InvoiceItems.Count > 0)
                    {
                        var deduct = Math.Min(settlement.AlreadyBilledUtilityAmount, utilityInvoice.InvoiceItems.Sum(i => i.Amount));
                        if (deduct > 0m)
                        {
                            utilityInvoice.InvoiceItems.Add(new InvoiceItem
                            {
                                Description = TruncDesc("[Khấu trừ] Đã thanh toán hóa đơn điện nước trước đó trong học kỳ"),
                                Quantity = 1m,
                                UnitPrice = -deduct,
                                Amount = -deduct
                            });
                        }
                    }

                    if (utilityInvoice.InvoiceItems.Count > 0)
                    {
                        utilityInvoice.Amount = utilityInvoice.InvoiceItems.Sum(i => i.Amount);
                        invoices.Add(utilityInvoice);
                    }
                }
            }
            else
            {
                // Fallback cho các unit test mock cũ không thiết lập lịch sử công tơ cả kỳ
                var detail = BuildCheckoutDetailDto(req);
                var utilityShareTotal = Math.Round(detail.UtilityShareAmount ?? 0m, 2);
                if (utilityShareTotal > 0m)
                {
                    var utilityInvoice = new Invoice
                    {
                        InvoiceNumber = $"INV-CO-UTL-{req.Id}-{suffix}",
                        StudentId = req.StudentId,
                        TermId = req.TermId,
                        InvoiceType = "Utility",
                        HandoverId = req.Handover.Id,
                        Amount = utilityShareTotal,
                        Status = "Unpaid",
                        IssuedTime = now,
                        DueDate = dueDate
                    };

                    foreach (var mr in detail.MeterReadings.Where(m => m.StudentShareCost > 0m))
                    {
                        var label = mr.MeterType == "Electricity" ? "Điện" : "Nước";
                        var unit = mr.MeterType == "Electricity" ? "kWh" : "m³";
                        var share = Math.Round(mr.StudentShareCost, 2);
                        utilityInvoice.InvoiceItems.Add(new InvoiceItem
                        {
                            Description = TruncDesc($"Tiền {label} chốt khi trả phòng P.{co.Residency?.Bed?.Room?.RoomNumber} ({mr.Consumption:0.##} {unit} / {mr.ResidentCount} SV)"),
                            Quantity = 1m,
                            UnitPrice = share,
                            Amount = share
                        });
                    }

                    if (utilityInvoice.InvoiceItems.Count > 0)
                    {
                        utilityInvoice.Amount = utilityInvoice.InvoiceItems.Sum(i => i.Amount);
                        invoices.Add(utilityInvoice);
                    }
                }
            }

            var compensationTotal = Math.Round(effectiveDamageLines.Sum(x => x.Amount), 2);

            if (compensationTotal > 0m)
            {
                var compInvoice = new Invoice
                {
                    InvoiceNumber = $"INV-CO-CMP-{req.Id}-{suffix}",
                    StudentId = req.StudentId,
                    TermId = req.TermId,
                    InvoiceType = "Compensation",
                    HandoverId = req.Handover.Id,
                    Amount = compensationTotal,
                    Status = "Unpaid",
                    IssuedTime = now,
                    DueDate = dueDate
                };

                foreach (var item in effectiveDamageLines.Where(i => i.Amount > 0m))
                {
                    var itemAmount = Math.Round(item.Amount, 2);
                    compInvoice.InvoiceItems.Add(new InvoiceItem
                    {
                        Description = TruncDesc($"Bồi thường hư hỏng/mất thiết bị khi trả phòng: {item.EquipName} ({item.ItemCondition})"
                                      + (string.IsNullOrWhiteSpace(item.Note) ? string.Empty : $" - {item.Note}")),
                        Quantity = 1m,
                        UnitPrice = itemAmount,
                        Amount = itemAmount
                    });
                }

                if (compInvoice.InvoiceItems.Count > 0)
                {
                    compInvoice.Amount = compInvoice.InvoiceItems.Sum(i => i.Amount);
                    invoices.Add(compInvoice);
                }
            }

            // QUAN TRỌNG: KHÔNG gán req.Status = "Completed" trước khi vào CompleteCheckoutAsync vì req đang được EF Core tracking!
            var previousStatusBeforeComplete = req.Status;

            var totalBilled = invoices.Sum(i => i.Amount);
            var invoiceCodes = invoices.Count > 0
                ? string.Join(", ", invoices.Select(i => $"{i.InvoiceNumber} ({i.Amount:N0}đ)"))
                : "Không phát sinh công nợ";

            var completeLog = new RequestLog
            {
                RequestId = req.Id,
                FromStatus = previousStatusBeforeComplete,
                ToStatus = "Completed",
                Note = $"Quản lý tạo thanh toán quyết toán & hoàn tất trả phòng P.{co.Residency?.Bed?.Room?.RoomNumber} - Giường {co.Residency?.Bed?.BedCode} (Bed -> Free, Residency -> Ended). Hóa đơn phát hành: {invoiceCodes}."
                       + (string.IsNullOrWhiteSpace(dto.Note) ? string.Empty : $" Ghi chú: {dto.Note.Trim()}"),
                ChangeTime = now,
                ChangedById = managerId
            };

            var completeNotification = new Notification
            {
                UserId = req.StudentId,
                Channel = "InApp",
                Title = $"Hoàn tất trả phòng ({requestCode}) - Giường {co.Residency?.Bed?.BedCode}",
                Content = $"Thủ tục trả phòng P.{co.Residency?.Bed?.Room?.RoomNumber} - Giường {co.Residency?.Bed?.BedCode} đã hoàn tất."
                          + (totalBilled > 0m
                              ? $" Hóa đơn công nợ đã phát hành tại mục Thanh toán hóa đơn: {invoiceCodes} (hạn thanh toán {dueDate:dd/MM/yyyy}). Lưu ý: Vui lòng hoàn tất thanh toán trước khi sang học kỳ mới, nếu còn nợ chưa thanh toán bạn sẽ không thể đăng ký Đặt phòng (Booking) cho kỳ mới."
                              : " Không có khoản công nợ phát sinh."),
                ReferenceType = "Request",
                ReferenceId = req.Id.ToString(),
                ReadFlag = false,
                SentTime = now
            };

            var invoiceNotifications = invoices.Select(inv =>
            {
                var typeTitle = inv.InvoiceType == "Compensation"
                    ? "Hóa đơn bồi thường trả phòng"
                    : "Hóa đơn điện nước chốt trả phòng";

                return new Notification
                {
                    UserId = req.StudentId,
                    Channel = "InApp",
                    Title = $"{typeTitle} ({inv.InvoiceNumber})",
                    Content = $"Ban Quản lý đã phát hành hóa đơn {inv.InvoiceNumber} ({inv.Amount:N0}đ) từ đơn trả phòng {requestCode}, hạn thanh toán {inv.DueDate:dd/MM/yyyy}. Vui lòng thanh toán trước khi sang học kỳ mới để không bị khóa quyền Đặt phòng (Booking) kỳ tiếp theo.",
                    ReferenceType = "Invoice",
                    ReferenceId = null,
                    ReadFlag = false,
                    SentTime = now
                };
            }).ToList();

            if (handoverCompUpdates.Count > 0 || newDamageItems.Count > 0 || removedHandoverItemIds.Count > 0)
            {
                await _requestRepo.CompleteCheckoutAsync(
                    req,
                    co,
                    co.ResidencyId,
                    co.Residency?.BedId ?? 0,
                    actualCheckOutDate,
                    invoices,
                    req.Handover.Id,
                    managerId,
                    string.IsNullOrWhiteSpace(dto.Note) ? null : dto.Note.Trim(),
                    completeLog,
                    completeNotification,
                    invoiceNotifications,
                    handoverCompUpdates,
                    newDamageItems,
                    removedHandoverItemIds);
            }
            else
            {
                await _requestRepo.CompleteCheckoutAsync(
                    req,
                    co,
                    co.ResidencyId,
                    co.Residency?.BedId ?? 0,
                    actualCheckOutDate,
                    invoices,
                    req.Handover.Id,
                    managerId,
                    string.IsNullOrWhiteSpace(dto.Note) ? null : dto.Note.Trim(),
                    completeLog,
                    completeNotification,
                    invoiceNotifications);
            }

            // Đồng bộ trạng thái trên object bộ nhớ sau khi DB Transaction đã commit thành công
            co.ReviewedById = managerId;
            co.ReviewedTime = now;
            req.Status = "Completed";
            req.ProcessedById = managerId;
            req.ProcessedTime = now;

            await PushRealtimeAsync(invoiceNotifications.Prepend(completeNotification));

            var paymentGuidanceHtml = totalBilled > 0m
                ? "<p>Hóa đơn công nợ đã được đẩy sang mục <strong>Thanh toán hóa đơn</strong> trên Cổng Sinh viên F.U.D. Vui lòng truy cập để quét mã VietQR và hoàn tất thanh toán đúng hạn.</p><p style='color: #b91c1c; font-weight: bold;'>Lưu ý quan trọng: Nếu còn hóa đơn trả phòng / điện nước chưa thanh toán khi bước sang học kỳ mới, hệ thống sẽ khóa quyền đăng ký Đặt phòng (Booking) và Giữ phòng của bạn ở kỳ tiếp theo.</p>"
                : "<p>Đơn trả phòng không phát sinh khoản công nợ cần thanh toán.</p>";

            await TrySendEmailAsync(
                req.Student?.User?.Email,
                $"[KTX FUD] Hoàn tất trả phòng {requestCode} - P.{co.Residency?.Bed?.Room?.RoomNumber}",
                $@"<div style='font-family: Arial, sans-serif; line-height: 1.6; color: #333;'>
                    <h2 style='color: #16a34a;'>Hoàn tất thủ tục trả phòng KTX</h2>
                    <p>Xin chào <strong>{Enc(req.Student?.User?.FullName)}</strong>,</p>
                    <p>Ban Quản lý Ký túc xá xác nhận đã hoàn tất thủ tục trả phòng <strong>{Enc(requestCode)}</strong> cho bạn.</p>
                    <div style='background: #f0fdf4; border-left: 4px solid #16a34a; padding: 12px; margin: 16px 0;'>
                        <p><strong>Phòng / Giường đã trả:</strong> P.{Enc(co.Residency?.Bed?.Room?.RoomNumber)} - Giường {Enc(co.Residency?.Bed?.BedCode)} ({Enc(co.Residency?.Bed?.Room?.Block?.Dorm?.Name)})</p>
                        <p><strong>Ngày trả phòng thực tế:</strong> {actualCheckOutDate:dd/MM/yyyy}</p>
                        <p><strong>Hóa đơn công nợ:</strong> {Enc(invoiceCodes)}</p>
                    </div>
                    {paymentGuidanceHtml}
                </div>");

            var reloadedComplete = await _requestRepo.GetRequestByIdAsync(req.Id) ?? req;
            return MapToDto(reloadedComplete);
        }

        private static CheckoutDetailDto BuildCheckoutDetailDto(Request req)
        {
            var co = req.CheckoutRequest!;
            var utilityPrices = req.Term?.UtilityPrices?
                .GroupBy(u => u.MeterType)
                .ToDictionary(g => g.Key, g => g.First().UnitPrice)
                ?? new Dictionary<string, decimal>();

            var activeResidentCount = CountRoomCheckoutResidents(req);
            var meterReadings = BuildMeterReadingDtos(co.MeterReadings, utilityPrices, activeResidentCount);
            var handoverDto = BuildHandoverInfoDto(req.Handover);

            var utilityShare = meterReadings.Count > 0 ? Math.Round(meterReadings.Sum(m => m.StudentShareCost), 2) : (decimal?)null;
            var equipmentComp = handoverDto != null ? Math.Round(handoverDto.TotalCompensation, 2) : (decimal?)null;
            var totalOutstanding = utilityShare.HasValue || equipmentComp.HasValue
                ? Math.Round((utilityShare ?? 0m) + (equipmentComp ?? 0m), 2)
                : (decimal?)null;

            var invoices = (req.Handover?.Invoices ?? Enumerable.Empty<Invoice>())
                .OrderBy(i => i.Id)
                .Select(i => new BedTransferInvoiceSummaryDto
                {
                    Id = i.Id,
                    InvoiceNumber = i.InvoiceNumber,
                    InvoiceType = i.InvoiceType,
                    Status = i.Status,
                    TotalAmount = i.Amount,
                    IssueDate = DateOnly.FromDateTime(i.IssuedTime),
                    DueDate = i.DueDate,
                    Description = i.InvoiceType == "Compensation"
                        ? "Hóa đơn bồi thường thiết bị trả phòng"
                        : "Hóa đơn điện nước chốt trả phòng"
                })
                .ToList();

            var bed = co.Residency?.Bed;
            var room = bed?.Room;
            var block = room?.Block;

            return new CheckoutDetailDto
            {
                ResidencyId = co.ResidencyId,
                BedId = co.Residency?.BedId ?? 0,
                RoomId = bed?.RoomId ?? 0,
                DormId = block?.DormId ?? 0,
                BedCode = bed?.BedCode ?? string.Empty,
                RoomNumber = room?.RoomNumber ?? string.Empty,
                BlockCode = block?.Code ?? string.Empty,
                BlockName = block?.Name ?? string.Empty,
                DormName = block?.Dorm?.Name ?? string.Empty,
                ExpectedCheckOutDate = co.ExpectedCheckOutDate,
                ActualCheckOutDate = co.Residency?.ActualCheckOutDate,
                IsExceptionalCase = co.IsExceptionalCase,
                ExceptionNote = co.ExceptionNote,
                IsExpiredStayCheckout = IsExpiredStayCheckout(co),
                AssignedGuardId = co.AssignedGuardId,
                AssignedGuardName = co.AssignedGuard?.User?.FullName,
                AssignedGuardCode = co.AssignedGuard?.User?.Code,
                ReviewedById = co.ReviewedById,
                ReviewedTime = co.ReviewedTime,
                Handover = handoverDto,
                MeterReadings = meterReadings,
                UtilityShareAmount = utilityShare,
                EquipmentCompensationAmount = equipmentComp,
                TotalOutstandingAmount = totalOutstanding,
                Invoices = invoices
            };
        }

        private static CheckoutInspectionTaskDto MapToGuardCheckoutTaskDto(Request req, Dictionary<string, decimal>? prevReadings)
        {
            var co = req.CheckoutRequest!;
            var utilityPrices = req.Term?.UtilityPrices?
                .GroupBy(u => u.MeterType)
                .ToDictionary(g => g.Key, g => g.First().UnitPrice)
                ?? new Dictionary<string, decimal>();
            var residentCount = CountRoomCheckoutResidents(req);
            var meterReadings = BuildMeterReadingDtos(co.MeterReadings, utilityPrices, residentCount);
            var elecMr = meterReadings.FirstOrDefault(m => m.MeterType == "Electricity");
            var waterMr = meterReadings.FirstOrDefault(m => m.MeterType == "Water");

            var bed = co.Residency?.Bed;
            var room = bed?.Room;
            var block = room?.Block;

            return new CheckoutInspectionTaskDto
            {
                RequestId = req.Id,
                RequestCode = $"REQ-{req.Id:D6}",
                Status = req.Status,
                StudentId = req.StudentId,
                StudentName = req.Student?.User?.FullName ?? string.Empty,
                StudentCode = req.Student?.User?.Code ?? string.Empty,
                StudentPhone = req.Student?.User?.Phone,
                ResidencyId = co.ResidencyId,
                DormName = block?.Dorm?.Name ?? string.Empty,
                BlockName = block?.Name ?? string.Empty,
                RoomId = bed?.RoomId ?? 0,
                RoomNumber = room?.RoomNumber ?? string.Empty,
                BedId = co.Residency?.BedId ?? 0,
                BedCode = bed?.BedCode ?? string.Empty,
                ExpectedCheckOutDate = co.ExpectedCheckOutDate,
                Reason = req.Reason ?? string.Empty,
                IsExpiredStayCheckout = IsExpiredStayCheckout(co),
                AssignedGuardId = co.AssignedGuardId,
                AssignedGuardName = co.AssignedGuard?.User?.FullName,
                PreviousElectricityReading = elecMr?.PreviousValue ?? (prevReadings?.GetValueOrDefault("Electricity", 0m) ?? 0m),
                PreviousWaterReading = waterMr?.PreviousValue ?? (prevReadings?.GetValueOrDefault("Water", 0m) ?? 0m),
                ElectricityUnitPrice = utilityPrices.GetValueOrDefault("Electricity", 0m),
                WaterUnitPrice = utilityPrices.GetValueOrDefault("Water", 0m),
                ActiveResidentCount = residentCount,
                HandoverCompleted = req.Handover != null,
                Handover = BuildHandoverInfoDto(req.Handover),
                MeterReadings = meterReadings
            };
        }

        private static int CountRoomCheckoutResidents(Request req)
        {
            var co = req.CheckoutRequest;
            var beds = co?.Residency?.Bed?.Room?.Beds;
            if (beds == null || beds.Count == 0)
                return 1;

            var count = beds
                .SelectMany(b => b.Residencies)
                .Count(r => r.TermId == req.TermId && (r.Status == "Active" || r.Id == co!.ResidencyId));

            return count > 0 ? count : 1;
        }

        public async Task<string> UploadCheckoutDamagePhotoAsync(Microsoft.AspNetCore.Http.IFormFile photo)
        {
            if (photo == null || photo.Length == 0)
                throw new ArgumentException("Vui lòng chọn ảnh minh chứng hợp lệ.");

            if (photo.Length > 10L * 1024 * 1024)
                throw new ArgumentException("Ảnh minh chứng không được vượt quá 10MB.");

            var url = await _fileStorage.UploadImageAsync(photo, "handover-evidences");
            if (string.IsNullOrWhiteSpace(url))
                throw new InvalidOperationException("Không thể lưu ảnh minh chứng lên hệ thống lưu trữ.");

            return url;
        }

        public async Task<CheckoutSettlementDto> GetCheckoutSettlementAsync(
            int requestId,
            int callerUserId,
            bool isManagerOrAdmin,
            DateOnly? actualCheckOutDate = null)
        {
            var req = await _requestRepo.GetRequestByIdAsync(requestId);
            if (req == null || req.RequestType != "Checkout" || req.CheckoutRequest == null)
                throw new KeyNotFoundException("Không tìm thấy đơn yêu cầu trả phòng.");

            if (!isManagerOrAdmin && req.StudentId != callerUserId)
                throw new UnauthorizedAccessException("Bạn không có quyền truy cập bảng quyết toán trả phòng này.");

            var co = req.CheckoutRequest;
            var roomId = co.Residency?.Bed?.RoomId ?? req.Handover?.RoomId ?? 0;
            var termReadings = roomId > 0
                ? (await _requestRepo.GetRoomTermReadingsForSettlementAsync(roomId, req.TermId, req.Id) ?? new List<MeterReading>())
                : new List<MeterReading>();

            return await BuildCheckoutSettlementInternalAsync(req, actualCheckOutDate, termReadings);
        }

        private async Task<CheckoutSettlementDto> BuildCheckoutSettlementInternalAsync(
            Request req,
            DateOnly? overrideCheckoutDate,
            List<MeterReading> termReadings)
        {
            var co = req.CheckoutRequest!;
            var res = co.Residency;
            var bed = res?.Bed;
            var room = bed?.Room;
            var block = room?.Block;
            var dorm = block?.Dorm;
            var term = res?.Term ?? req.Term;

            var roomId = room?.Id ?? req.Handover?.RoomId ?? 0;
            var bedId = res?.BedId ?? 0;

            var todayVn = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
            var termStart = term?.StartDate ?? todayVn;
            var termEnd = term?.EndDate ?? todayVn;
            var checkInDate = res?.CheckInDate ?? termStart;

            var defaultActualDate = res?.ActualCheckOutDate
                ?? (req.Handover?.CompletedTime != null
                    ? DateOnly.FromDateTime(req.Handover.CompletedTime.Value.AddHours(7))
                    : co.ExpectedCheckOutDate);

            var actualDate = overrideCheckoutDate ?? defaultActualDate;
            if (actualDate < checkInDate)
            {
                actualDate = checkInDate;
            }

            // Lấy đơn giá học kỳ (nếu đã phát hành hóa đơn Utility cho biên bản này thì ưu tiên lấy đơn giá đã đóng băng trong InvoiceItems)
            var utilityPrices = term?.UtilityPrices?
                .GroupBy(u => u.MeterType)
                .ToDictionary(g => g.Key, g => g.First().UnitPrice)
                ?? (await _requestRepo.GetUtilityPricesByTermAsync(req.TermId) ?? new Dictionary<string, decimal>());

            decimal elecPrice = utilityPrices.GetValueOrDefault("Electricity", 2500m);
            decimal waterPrice = utilityPrices.GetValueOrDefault("Water", 10000m);

            var settledUtilInvoice = req.Handover?.Invoices?
                .FirstOrDefault(i => i.InvoiceType == "Utility" && i.Status != "Cancelled");
            if (settledUtilInvoice?.InvoiceItems != null)
            {
                var elecItem = settledUtilInvoice.InvoiceItems.FirstOrDefault(it => it.Description.StartsWith("[Điện]", StringComparison.OrdinalIgnoreCase));
                if (elecItem != null && elecItem.UnitPrice > 0m) elecPrice = elecItem.UnitPrice;

                var waterItem = settledUtilInvoice.InvoiceItems.FirstOrDefault(it => it.Description.StartsWith("[Nước]", StringComparison.OrdinalIgnoreCase));
                if (waterItem != null && waterItem.UnitPrice > 0m) waterPrice = waterItem.UnitPrice;
            }

            // Danh sách toàn bộ đợt lưu trú đã Check-in trong phòng của học kỳ để tính chia person-days chính xác
            var roomResidencies = roomId > 0
                ? (await _requestRepo.GetRoomTermResidenciesAsync(roomId, req.TermId) ?? new List<Residency>())
                : new List<Residency>();
            if (res != null && roomResidencies.All(r => r.Id != res.Id))
            {
                roomResidencies.Add(res);
            }

            // Bổ sung các bản ghi công tơ trên co.MeterReadings nếu chưa có trong termReadings
            if (co.MeterReadings != null)
            {
                foreach (var cmr in co.MeterReadings)
                {
                    if (termReadings.All(tr => tr.Id != cmr.Id))
                    {
                        termReadings.Add(cmr);
                    }
                }
            }

            CheckoutUtilitySummaryDto BuildPooledSummary(string meterType, string unit, decimal baseMonthlyQuota, decimal unitPrice)
            {
                var typeReadings = termReadings
                    .Where(m => string.Equals(m.MeterType, meterType, StringComparison.OrdinalIgnoreCase))
                    .OrderBy(m => m.RecordedTime)
                    .ThenBy(m => m.Id)
                    .ToList();

                var monthlyPeriodReadings = typeReadings
                    .Where(r => r.BillingPeriod != null && r.CheckoutRequestId == null && r.TransferRequestId == null)
                    .ToList();

                (int Year, int Month) ResolveMidMonthYearMonth(MeterReading mr)
                {
                    var refDate = mr.CheckoutRequest?.Residency?.ActualCheckOutDate
                               ?? mr.CheckoutRequest?.ExpectedCheckOutDate
                               ?? mr.TransferRequest?.FromResidency?.ActualCheckOutDate
                               ?? mr.TransferRequest?.TransferDate
                               ?? DateOnly.FromDateTime(mr.RecordedTime.AddHours(7));

                    int candY = refDate.Year;
                    int candM = refDate.Month;

                    var closedBefore = monthlyPeriodReadings
                        .Where(pm => pm.BillingPeriod != null && pm.CurrentValue <= mr.PreviousValue)
                        .OrderByDescending(pm => pm.BillingPeriod!.TargetYear)
                        .ThenByDescending(pm => pm.BillingPeriod!.TargetMonth)
                        .FirstOrDefault();

                    if (closedBefore?.BillingPeriod != null)
                    {
                        var minMonth = new DateOnly(closedBefore.BillingPeriod.TargetYear, closedBefore.BillingPeriod.TargetMonth, 1).AddMonths(1);
                        var candMonth = new DateOnly(candY, candM, 1);
                        if (candMonth < minMonth)
                        {
                            candY = minMonth.Year;
                            candM = minMonth.Month;
                        }
                    }

                    return (candY, candM);
                }

                var checkoutReading = typeReadings.FirstOrDefault(m => m.CheckoutRequestId == req.Id);
                var checkoutTargetYM = checkoutReading != null
                    ? ResolveMidMonthYearMonth(checkoutReading)
                    : (actualDate.Year, actualDate.Month);

                var rows = new List<CheckoutUtilityMonthRowDto>();

                var cursor = new DateOnly(checkInDate.Year, checkInDate.Month, 1);
                var actualMonthFirst = new DateOnly(actualDate.Year, actualDate.Month, 1);
                var coReadingMonthFirst = new DateOnly(checkoutTargetYM.Year, checkoutTargetYM.Month, 1);
                var lastMonth = coReadingMonthFirst > actualMonthFirst ? coReadingMonthFirst : actualMonthFirst;

                while (cursor <= lastMonth)
                {
                    int y = cursor.Year;
                    int m = cursor.Month;
                    int daysInMonth = DateTime.DaysInMonth(y, m);
                    var monthFirst = new DateOnly(y, m, 1);
                    var monthLast = new DateOnly(y, m, daysInMonth);

                    var effectiveIn = (checkInDate.Year == termStart.Year && checkInDate.Month == termStart.Month && checkInDate.Day <= 10 && y == termStart.Year && m == termStart.Month)
                        ? monthFirst
                        : checkInDate;
                    var stayStart = effectiveIn > monthFirst ? effectiveIn : monthFirst;
                    var stayEnd = actualDate < monthLast ? actualDate : monthLast;
                    int stayedDays = stayEnd >= stayStart ? (stayEnd.DayNumber - stayStart.DayNumber + 1) : 0;

                    if (stayedDays > 0)
                    {
                        bool isCheckoutMonth = (y == checkoutTargetYM.Year && m == checkoutTargetYM.Month);
                        bool isPartialMonth = stayedDays < daysInMonth;

                        // Định mức hàng tháng của sinh viên luôn cố định (Điện: 50 kWh/tháng, Nước: 3 m³/tháng)
                        decimal appliedQuota = baseMonthlyQuota;

                        List<MeterReading> monthSegments;
                        if (isCheckoutMonth)
                        {
                            var priorMidMonth = typeReadings
                                .Where(r => r.BillingPeriodId == null
                                         && r.CheckoutRequestId != req.Id
                                         && ResolveMidMonthYearMonth(r) == (y, m)
                                         && (checkoutReading == null || r.CurrentValue <= checkoutReading.PreviousValue))
                                .ToList();

                            monthSegments = new List<MeterReading>(priorMidMonth);
                            if (checkoutReading != null)
                            {
                                monthSegments.Add(checkoutReading);
                            }
                        }
                        else
                        {
                            var monthlyReading = typeReadings.FirstOrDefault(r =>
                                r.BillingPeriod != null
                                && r.CheckoutRequestId == null
                                && r.TransferRequestId == null
                                && r.BillingPeriod.TargetYear == y
                                && r.BillingPeriod.TargetMonth == m);

                            var priorMidMonth = typeReadings
                                .Where(r => r.BillingPeriodId == null
                                         && r.CheckoutRequestId != req.Id
                                         && ResolveMidMonthYearMonth(r) == (y, m)
                                         && (monthlyReading == null || r.CurrentValue <= monthlyReading.PreviousValue))
                                .ToList();

                            monthSegments = new List<MeterReading>(priorMidMonth);
                            if (monthlyReading != null)
                            {
                                monthSegments.Add(monthlyReading);
                            }
                        }

                        decimal studentMonthCons = 0m;
                        decimal roomMonthCons = 0m;
                        int maxResidentsInMonth = 1;

                        var segStart = monthFirst;
                        for (int idx = 0; idx < monthSegments.Count; idx++)
                        {
                            var seg = monthSegments[idx];
                            decimal segRoomCons = Math.Max(0m, seg.Consumption ?? (seg.CurrentValue - seg.PreviousValue));
                            roomMonthCons += segRoomCons;

                            DateOnly segEnd;
                            if (seg.CheckoutRequestId == req.Id)
                            {
                                segEnd = stayEnd;
                            }
                            else if (seg.BillingPeriodId != null && seg.CheckoutRequestId == null && seg.TransferRequestId == null)
                            {
                                segEnd = monthLast;
                            }
                            else
                            {
                                var otherEnd = seg.CheckoutRequest?.Residency?.ActualCheckOutDate
                                            ?? seg.CheckoutRequest?.ExpectedCheckOutDate
                                            ?? seg.TransferRequest?.FromResidency?.ActualCheckOutDate
                                            ?? seg.TransferRequest?.TransferDate
                                            ?? DateOnly.FromDateTime(seg.RecordedTime.AddHours(7));
                                if (otherEnd < segStart) otherEnd = segStart;
                                if (otherEnd > monthLast) otherEnd = monthLast;
                                segEnd = otherEnd;
                            }

                            // Quy tắc 1d: Chia tiêu thụ phòng ở chung theo person-days trong từng chặng công tơ
                            var personDaysByStudent = new Dictionary<int, int>();
                            foreach (var rStay in roomResidencies)
                            {
                                var rCheckIn = rStay.CheckInDate ?? termStart;
                                DateOnly? rCheckOut = rStay.Id == co.ResidencyId ? actualDate : rStay.ActualCheckOutDate;

                                var effStart = rCheckIn > segStart ? rCheckIn : segStart;
                                var effEnd = rCheckOut.HasValue && rCheckOut.Value < segEnd ? rCheckOut.Value : segEnd;
                                int d = effEnd >= effStart ? (effEnd.DayNumber - effStart.DayNumber + 1) : 0;
                                if (d > 0)
                                {
                                    personDaysByStudent[rStay.StudentId] = personDaysByStudent.GetValueOrDefault(rStay.StudentId, 0) + d;
                                }
                            }

                            if (personDaysByStudent.Count > maxResidentsInMonth)
                            {
                                maxResidentsInMonth = personDaysByStudent.Count;
                            }

                            int totalPersonDays = personDaysByStudent.Values.Sum();
                            if (totalPersonDays > 0 && personDaysByStudent.TryGetValue(req.StudentId, out var myDays) && myDays > 0)
                            {
                                studentMonthCons += segRoomCons * myDays / totalPersonDays;
                            }
                            else if (seg.CheckoutRequestId == req.Id && roomResidencies.Count > 0)
                            {
                                studentMonthCons += segRoomCons / Math.Max(1, roomResidencies.Count);
                            }

                            if (segEnd < monthLast)
                            {
                                segStart = segEnd.AddDays(1);
                            }
                        }

                        if (roomResidencies.Count > maxResidentsInMonth && monthSegments.Count == 0)
                        {
                            maxResidentsInMonth = roomResidencies.Count;
                        }

                        string periodLabel = isPartialMonth
                            ? $"T{m}/{y} ({stayStart:dd/MM} – {stayEnd:dd/MM})"
                            : $"T{m}/{y}";

                        string note;
                        if (isCheckoutMonth && checkoutReading != null)
                        {
                            note = isPartialMonth
                                ? $"Check-out, tính theo ngày ({stayedDays}/{daysInMonth} ngày · {maxResidentsInMonth} SV)"
                                : $"Check-out cuối tháng ({maxResidentsInMonth} SV)";
                        }
                        else if (isCheckoutMonth && checkoutReading == null)
                        {
                            note = isPartialMonth
                                ? $"Chờ Bảo vệ chốt công tơ Check-out ({stayedDays}/{daysInMonth} ngày)"
                                : "Chờ Bảo vệ chốt công tơ Check-out";
                        }
                        else if (monthSegments.Count == 0)
                        {
                            note = isPartialMonth
                                ? $"Lưu trú {stayedDays}/{daysInMonth} ngày (chưa chốt riêng tháng)"
                                : "Chưa chốt riêng tháng (gộp vào lần chốt kế tiếp)";
                        }
                        else if (isPartialMonth)
                        {
                            note = $"Vào ở lẻ tháng ({stayedDays}/{daysInMonth} ngày · {maxResidentsInMonth} SV)";
                        }
                        else
                        {
                            note = maxResidentsInMonth > 1
                                ? $"Chốt tháng (chia person-days {maxResidentsInMonth} SV)"
                                : "Chốt tháng";
                        }

                        rows.Add(new CheckoutUtilityMonthRowDto
                        {
                            PeriodLabel = periodLabel,
                            TargetMonth = m,
                            TargetYear = y,
                            StartDate = stayStart,
                            EndDate = stayEnd,
                            StayedDays = stayedDays,
                            DaysInMonth = daysInMonth,
                            StartReading = monthSegments.Count > 0 ? monthSegments.First().PreviousValue : null,
                            EndReading = monthSegments.Count > 0 ? monthSegments.Last().CurrentValue : null,
                            RoomConsumption = Math.Round(roomMonthCons, 2, MidpointRounding.AwayFromZero),
                            StudentConsumption = Math.Round(studentMonthCons, 2, MidpointRounding.AwayFromZero),
                            AppliedQuota = appliedQuota,
                            SharedResidentCount = maxResidentsInMonth,
                            IsCheckoutCutoff = isCheckoutMonth && checkoutReading != null,
                            Note = note,
                            EvidenceImageUrl = isCheckoutMonth ? checkoutReading?.EvidenceImageUrl : monthSegments.LastOrDefault()?.EvidenceImageUrl
                        });
                    }

                    cursor = cursor.AddMonths(1);
                }

                // Quy tắc 1b & 1c: Gộp cả kỳ rồi mới trừ định mức (Pooled), âm gán bằng 0, không bù chéo Điện - Nước
                decimal totalConsumption = Math.Round(rows.Sum(r => r.StudentConsumption), 2, MidpointRounding.AwayFromZero);
                decimal totalQuota = Math.Round(rows.Sum(r => r.AppliedQuota), 2, MidpointRounding.AwayFromZero);
                decimal excess = Math.Max(0m, Math.Round(totalConsumption - totalQuota, 2, MidpointRounding.AwayFromZero));
                decimal surcharge = Math.Round(excess * unitPrice, 0, MidpointRounding.AwayFromZero);

                return new CheckoutUtilitySummaryDto
                {
                    MeterType = meterType,
                    Unit = unit,
                    MonthlyBaseQuota = baseMonthlyQuota,
                    UnitPrice = unitPrice,
                    Rows = rows,
                    TotalConsumption = totalConsumption,
                    TotalQuota = totalQuota,
                    ExcessConsumption = excess,
                    TermSurchargeAmount = surcharge
                };
            }

            var elecSummary = BuildPooledSummary("Electricity", "kWh", 50m, elecPrice);
            var waterSummary = BuildPooledSummary("Water", "m³", 3m, waterPrice);

            decimal grossUtility = elecSummary.TermSurchargeAmount + waterSummary.TermSurchargeAmount;
            decimal alreadyBilled = await _requestRepo.GetStudentPriorTermUtilityBilledAmountAsync(
                req.StudentId,
                req.TermId,
                req.Handover?.Id);

            decimal payableUtility = Math.Max(0m, grossUtility - alreadyBilled);
            decimal payableElec = elecSummary.TermSurchargeAmount;
            decimal payableWater = waterSummary.TermSurchargeAmount;

            if (alreadyBilled > 0m)
            {
                if (payableUtility == 0m)
                {
                    payableElec = 0m;
                    payableWater = 0m;
                }
                else
                {
                    // Khấu trừ phần đã lập hóa đơn tháng trước theo tỷ lệ để tổng phải thu khớp tuyệt đối PayableUtilityAmount
                    payableElec = grossUtility > 0m
                        ? Math.Round(payableUtility * (elecSummary.TermSurchargeAmount / grossUtility), 0, MidpointRounding.AwayFromZero)
                        : 0m;
                    payableWater = Math.Max(0m, payableUtility - payableElec);
                }
            }

            var roomEquips = roomId > 0
                ? (await _requestRepo.GetRoomAndBedEquipmentsAsync(roomId, bedId) ?? new List<Equipment>())
                : new List<Equipment>();

            var equipOptions = roomEquips.Select(eq => new CheckoutEquipmentOptionDto
            {
                EquipmentId = eq.Id,
                AssetCode = eq.AssetCode,
                EquipmentName = eq.Catalog?.Name ?? eq.AssetCode,
                Category = eq.Catalog?.Category ?? string.Empty,
                IsBedEquipment = eq.BedId.HasValue,
                CurrentCondition = eq.Condition
            }).ToList();

            var damageItems = (req.Handover?.HandoverItems ?? Enumerable.Empty<HandoverItem>())
                .Where(i => i.ItemCondition != "Good")
                .OrderBy(i => i.Id)
                .Select(i => new CheckoutDamageItemDto
                {
                    HandoverItemId = i.Id,
                    EquipmentId = i.EquipmentId,
                    EquipmentCode = i.Equipment?.AssetCode ?? string.Empty,
                    EquipmentName = i.Equipment?.Catalog?.Name ?? string.Empty,
                    Category = i.Equipment?.Catalog?.Category ?? string.Empty,
                    ItemCondition = i.ItemCondition,
                    Description = i.Note,
                    CompensationAmount = i.CompensationAmount,
                    PhotoUrls = (i.HandoverPhotos ?? Enumerable.Empty<HandoverPhoto>())
                        .Select(p => p.FileUrl)
                        .Where(u => !string.IsNullOrWhiteSpace(u))
                        .ToList()
                })
                .ToList();

            decimal totalComp = damageItems.Sum(d => d.CompensationAmount);

            var invoices = (req.Handover?.Invoices ?? Enumerable.Empty<Invoice>())
                .OrderBy(i => i.Id)
                .Select(i => new BedTransferInvoiceSummaryDto
                {
                    Id = i.Id,
                    InvoiceNumber = i.InvoiceNumber,
                    InvoiceType = i.InvoiceType,
                    Status = i.Status,
                    TotalAmount = i.Amount,
                    IssueDate = DateOnly.FromDateTime(i.IssuedTime),
                    DueDate = i.DueDate,
                    Description = i.InvoiceType == "Compensation"
                        ? "Hóa đơn bồi thường thiết bị trả phòng"
                        : "Hóa đơn điện nước quyết toán trả phòng"
                })
                .ToList();

            return new CheckoutSettlementDto
            {
                RequestId = req.Id,
                RequestCode = $"REQ-{req.Id:D6}",
                Status = req.Status,
                Reason = req.Reason,
                RejectReason = req.RejectReason,
                ManagerNote = req.Handover?.ManagerNote,
                StudentId = req.StudentId,
                StudentName = req.Student?.User?.FullName ?? string.Empty,
                StudentCode = req.Student?.User?.Code ?? string.Empty,
                StudentEmail = req.Student?.User?.Email,
                StudentPhone = req.Student?.User?.Phone,
                ResidencyId = co.ResidencyId,
                DormId = block?.DormId ?? 0,
                DormName = dorm?.Name ?? string.Empty,
                BlockCode = block?.Code ?? string.Empty,
                BlockName = block?.Name ?? string.Empty,
                RoomId = roomId,
                RoomNumber = room?.RoomNumber ?? string.Empty,
                BedId = bedId,
                BedCode = bed?.BedCode ?? string.Empty,
                TermId = req.TermId,
                TermName = term?.Name ?? string.Empty,
                AcademicYear = term?.AcademicYear ?? string.Empty,
                TermStartDate = termStart,
                TermEndDate = termEnd,
                CheckInDate = checkInDate,
                ExpectedCheckOutDate = co.ExpectedCheckOutDate,
                ActualCheckOutDate = actualDate,
                HandoverCompleted = req.Handover != null,
                HandoverId = req.Handover?.Id,
                HandoverCode = req.Handover != null ? $"BBN-{req.Handover.Id:D5}" : null,
                InspectorName = req.Handover?.Guard?.User?.FullName,
                InspectionCompletedTime = req.Handover?.CompletedTime,
                InspectionNote = req.Handover?.BelongingsNote,
                Electricity = elecSummary,
                Water = waterSummary,
                GrossUtilitySurcharge = grossUtility,
                AlreadyBilledUtilityAmount = alreadyBilled,
                PayableElectricityAmount = payableElec,
                PayableWaterAmount = payableWater,
                PayableUtilityAmount = payableUtility,
                RoomEquipments = equipOptions,
                DamageItems = damageItems,
                TotalCompensationAmount = totalComp,
                FinalTotalAmount = payableUtility + totalComp,
                Invoices = invoices
            };
        }

        private static bool IsExpiredStayCheckout(CheckoutRequest? co)
        {
            return co != null
                && co.IsExceptionalCase
                && !string.IsNullOrWhiteSpace(co.ExceptionNote)
                && co.ExceptionNote.Contains("[EXPIRED_STAY]", StringComparison.OrdinalIgnoreCase);
        }

        public async Task<List<ExpiredStayCheckoutItemDto>> GetExpiredStayCheckoutsAsync()
        {
            var today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
            var residencies = await _requestRepo.GetExpiredStayResidenciesForCheckoutAsync(today);
            var activeCheckoutStatuses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "Pending", "Approved", "Completed"
            };

            return residencies.Select(r =>
            {
                var bed = r.Bed;
                var room = bed?.Room;
                var block = room?.Block;
                var dorm = block?.Dorm;
                var term = r.Term;
                var user = r.Student?.User;

                var existingCo = (r.CheckoutRequests ?? Enumerable.Empty<CheckoutRequest>())
                    .Where(c => c.Request != null && activeCheckoutStatuses.Contains(c.Request.Status))
                    .OrderByDescending(c => c.Request.CreatedTime)
                    .FirstOrDefault();

                var effectiveEndDate = r.PlannedCheckOutDate.HasValue && r.PlannedCheckOutDate.Value < (term?.EndDate ?? today)
                    ? r.PlannedCheckOutDate.Value
                    : (term?.EndDate ?? today);
                var overdueDays = Math.Max(0, today.DayNumber - effectiveEndDate.DayNumber);

                return new ExpiredStayCheckoutItemDto
                {
                    ResidencyId = r.Id,
                    ResidencyCode = $"RES-{r.Id:D4}",
                    ResidencyStatus = r.Status,
                    StudentId = r.StudentId,
                    StudentCode = user?.Code ?? string.Empty,
                    StudentName = user?.FullName ?? string.Empty,
                    StudentGender = user?.Gender ?? string.Empty,
                    StudentPhone = user?.Phone,
                    StudentEmail = user?.Email,
                    StudentAccountStatus = user?.AccountStatus,
                    DormId = block?.DormId ?? 0,
                    DormName = dorm?.Name ?? string.Empty,
                    BlockId = room?.BlockId ?? 0,
                    BlockCode = block?.Code ?? string.Empty,
                    BlockName = block?.Name ?? string.Empty,
                    RoomId = bed?.RoomId ?? 0,
                    RoomNumber = room?.RoomNumber ?? string.Empty,
                    BedId = r.BedId,
                    BedCode = bed?.BedCode ?? string.Empty,
                    TermId = r.TermId,
                    TermName = term?.Name ?? string.Empty,
                    AcademicYear = term?.AcademicYear ?? string.Empty,
                    TermStartDate = term?.StartDate ?? DateOnly.MinValue,
                    TermEndDate = term?.EndDate ?? DateOnly.MinValue,
                    CheckInDate = r.CheckInDate,
                    PlannedCheckOutDate = r.PlannedCheckOutDate,
                    ActualCheckOutDate = r.ActualCheckOutDate,
                    OverdueDays = overdueDays,
                    CheckoutState = existingCo != null ? "Processed" : "ExpiredStay",
                    CheckoutRequestId = existingCo?.RequestId,
                    CheckoutRequestCode = existingCo != null ? $"REQ-{existingCo.RequestId:D6}" : null,
                    CheckoutRequestStatus = existingCo?.Request?.Status,
                    AssignedGuardId = existingCo?.AssignedGuardId,
                    AssignedGuardName = existingCo?.AssignedGuard?.User?.FullName,
                    HandoverCompleted = existingCo?.Request?.Handover != null,
                    CreatedCheckoutTime = existingCo?.Request?.CreatedTime
                };
            }).ToList();
        }

        public async Task<BulkCreateExpiredCheckoutResultDto> BulkCreateExpiredCheckoutsAsync(
            int managerId,
            BulkCreateExpiredCheckoutDto dto)
        {
            var today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
            var now = DateTime.UtcNow;

            var allCandidates = await _requestRepo.GetExpiredStayResidenciesForCheckoutAsync(today);
            var activeCheckoutStatuses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "Pending", "Approved", "Completed"
            };

            var unhandledCandidates = allCandidates
                .Where(r => r.Status == "Active"
                         && !(r.CheckoutRequests ?? Enumerable.Empty<CheckoutRequest>())
                             .Any(c => c.Request != null && activeCheckoutStatuses.Contains(c.Request.Status)))
                .ToList();

            List<Residency> targets;
            if (dto?.ResidencyIds != null && dto.ResidencyIds.Count > 0)
            {
                var targetSet = dto.ResidencyIds.ToHashSet();
                targets = unhandledCandidates.Where(r => targetSet.Contains(r.Id)).ToList();
            }
            else
            {
                targets = unhandledCandidates;
            }

            if (targets.Count == 0)
            {
                return new BulkCreateExpiredCheckoutResultDto
                {
                    CreatedCount = 0,
                    SkippedCount = dto?.ResidencyIds?.Count ?? 0,
                    Message = "Không có sinh viên hết hạn lưu trú nào chưa tạo đơn trả phòng để xử lý."
                };
            }

            var allGuards = await _requestRepo.GetGuardsAsync() ?? new List<Guard>();
            var guardsByDorm = allGuards
                .GroupBy(g => g.DormId)
                .ToDictionary(grp => grp.Key, grp => grp.ToList());

            var customNote = string.IsNullOrWhiteSpace(dto?.Note) ? null : dto!.Note!.Trim();
            var entries = new List<(Request Request, CheckoutRequest Checkout, RequestLog Log, List<Notification> Notifications)>();
            var allNotifications = new List<Notification>();

            foreach (var r in targets)
            {
                var bed = r.Bed;
                var room = bed?.Room;
                var block = room?.Block;
                var dormId = block?.DormId ?? 0;
                var termName = r.Term != null ? $"{r.Term.Name} ({r.Term.AcademicYear})" : $"Học kỳ #{r.TermId}";
                var roomNumber = room?.RoomNumber ?? string.Empty;
                var bedCode = bed?.BedCode ?? string.Empty;
                var studentUser = r.Student?.User;
                var studentLabel = studentUser != null
                    ? $"{studentUser.FullName} ({studentUser.Code})"
                    : $"SV #{r.StudentId}";

                guardsByDorm.TryGetValue(dormId, out var dormGuards);
                var primaryGuard = dormGuards?.FirstOrDefault();

                var reasonText = customNote
                    ?? $"Hết hạn lưu trú {termName} — Sinh viên chưa làm đơn trả phòng và không giữ giường/đăng ký lưu trú kỳ tiếp theo.";

                var request = new Request
                {
                    StudentId = r.StudentId,
                    TermId = r.TermId,
                    RequestType = "Checkout",
                    Status = "Approved",
                    Reason = reasonText.Length > 500 ? reasonText[..500] : reasonText,
                    ProcessedById = managerId,
                    CreatedTime = now,
                    ProcessedTime = now
                };

                var checkout = new CheckoutRequest
                {
                    ResidencyId = r.Id,
                    ExpectedCheckOutDate = today,
                    AssignedGuardId = primaryGuard?.UserId,
                    ReviewedById = managerId,
                    ReviewedTime = now,
                    IsExceptionalCase = true,
                    ExceptionNote = "[EXPIRED_STAY] BQL tạo đơn trả phòng do sinh viên hết hạn lưu trú cuối kỳ (không có Keeping)."
                };

                var guardLabel = primaryGuard?.User?.FullName ?? "Bảo vệ tòa KTX";
                var log = new RequestLog
                {
                    FromStatus = null,
                    ToStatus = "Approved",
                    Note = $"Ban Quản lý tạo đơn trả phòng hết hạn lưu trú P.{roomNumber} - Giường {bedCode} và chuyển {guardLabel} kiểm tra phòng.",
                    ChangeTime = now,
                    ChangedById = managerId
                };

                var notifications = new List<Notification>
                {
                    new Notification
                    {
                        UserId = r.StudentId,
                        Channel = "InApp",
                        Title = "Thông báo trả phòng do hết hạn lưu trú ({REQ_CODE})",
                        Content = $"Thời gian lưu trú {termName} tại P.{roomNumber} - Giường {bedCode} đã hết hạn. Ban Quản lý đã tạo đơn trả phòng {{REQ_CODE}} và phân công Bảo vệ kiểm tra bàn giao phòng.",
                        ReferenceType = "Request",
                        ReferenceId = null,
                        ReadFlag = false,
                        SentTime = now
                    }
                };

                var notifyGuardIds = dormGuards != null && dormGuards.Count > 0
                    ? dormGuards.Select(g => g.UserId).Distinct().ToList()
                    : new List<int>();

                foreach (var gId in notifyGuardIds)
                {
                    notifications.Add(new Notification
                    {
                        UserId = gId,
                        Channel = "InApp",
                        Title = "Nhiệm vụ kiểm tra trả phòng hết hạn lưu trú ({REQ_CODE})",
                        Content = $"Ban Quản lý đã tạo đơn trả phòng {{REQ_CODE}} cho sinh viên hết hạn lưu trú {studentLabel} tại P.{roomNumber} - Giường {bedCode}. Vui lòng kiểm tra thiết bị và chốt chỉ số điện nước.",
                        ReferenceType = "Request",
                        ReferenceId = null,
                        ReadFlag = false,
                        SentTime = now
                    });
                }

                entries.Add((request, checkout, log, notifications));
                allNotifications.AddRange(notifications);
            }

            var createdRequests = await _requestRepo.BulkCreateExpiredCheckoutRequestsAsync(managerId, entries);
            var createdIds = createdRequests.Select(x => x.Id).ToHashSet();
            var sentNotifs = allNotifications
                .Where(n => !string.IsNullOrEmpty(n.ReferenceId) && int.TryParse(n.ReferenceId, out var rId) && createdIds.Contains(rId))
                .ToList();

            if (sentNotifs.Count > 0)
            {
                await PushRealtimeAsync(sentNotifs);
            }

            var requestedCount = dto?.ResidencyIds?.Count ?? targets.Count;
            var skippedCount = Math.Max(0, requestedCount - createdRequests.Count);

            return new BulkCreateExpiredCheckoutResultDto
            {
                CreatedCount = createdRequests.Count,
                SkippedCount = skippedCount,
                CreatedRequestIds = createdRequests.Select(x => x.Id).ToList(),
                Message = createdRequests.Count > 0
                    ? $"Đã tạo thành công {createdRequests.Count} đơn Checkout hết hạn lưu trú và chuyển sang cho Bảo vệ kiểm tra phòng."
                    : "Không có đơn Checkout mới nào được tạo (các sinh viên đã được xử lý trước đó)."
            };
        }
    }
}
