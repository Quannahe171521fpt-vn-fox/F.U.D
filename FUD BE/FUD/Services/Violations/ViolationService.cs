using FUD.DTOs.Violations;
using FUD.Infrastructure.Email;
using FUD.Infrastructure.Storage;
using FUD.Models;
using FUD.Repositories.Interfaces.Violations;
using FUD.Services.Interfaces;
using FUD.Services.Interfaces.Violations;
using Microsoft.Extensions.Caching.Memory;

namespace FUD.Services.Violations
{
    public class ViolationService : IViolationService
    {
        private readonly IViolationRepository _violationRepo;
        private readonly IFileStorage _fileStorage;
        private readonly IEmailSender _emailSender;
        private readonly IInAppNotificationService? _inAppNotificationService;
        private readonly IMemoryCache? _cache;

        public ViolationService(
            IViolationRepository violationRepo,
            IFileStorage fileStorage,
            IEmailSender emailSender,
            IInAppNotificationService? inAppNotificationService = null,
            IMemoryCache? cache = null)
        {
            _violationRepo = violationRepo;
            _fileStorage = fileStorage;
            _emailSender = emailSender;
            _inAppNotificationService = inAppNotificationService;
            _cache = cache;
        }

        public async Task<List<ViolationTypeDto>> GetViolationTypesAsync()
        {
            var types = await _violationRepo.GetViolationTypesAsync();
            return types.Select(t => new ViolationTypeDto
            {
                Id = t.Id,
                Name = t.Name
            }).ToList();
        }

        public async Task<List<RoomStudentDto>> GetStudentsByRoomAsync(int roomId, int? guardUserId = null)
        {
            if (guardUserId.HasValue)
            {
                var guardDormId = await _violationRepo.GetGuardDormIdAsync(guardUserId.Value);
                var roomDormId = await _violationRepo.GetRoomDormIdAsync(roomId);
                if (!guardDormId.HasValue || !roomDormId.HasValue || guardDormId.Value != roomDormId.Value)
                {
                    throw new UnauthorizedAccessException("Bạn chỉ được xem danh sách sinh viên của phòng thuộc khu KTX mình phụ trách.");
                }
            }

            var residencies = await _violationRepo.GetActiveResidenciesByRoomIdAsync(roomId);
            return residencies
                .Where(r => r.Student != null && r.Student.User != null)
                .Select(r => new RoomStudentDto
                {
                    StudentId = r.StudentId,
                    StudentCode = r.Student?.User?.Code ?? string.Empty,
                    FullName = r.Student?.User?.FullName ?? string.Empty,
                    BedCode = r.Bed?.BedCode ?? string.Empty,
                    StatusDescription = $"Đang ở · Giường {r.Bed?.BedCode ?? "N/A"}",
                    ResidencyId = r.Id
                }).ToList();
        }

        public async Task<RoomStudentDto?> SearchStudentByCodeAsync(string studentCode, int? currentRoomId = null, int? guardUserId = null)
        {
            int? guardDormId = null;
            if (guardUserId.HasValue)
            {
                guardDormId = await _violationRepo.GetGuardDormIdAsync(guardUserId.Value);
                if (!guardDormId.HasValue)
                {
                    throw new UnauthorizedAccessException("Tài khoản bảo vệ chưa được phân công khu KTX.");
                }

                if (currentRoomId.HasValue)
                {
                    var roomDormId = await _violationRepo.GetRoomDormIdAsync(currentRoomId.Value);
                    if (!roomDormId.HasValue || roomDormId.Value != guardDormId.Value)
                    {
                        throw new UnauthorizedAccessException("Bạn chỉ được tra cứu sinh viên trong khu KTX mình phụ trách.");
                    }
                }
            }

            var student = await _violationRepo.GetStudentByCodeAsync(studentCode.Trim());
            if (student == null) return null;

            var residency = await _violationRepo.GetCurrentResidencyByStudentIdAsync(student.UserId);
            if (guardDormId.HasValue)
            {
                var studentDormId = residency?.Bed?.Room?.Block?.DormId;
                if (!studentDormId.HasValue || studentDormId.Value != guardDormId.Value)
                {
                    throw new UnauthorizedAccessException("Bạn chỉ được tra cứu sinh viên đang lưu trú thuộc khu KTX mình phụ trách.");
                }
            }

            var bedCode = residency?.Bed?.BedCode ?? "Không có";
            var roomInfo = residency?.Bed?.Room != null ? $"Phòng {residency.Bed.Room.RoomNumber}" : "Chưa xếp phòng";

            return new RoomStudentDto
            {
                StudentId = student.UserId,
                StudentCode = student.User?.Code ?? string.Empty,
                FullName = student.User?.FullName ?? string.Empty,
                BedCode = bedCode,
                StatusDescription = residency != null ? $"Đang ở · {roomInfo} (Giường {bedCode})" : "Chưa có lưu trú",
                ResidencyId = residency?.Id
            };
        }

        public async Task<List<ViolationItemDto>> RecordViolationsAsync(CreateViolationRequestDto request, int guardUserId)
        {
            if (request.StudentIds == null || request.StudentIds.Count == 0)
            {
                throw new ArgumentException("Phải chọn ít nhất 1 sinh viên vi phạm.");
            }

            if (!await _violationRepo.RoomExistsAsync(request.RoomId))
            {
                throw new ArgumentException("Phòng không tồn tại.");
            }

            if (string.IsNullOrWhiteSpace(request.Description))
            {
                throw new ArgumentException("Mô tả vi phạm không được để trống.");
            }

            if (request.Evidences == null || request.Evidences.Count == 0)
            {
                throw new ArgumentException("Yêu cầu tối thiểu 1 ảnh minh chứng.");
            }

            var guardDormId = await _violationRepo.GetGuardDormIdAsync(guardUserId);
            var roomDormId = await _violationRepo.GetRoomDormIdAsync(request.RoomId);
            if (!guardDormId.HasValue || !roomDormId.HasValue || guardDormId.Value != roomDormId.Value)
            {
                throw new UnauthorizedAccessException("Bạn chỉ được ghi nhận vi phạm cho phòng thuộc khu KTX mình phụ trách.");
            }

            var occTime = request.OccurrenceTime == default ? DateTime.UtcNow : request.OccurrenceTime.ToUniversalTime();

            // 1. Upload ảnh trực tiếp lên Cloudinary
            var uploadedUrls = await _fileStorage.UploadImagesAsync(request.Evidences, "violations");
            if (uploadedUrls.Count == 0)
            {
                throw new InvalidOperationException("Không thể tải lên ảnh minh chứng lên Cloudinary.");
            }

            // 2. Tạo bản ghi vi phạm cho từng sinh viên (Bỏ kiểm tra trùng lặp theo yêu cầu)
            var violationsToCreate = new List<Violation>();

            for (int i = 0; i < request.StudentIds.Count; i++)
            {
                var sId = request.StudentIds[i];
                var residency = await _violationRepo.GetCurrentResidencyByStudentIdAsync(sId);
                var code = await _violationRepo.GenerateViolationCodeAsync();
                
                if (violationsToCreate.Any(v => v.Code == code))
                {
                    code = $"{code}-{i + 1}";
                }

                var violation = new Violation
                {
                    Code = code,
                    StudentId = sId,
                    RoomId = request.RoomId,
                    ResidencyId = residency?.Id,
                    ViolationTypeId = request.ViolationTypeId,
                    RecordedById = guardUserId,
                    OccurrenceTime = occTime,
                    Description = request.Description,
                    InitialLevel = null,
                    RequestDeadline = DateTime.UtcNow.AddHours(24),
                    Status = "Recorded",
                    ViolationEvidences = uploadedUrls.Select(url => new ViolationEvidence
                    {
                        Source = "Guard",
                        FileUrl = url
                    }).ToList()
                };

                violationsToCreate.Add(violation);
            }

            await _violationRepo.AddViolationsAsync(violationsToCreate);

            if (_inAppNotificationService != null && violationsToCreate.Count > 0)
            {
                var codes = string.Join(", ", violationsToCreate.Select(v => v.Code));
                await _inAppNotificationService.NotifyRolesAsync(
                    new[] { AccountConstants.Roles.Manager },
                    "Biên bản vi phạm mới",
                    $"Bảo vệ vừa lập {violationsToCreate.Count} biên bản vi phạm ({codes}).",
                    "Violation",
                    violationsToCreate[0].Id.ToString(),
                    skipEmail: true);

                var managerEmails = await _violationRepo.GetManagerEmailsAsync();
                foreach (var mEmail in managerEmails)
                {
                    _ = _emailSender.SendEmailAsync(
                        mEmail,
                        $"[KTX FUD] Biên bản vi phạm mới ({codes})",
                        $"<p>Chào Ban Quản lý,</p><p>Bảo vệ vừa lập {violationsToCreate.Count} biên bản vi phạm mới: <strong>{codes}</strong>.</p><p>Vui lòng kiểm tra trên hệ thống để theo dõi và xử lý.</p>");
                }

                // Lấy email sinh viên theo batch (tránh v.Student null sau AddRange)
                var studentIds = violationsToCreate.Select(v => v.StudentId).Distinct();
                var studentEmails = await _violationRepo.GetStudentEmailsByIdsAsync(studentIds);

                foreach (var v in violationsToCreate)
                {
                    await _inAppNotificationService.NotifyUserAsync(
                        v.StudentId,
                        $"Thông báo biên bản vi phạm {v.Code}",
                        $"Bạn vừa bị lập biên bản vi phạm {v.Code}. Bạn có 24 giờ để gửi đơn khiếu nại nếu chưa đồng ý.",
                        "Violation",
                        v.Id.ToString(),
                        skipEmail: true);

                    if (studentEmails.TryGetValue(v.StudentId, out var studentEmail) &&
                        !string.IsNullOrWhiteSpace(studentEmail))
                    {
                        _ = _emailSender.SendEmailAsync(
                            studentEmail,
                            $"[KTX FUD] Thông báo biên bản vi phạm {v.Code}",
                            $"<p>Chào bạn,</p><p>Bạn vừa bị lập biên bản vi phạm <strong>{v.Code}</strong> lúc {v.OccurrenceTime.ToLocalTime():dd/MM/yyyy HH:mm}.</p><p>Bạn có 24 giờ để gửi đơn khiếu nại trên hệ thống nếu chưa đồng ý.</p>");
                    }
                }
            }

            return violationsToCreate.Select(MapToDto).ToList();
        }

        public async Task<List<ViolationItemDto>> GetViolationsAsync(int? roomId = null, int? studentId = null, string? status = null, int? guardUserId = null)
        {
            int? dormId = null;
            if (guardUserId.HasValue)
            {
                dormId = await _violationRepo.GetGuardDormIdAsync(guardUserId.Value);
                if (!dormId.HasValue)
                {
                    // Nếu là Guard nhưng không có dorm gán thì không xem được biên bản nào
                    return new List<ViolationItemDto>();
                }
            }

            var violations = await _violationRepo.GetViolationsAsync(roomId, studentId, status, dormId);
            var now = DateTime.UtcNow;

            // Tự động Finalize các biên bản đã được định mức (có InitialLevel) nhưng SV không gửi request trong hạn 24h
            var toFinalize = violations.Where(v =>
                v.Status == "Recorded" &&
                v.InitialLevel != null &&
                v.RequestDeadline.HasValue &&
                now > v.RequestDeadline.Value &&
                (v.ComplaintRequests == null || !v.ComplaintRequests.Any())).ToList();

            if (toFinalize.Count > 0)
            {
                // Batch update tất cả cùng lúc theo InitialLevel từng record
                // Group theo finalLevel để gom thành ít hơn DB round-trips
                var byLevel = toFinalize.GroupBy(v => v.InitialLevel ?? "Cảnh cáo");
                foreach (var grp in byLevel)
                {
                    await _violationRepo.BatchFinalizeViolationsAsync(grp.Select(v => v.Id), grp.Key, now);
                }

                // Cập nhật in-memory để MapToDto trả về đúng
                foreach (var v in toFinalize)
                {
                    v.Status = "Finalized";
                    v.FinalLevel = v.InitialLevel ?? "Cảnh cáo";
                    v.FinalizedTime = now;
                }

                // Xử lý các hành động phụ: suspend + notify (fire-and-forget để không chặn API)
                _ = Task.Run(async () =>
                {
                    foreach (var v in toFinalize)
                    {
                        // Khóa đình chỉ sinh viên nếu mức phạt là Đình chỉ / Buộc rời
                        if (!string.IsNullOrEmpty(v.FinalLevel) && (v.FinalLevel.Contains("Đình chỉ") || v.FinalLevel.Contains("Buộc rời")))
                        {
                            var studentUser = await _violationRepo.GetUserByIdAsync(v.StudentId);
                            if (studentUser != null && studentUser.AccountStatus != "Suspended")
                            {
                                studentUser.AccountStatus = "Suspended";
                                studentUser.SuspendedAt = now;
                                studentUser.SuspendedById = v.EvaluatedById;
                                studentUser.SuspensionReason = $"Bị đình chỉ nội trú theo quyết định kỷ luật biên bản {v.Code} ({v.FinalLevel})";
                                await _violationRepo.UpdateUserAsync(studentUser);
                                _cache?.Remove($"user_status_{studentUser.Id}");
                            }
                        }

                        if (_inAppNotificationService != null)
                        {
                            await _inAppNotificationService.NotifyUserAsync(
                                v.StudentId,
                                $"Kết luận chính thức biên bản {v.Code}",
                                $"Biên bản {v.Code} đã quá hạn khiếu nại 24h và được chốt mức độ: {v.FinalLevel}.",
                                "Violation",
                                v.Id.ToString());
                        }
                    }
                });
            }

            return violations.Select(MapToDto).ToList();
        }

        public async Task<ViolationItemDto?> GetViolationByIdAsync(
            int id,
            int? callerUserId = null,
            bool isManagerOrAdmin = true,
            bool isGuard = false)
        {
            var v = await _violationRepo.GetViolationByIdAsync(id);
            if (v == null) return null;

            if (!isManagerOrAdmin)
            {
                if (isGuard)
                {
                    if (!callerUserId.HasValue)
                    {
                        throw new UnauthorizedAccessException("Không xác định được danh tính bảo vệ.");
                    }

                    var guardDormId = await _violationRepo.GetGuardDormIdAsync(callerUserId.Value);
                    var violationDormId = v.Room?.Block?.DormId;
                    if (!guardDormId.HasValue || !violationDormId.HasValue || guardDormId.Value != violationDormId.Value)
                    {
                        throw new UnauthorizedAccessException("Bạn không có quyền xem biên bản vi phạm của khu KTX khác.");
                    }
                }
                else
                {
                    if (!callerUserId.HasValue || v.StudentId != callerUserId.Value)
                    {
                        throw new UnauthorizedAccessException("Bạn chỉ được xem biên bản vi phạm của chính mình.");
                    }
                }
            }

            var dto = MapToDto(v);
            dto.PriorViolationsCount = await _violationRepo.GetStudentPriorViolationsCountAsync(v.StudentId, v.Id);
            return dto;
        }

        // UC19: Danh sách thông báo vi phạm dành cho Sinh viên đang đăng nhập
        public async Task<List<ViolationItemDto>> GetStudentNoticesAsync(int studentUserId)
        {
            var list = await _violationRepo.GetViolationsAsync(studentId: studentUserId);
            var now = DateTime.UtcNow;

            // Kiểm tra và tự động chuyển các biên bản quá hạn 24h mà SV không kháng cáo sang Finalized
            foreach (var v in list.Where(v => v.Status == "Recorded" && v.InitialLevel != null && v.RequestDeadline.HasValue && now > v.RequestDeadline.Value && (v.ComplaintRequests == null || !v.ComplaintRequests.Any())))
            {
                v.Status = "Finalized";
                v.FinalLevel = v.InitialLevel ?? "Cảnh cáo";
                v.FinalizedTime = now;
                await _violationRepo.UpdateViolationAsync(v);

                // Khóa đình chỉ sinh viên nếu mức phạt là Đình chỉ
                if (!string.IsNullOrEmpty(v.FinalLevel) && (v.FinalLevel.Contains("Đình chỉ") || v.FinalLevel.Contains("Buộc rời")))
                {
                    var studentUser = await _violationRepo.GetUserByIdAsync(v.StudentId);
                    if (studentUser != null && studentUser.AccountStatus != "Suspended")
                    {
                        studentUser.AccountStatus = "Suspended";
                        studentUser.SuspendedAt = now;
                        studentUser.SuspendedById = v.EvaluatedById;
                        studentUser.SuspensionReason = $"Bị đình chỉ nội trú theo quyết định kỷ luật biên bản {v.Code} ({v.FinalLevel})";
                        await _violationRepo.UpdateUserAsync(studentUser);
                        _cache?.Remove($"user_status_{studentUser.Id}");
                    }
                }

                if (_inAppNotificationService != null)
                {
                    await _inAppNotificationService.NotifyUserAsync(
                        v.StudentId,
                        $"Kết luận chính thức biên bản {v.Code}",
                        $"Biên bản {v.Code} đã quá hạn khiếu nại 24h và được chốt mức độ: {v.FinalLevel}.",
                        "Violation",
                        v.Id.ToString());
                }
            }

            // Các biên bản đã được BQL thông báo (Recorded, Finalized)
            var notices = list.Where(v => v.Status != "Dismissed").ToList();
            return notices.Select(MapToDto).ToList();
        }

        // UC21: Lịch sử vi phạm cá nhân của sinh viên
        public async Task<List<ViolationItemDto>> GetStudentHistoryAsync(int studentUserId, string? term = null, string? status = null)
        {
            var list = await _violationRepo.GetViolationsAsync(studentId: studentUserId);
            var query = list.AsEnumerable();

            if (!string.IsNullOrWhiteSpace(status))
            {
                query = query.Where(v => v.Status.Equals(status, StringComparison.OrdinalIgnoreCase));
            }

            if (!string.IsNullOrWhiteSpace(term))
            {
                query = query.Where(v => v.Residency?.Term?.Name != null && v.Residency.Term.Name.Contains(term, StringComparison.OrdinalIgnoreCase));
            }

            return query.Select(MapToDto).ToList();
        }

        private static string Enc(string? v) => System.Net.WebUtility.HtmlEncode(v ?? string.Empty);

        // UC23: Quản lý đánh giá mức độ vi phạm ban đầu, gửi thông báo & set hạn gửi request
        public async Task<ViolationItemDto> EvaluateViolationAsync(int violationId, int managerUserId, EvaluateViolationRequestDto request)
        {
            var violation = await _violationRepo.GetViolationByIdAsync(violationId);
            if (violation == null)
            {
                throw new ArgumentException("Không tìm thấy hồ sơ vi phạm.");
            }

            if (string.IsNullOrWhiteSpace(request.InitialLevel))
            {
                throw new ArgumentException("Vui lòng chọn mức độ vi phạm.");
            }

            // Không cho phép Manager điều chỉnh trạng thái ở Violation nếu vẫn còn trong hạn 24h hoặc sinh viên đã gửi khiếu nại (xử lý ở Request)
            var hasComplained = violation.ComplaintRequests != null && violation.ComplaintRequests.Any();
            if (hasComplained)
            {
                throw new InvalidOperationException("Sinh viên đã gửi đơn khiếu nại trong hạn 24 giờ. Vui lòng kết luận chính thức tại phân hệ Quản lý Đơn từ (Requests).");
            }
            if (violation.RequestDeadline.HasValue && DateTime.UtcNow <= violation.RequestDeadline.Value)
            {
                throw new InvalidOperationException("Sinh viên đang trong thời gian 24 giờ khiếu nại. Bạn chỉ có thể kết luận chính thức ở Violation sau khi hết hạn 24 giờ.");
            }

            // Nếu quản lý bác bỏ do thiếu bằng chứng (A3: Insufficient evidence)
            if (request.InitialLevel == "Bác bỏ" || request.InitialLevel == "Dismissed")
            {
                if (string.IsNullOrWhiteSpace(request.ManagerNote))
                {
                    throw new ArgumentException("Vui lòng nhập lý do bác bỏ hồ sơ vi phạm.");
                }
                violation.EvaluatedById = managerUserId;
                violation.ManagerNote = request.ManagerNote;
                violation.Status = "Dismissed";
                violation.FinalizedTime = DateTime.UtcNow;
                await _violationRepo.UpdateViolationAsync(violation);
                var dismissedUpdated = await _violationRepo.GetViolationByIdAsync(violation.Id);

                if (_inAppNotificationService != null)
                {
                    await _inAppNotificationService.NotifyUserAsync(
                        violation.StudentId,
                        $"Biên bản vi phạm {violation.Code} đã được bác bỏ",
                        $"Ban Quản lý đã bác bỏ biên bản {violation.Code}. Lý do: {request.ManagerNote}",
                        "Violation",
                        violation.Id.ToString(),
                        skipEmail: true);
                }

                // Gửi email thông báo bác bỏ cho sinh viên
                var studentEmail = dismissedUpdated?.Student?.User?.Email;
                if (!string.IsNullOrWhiteSpace(studentEmail))
                {
                    _ = _emailSender.SendEmailAsync(
                        studentEmail,
                        $"[KTX FUD] Thông báo bác bỏ biên bản vi phạm {violation.Code}",
                        $@"<h3>Kính gửi sinh viên {Enc(dismissedUpdated?.Student?.User?.FullName)},</h3>
                           <p>Ban Quản lý KTX FUD thông báo biên bản vi phạm <strong>{Enc(violation.Code)}</strong> đã được <strong>BÁC BỎ</strong>.</p>
                           <p><strong>Lý do:</strong> {Enc(request.ManagerNote)}</p>
                           <p>Hồ sơ này không ghi nhận kỷ luật vào tài khoản của bạn.</p>
                           <br/><p>Trân trọng,<br/>Ban Quản lý Ký túc xá FUD</p>"
                    );
                }

                return MapToDto(dismissedUpdated!);
            }

            violation.EvaluatedById = managerUserId;
            violation.InitialLevel = request.InitialLevel;
            violation.ManagerNote = request.ManagerNote;
            // 24 giờ cho sinh viên gửi request kháng cáo
            violation.RequestDeadline = DateTime.UtcNow.AddHours(24);
            violation.Status = "Recorded";

            await _violationRepo.UpdateViolationAsync(violation);

            // Mức độ ban đầu: đình chỉ thì chưa đình chỉ ngay (chỉ đình chỉ nếu không gửi complaint trong 24h hoặc sau khi complaint bị từ chối)

            var updated = await _violationRepo.GetViolationByIdAsync(violation.Id);

            if (_inAppNotificationService != null)
            {
                await _inAppNotificationService.NotifyUserAsync(
                    violation.StudentId,
                    $"Thông báo xử lý vi phạm {violation.Code}",
                    $"Hành vi: {updated?.ViolationType?.Name}. Mức độ đánh giá: {request.InitialLevel}. Bạn có 24 giờ để gửi đơn khiếu nại nếu chưa đồng ý.",
                    "Violation",
                    violation.Id.ToString(),
                    skipEmail: true);
            }

            // Gửi email thông báo quyết định xử lý vi phạm cho sinh viên
            var email = updated?.Student?.User?.Email;
            if (!string.IsNullOrWhiteSpace(email))
            {
                _ = _emailSender.SendEmailAsync(
                    email,
                    $"[KTX FUD] Thông báo xử lý vi phạm kỷ luật {violation.Code}",
                    $@"<h3>Kính gửi sinh viên {Enc(updated?.Student?.User?.FullName)},</h3>
                       <p>Ban Quản lý KTX FUD thông báo về việc xử lý biên bản vi phạm <strong>{Enc(violation.Code)}</strong> của bạn như sau:</p>
                       <ul>
                         <li><strong>Hành vi vi phạm:</strong> {Enc(updated?.ViolationType?.Name)}</li>
                         <li><strong>Mức độ đánh giá:</strong> <span style='color:red;font-weight:bold;'>{Enc(request.InitialLevel)}</span></li>
                         <li><strong>Thời điểm vi phạm:</strong> {updated?.OccurrenceTime:dd/MM/yyyy HH:mm}</li>
                         <li><strong>Ghi chú từ BQL:</strong> {Enc(request.ManagerNote ?? "Không có")}</li>
                       </ul>
                       <p>Nếu bạn thấy quyết định này chưa thỏa đáng, vui lòng truy cập hệ thống và gửi <strong>Đơn khiếu nại (Request)</strong> trong vòng 24 giờ tới.</p>
                       <br/><p>Trân trọng,<br/>Ban Quản lý Ký túc xá FUD</p>"
                );
            }

            return MapToDto(updated!);
        }

        public async Task UnsuspendStudentAsync(int studentId, int managerUserId, string? note = null)
        {
            var studentUser = await _violationRepo.GetUserByIdAsync(studentId);
            if (studentUser == null)
            {
                throw new ArgumentException("Không tìm thấy thông tin sinh viên.");
            }

            studentUser.AccountStatus = "Active";
            studentUser.SuspendedAt = null;
            studentUser.SuspendedById = null;
            studentUser.SuspensionReason = null;
            await _violationRepo.UpdateUserAsync(studentUser);
            _cache?.Remove($"user_status_{studentUser.Id}");

            if (_inAppNotificationService != null)
            {
                await _inAppNotificationService.NotifyUserAsync(
                    studentId,
                    "Tài khoản nội trú đã được mở khóa",
                    note ?? "Ban Quản lý đã mở khóa quyền nội trú & đặt phòng của bạn.",
                    "Violation",
                    studentId.ToString(),
                    skipEmail: true);
            }

            if (!string.IsNullOrWhiteSpace(studentUser.Email))
            {
                _ = _emailSender.SendEmailAsync(
                    studentUser.Email,
                    "[KTX FUD] Thông báo Mở khóa quyền nội trú & Giữ phòng",
                    $@"<h3>Kính gửi sinh viên {Enc(studentUser.FullName)},</h3>
                       <p>Ban Quản lý Ký túc xá FUD xin thông báo: Quyền đăng ký nội trú, giữ chỗ và book phòng của bạn đã được <strong>MỞ KHÓA</strong> thành công.</p>
                       <p><strong>Ghi chú từ BQL:</strong> {Enc(note ?? "Đã hoàn thành thời hạn đình chỉ hoặc có quyết định xóa kỷ luật.")}</p>
                       <br/><p>Trân trọng,<br/>Ban Quản lý Ký túc xá FUD</p>"
                );
            }
        }

        public async Task<List<BlockForViolationDto>> GetBlocksByGuardDormAsync(int guardUserId)
        {
            return await _violationRepo.GetBlocksByGuardDormAsync(guardUserId);
        }

        private static ViolationItemDto MapToDto(Violation v)
        {
            return new ViolationItemDto
            {
                Id = v.Id,
                Code = v.Code,
                StudentId = v.StudentId,
                StudentCode = v.Student?.User?.Code ?? string.Empty,
                StudentName = v.Student?.User?.FullName ?? string.Empty,
                RoomId = v.RoomId,
                RoomNumber = v.Room?.RoomNumber ?? string.Empty,
                BlockName = v.Room?.Block?.Name ?? string.Empty,
                ViolationTypeId = v.ViolationTypeId,
                ViolationTypeName = v.ViolationType?.Name ?? string.Empty,
                OccurrenceTime = v.OccurrenceTime,
                Description = v.Description,
                InitialLevel = v.InitialLevel,
                FinalLevel = v.FinalLevel,
                ManagerNote = v.ManagerNote,
                RequestDeadline = v.RequestDeadline,
                Status = v.Status,
                RecordedByName = v.RecordedBy?.User?.FullName ?? string.Empty,
                EvaluatedByName = v.EvaluatedBy?.User?.FullName ?? string.Empty,
                FinalizedTime = v.FinalizedTime,
                TermName = v.Residency?.Term?.Name ?? "Chưa rõ kỳ",
                Evidences = v.ViolationEvidences.Select(e => new ViolationEvidenceDto
                {
                    Id = e.Id,
                    FileUrl = e.FileUrl,
                    Source = e.Source
                }).ToList(),
                StudentAccountStatus = v.Student?.User?.AccountStatus ?? "Active",
                SuspensionReason = v.Student?.User?.SuspensionReason,
                LinkedRequestId = v.ComplaintRequests?.Select(c => c.RequestId).FirstOrDefault()
            };
        }
    }
}
