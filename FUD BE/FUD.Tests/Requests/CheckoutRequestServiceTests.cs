using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using FluentAssertions;
using FUD.DTOs.Requests;
using FUD.Infrastructure.Email;
using FUD.Infrastructure.Storage;
using FUD.Models;
using FUD.Repositories.Interfaces.Requests;
using FUD.Repositories.Interfaces.Violations;
using FUD.Services.Interfaces;
using FUD.Services.Requests;
using Moq;
using Xunit;

namespace FUD.Tests.Requests;

public class CheckoutRequestServiceTests
{
    private readonly Mock<IRequestRepository> _requestRepoMock = new();
    private readonly Mock<IViolationRepository> _violationRepoMock = new();
    private readonly Mock<IFileStorage> _fileStorageMock = new();
    private readonly Mock<IEmailSender> _emailSenderMock = new();
    private readonly Mock<IInAppNotificationService> _notificationMock = new();

    private RequestService CreateSut() => new(
        _requestRepoMock.Object,
        _violationRepoMock.Object,
        _fileStorageMock.Object,
        _emailSenderMock.Object,
        _notificationMock.Object);

    private static readonly string FastTestPasswordHash = BCrypt.Net.BCrypt.HashPassword("Student@123", 4);

    private static DateOnly TodayVn => DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));

    private static (User studentUser, Residency residency, Term term, Bed bed, Room room, Block block, Dorm dorm) BuildActiveStay(
        int studentId = 10,
        int daysUntilTermEnd = 60,
        int dormId = 1)
    {
        var dorm = new Dorm { Id = dormId, Code = $"D{dormId}", Name = $"Dorm {dormId}", Status = "Active" };
        var block = new Block { Id = 10, DormId = dormId, Code = "A1", Name = "Block A1", GenderType = "Male", Status = "Active", Dorm = dorm };
        var roomType = new RoomType { Id = 1, Name = "4 Beds", BedCapacity = 4 };
        var room = new Room { Id = 100, BlockId = 10, RoomTypeId = 1, RoomNumber = "A101", Status = "Active", Block = block, RoomType = roomType };
        var bed = new Bed { Id = 1000, RoomId = 100, BedCode = "A101-1", Status = "Occupied", Room = room };
        var term = new Term
        {
            Id = 2,
            Name = "Fall 2026",
            AcademicYear = "2026-2027",
            StartDate = TodayVn.AddDays(-30),
            EndDate = TodayVn.AddDays(daysUntilTermEnd),
            UtilityPrices = new List<UtilityPrice>
            {
                new() { MeterType = "Electricity", UnitPrice = 3000m },
                new() { MeterType = "Water", UnitPrice = 15000m }
            }
        };
        var residency = new Residency
        {
            Id = 500,
            StudentId = studentId,
            BedId = bed.Id,
            TermId = term.Id,
            Status = "Active",
            CheckInDate = TodayVn.AddDays(-20),
            Bed = bed,
            Term = term
        };
        bed.Residencies = new List<Residency> { residency };
        room.Beds = new List<Bed> { bed };

        var studentUser = new User
        {
            Id = studentId,
            Code = "SE170001",
            FullName = "Nguyen Van A",
            Email = "a@fpt.edu.vn",
            Gender = "Male",
            PasswordHash = FastTestPasswordHash,
            AccountStatus = "Active"
        };

        return (studentUser, residency, term, bed, room, block, dorm);
    }

    // ==================== GetCheckoutContextAsync ====================

    [Fact]
    public async Task GetCheckoutContextAsync_WhenActiveStayWithOverdueInvoices_ReturnsEligibleTrueWithOverdueFlag()
    {
        var sut = CreateSut();
        var (studentUser, residency, _, _, _, _, _) = BuildActiveStay(daysUntilTermEnd: 60);

        _requestRepoMock.Setup(r => r.GetUserByIdAsync(10)).ReturnsAsync(studentUser);
        _requestRepoMock.Setup(r => r.GetStudentActiveResidencyAsync(10)).ReturnsAsync(residency);
        _requestRepoMock.Setup(r => r.HasOverdueInvoicesAsync(10)).ReturnsAsync(true);
        _requestRepoMock.Setup(r => r.HasPendingCheckoutAsync(10, residency.TermId)).ReturnsAsync(false);

        var ctx = await sut.GetCheckoutContextAsync(10);

        ctx.Eligible.Should().BeTrue();
        ctx.HasOverdueInvoices.Should().BeTrue();
        ctx.CurrentResidency.Should().NotBeNull();
        ctx.CurrentResidency!.RoomNumber.Should().Be("A101");
    }

    [Fact]
    public async Task GetCheckoutContextAsync_WhenLessThan21DaysLeftInTerm_ReturnsEligibleFalse()
    {
        var sut = CreateSut();
        var (studentUser, residency, _, _, _, _, _) = BuildActiveStay(daysUntilTermEnd: 18);

        _requestRepoMock.Setup(r => r.GetUserByIdAsync(10)).ReturnsAsync(studentUser);
        _requestRepoMock.Setup(r => r.GetStudentActiveResidencyAsync(10)).ReturnsAsync(residency);
        _requestRepoMock.Setup(r => r.HasOverdueInvoicesAsync(10)).ReturnsAsync(false);
        _requestRepoMock.Setup(r => r.HasPendingCheckoutAsync(10, residency.TermId)).ReturnsAsync(false);

        var ctx = await sut.GetCheckoutContextAsync(10);

        ctx.Eligible.Should().BeFalse();
        ctx.IneligibleReason.Should().Contain("2 tuần");
    }

    // ==================== CreateRequestAsync (Checkout) ====================

    [Fact]
    public async Task CreateRequestAsync_ValidCheckoutRequest_CreatesRequestCheckoutAndLog()
    {
        var sut = CreateSut();
        var (studentUser, residency, _, _, _, _, _) = BuildActiveStay(daysUntilTermEnd: 60);

        _requestRepoMock.Setup(r => r.GetUserByIdAsync(10)).ReturnsAsync(studentUser);
        _requestRepoMock.Setup(r => r.GetStudentActiveResidencyAsync(10)).ReturnsAsync(residency);
        _requestRepoMock.Setup(r => r.HasPendingCheckoutAsync(10, residency.TermId)).ReturnsAsync(false);
        _requestRepoMock.Setup(r => r.CreateCheckoutRequestAsync(It.IsAny<Request>(), It.IsAny<CheckoutRequest>(), It.IsAny<RequestLog>()))
            .ReturnsAsync((Request req, CheckoutRequest co, RequestLog log) =>
            {
                req.Id = 91;
                co.RequestId = 91;
                return req;
            });

        var expectedDate = TodayVn.AddDays(10);
        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(91)).ReturnsAsync(new Request
        {
            Id = 91,
            StudentId = 10,
            TermId = residency.TermId,
            RequestType = "Checkout",
            Status = "Pending",
            Reason = "Chuyển ra ở trọ ngoài",
            CreatedTime = DateTime.UtcNow,
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 91,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = expectedDate,
                Residency = residency
            }
        });

        var dto = new CreateRequestDto
        {
            RequestType = "Checkout",
            ExpectedCheckOutDate = expectedDate,
            Reason = "Chuyển ra ở trọ ngoài"
        };

        var result = await sut.CreateRequestAsync(10, dto);

        result.Id.Should().Be(91);
        result.RequestType.Should().Be("Checkout");
        result.Status.Should().Be("Pending");
        result.Checkout.Should().NotBeNull();
        result.Checkout!.ExpectedCheckOutDate.Should().Be(expectedDate);

        _requestRepoMock.Verify(r => r.CreateCheckoutRequestAsync(
            It.Is<Request>(q => q.RequestType == "Checkout" && q.Status == "Pending"),
            It.Is<CheckoutRequest>(c => c.ResidencyId == residency.Id && c.ExpectedCheckOutDate == expectedDate),
            It.Is<RequestLog>(l => l.ToStatus == "Pending")), Times.Once);
    }

    [Fact]
    public async Task CreateRequestAsync_CheckoutDateBefore7Days_ThrowsInvalidOperationException()
    {
        var sut = CreateSut();
        var (studentUser, residency, _, _, _, _, _) = BuildActiveStay(daysUntilTermEnd: 60);

        _requestRepoMock.Setup(r => r.GetUserByIdAsync(10)).ReturnsAsync(studentUser);
        _requestRepoMock.Setup(r => r.GetStudentActiveResidencyAsync(10)).ReturnsAsync(residency);
        _requestRepoMock.Setup(r => r.HasPendingCheckoutAsync(10, residency.TermId)).ReturnsAsync(false);

        var dto = new CreateRequestDto
        {
            RequestType = "Checkout",
            ExpectedCheckOutDate = TodayVn.AddDays(5),
            Reason = "Trả phòng gấp"
        };

        var act = () => sut.CreateRequestAsync(10, dto);

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*sau ít nhất 1 tuần*");
    }

    [Fact]
    public async Task CreateRequestAsync_CheckoutDateWithinLast2WeeksOfTerm_ThrowsInvalidOperationException()
    {
        var sut = CreateSut();
        var (studentUser, residency, term, _, _, _, _) = BuildActiveStay(daysUntilTermEnd: 60);

        _requestRepoMock.Setup(r => r.GetUserByIdAsync(10)).ReturnsAsync(studentUser);
        _requestRepoMock.Setup(r => r.GetStudentActiveResidencyAsync(10)).ReturnsAsync(residency);
        _requestRepoMock.Setup(r => r.HasPendingCheckoutAsync(10, residency.TermId)).ReturnsAsync(false);

        var dto = new CreateRequestDto
        {
            RequestType = "Checkout",
            ExpectedCheckOutDate = term.EndDate.AddDays(-10),
            Reason = "Trả phòng sát cuối kỳ"
        };

        var act = () => sut.CreateRequestAsync(10, dto);

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*trước ngày kết thúc học kỳ ít nhất 2 tuần*");
    }

    // ==================== ProcessRequestAsync (Step 1 Approve / Reject) ====================

    [Fact]
    public async Task ProcessRequestAsync_CheckoutApproveStep1_WhenGuardInOtherDorm_ThrowsInvalidOperationException()
    {
        var sut = CreateSut();
        var (studentUser, residency, term, _, _, _, _) = BuildActiveStay(dormId: 1);
        var req = new Request
        {
            Id = 92,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Pending",
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 92,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = TodayVn.AddDays(10),
                Residency = residency
            }
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(92)).ReturnsAsync(req);
        _requestRepoMock.Setup(r => r.GetGuardByUserIdAsync(202)).ReturnsAsync(new Guard { UserId = 202, DormId = 2 });

        var act = () => sut.ProcessRequestAsync(92, managerId: 5, new ProcessRequestDto
        {
            Decision = "Approved",
            AssignedGuardId = 202
        });

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*tòa KTX phòng hiện tại*");
    }

    [Fact]
    public async Task ProcessRequestAsync_CheckoutApproveStep1_AssignsSameDormGuardAndNotifies()
    {
        var sut = CreateSut();
        var (studentUser, residency, term, _, _, _, _) = BuildActiveStay(dormId: 1);
        var guardUser = new User { Id = 201, Code = "GD01", FullName = "Tran Bao Ve", Phone = "0900000001" };
        var guard = new Guard { UserId = 201, DormId = 1, User = guardUser };
        var req = new Request
        {
            Id = 93,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Pending",
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 93,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = TodayVn.AddDays(10),
                Residency = residency
            }
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(93)).ReturnsAsync(req);
        _requestRepoMock.Setup(r => r.GetGuardsAsync(1)).ReturnsAsync(new List<Guard> { guard });

        var result = await sut.ProcessRequestAsync(93, managerId: 5, new ProcessRequestDto { Decision = "Approved" });

        result.Status.Should().Be("Approved");
        result.Checkout!.AssignedGuardId.Should().Be(201);
        _requestRepoMock.Verify(r => r.ApproveCheckoutStep1Async(
            req,
            req.CheckoutRequest!,
            It.Is<RequestLog>(l => l.ToStatus == "Approved"),
            It.Is<List<Notification>>(n => n.Count == 2 && n.Any(x => x.UserId == 201) && n.Any(x => x.UserId == 10))), Times.Once);
    }

    [Fact]
    public async Task ProcessRequestAsync_CheckoutRejectWithoutNote_ThrowsInvalidOperationException()
    {
        var sut = CreateSut();
        var (studentUser, residency, term, _, _, _, _) = BuildActiveStay();
        var req = new Request
        {
            Id = 94,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Pending",
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 94,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = TodayVn.AddDays(10),
                Residency = residency
            }
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(94)).ReturnsAsync(req);

        var act = () => sut.ProcessRequestAsync(94, managerId: 5, new ProcessRequestDto { Decision = "Rejected", Note = "  " });

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*lý do từ chối*");
    }

    // ==================== SubmitCheckoutInspectionAsync ====================

    [Fact]
    public async Task SubmitCheckoutInspectionAsync_WhenBelongingsNotCleared_ThrowsInvalidOperationException()
    {
        var sut = CreateSut();
        var (studentUser, residency, term, _, _, _, _) = BuildActiveStay();
        var req = new Request
        {
            Id = 95,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Approved",
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 95,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = TodayVn.AddDays(10),
                AssignedGuardId = 201,
                Residency = residency
            }
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(95)).ReturnsAsync(req);

        var act = () => sut.SubmitCheckoutInspectionAsync(95, guardUserId: 201, new SubmitCheckoutInspectionDto
        {
            BelongingsCleared = false,
            CurrentElectricityReading = 120,
            CurrentWaterReading = 30
        });

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*dọn sạch*đồ đạc cá nhân*");
    }

    [Fact]
    public async Task SubmitCheckoutInspectionAsync_WithoutGuardConfirmed_ThrowsInvalidOperationException()
    {
        var sut = CreateSut();
        var (studentUser, residency, term, _, _, _, _) = BuildActiveStay();
        var req = new Request
        {
            Id = 950,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Approved",
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 950,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = TodayVn.AddDays(10),
                AssignedGuardId = 201,
                Residency = residency
            }
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(950)).ReturnsAsync(req);

        var act = () => sut.SubmitCheckoutInspectionAsync(950, guardUserId: 201, new SubmitCheckoutInspectionDto
        {
            BelongingsCleared = true,
            GuardConfirmed = false,
            CurrentElectricityReading = 120,
            CurrentWaterReading = 30
        });

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*xác nhận của Bảo vệ*");
    }

    [Fact]
    public async Task SubmitCheckoutInspectionAsync_NormalStayWithoutStudentToken_ThrowsInvalidOperationException()
    {
        var sut = CreateSut();
        var (studentUser, residency, term, _, _, _, _) = BuildActiveStay();
        var req = new Request
        {
            Id = 951,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Approved",
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 951,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = TodayVn.AddDays(10),
                AssignedGuardId = 201,
                Residency = residency
            }
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(951)).ReturnsAsync(req);

        var act = () => sut.SubmitCheckoutInspectionAsync(951, guardUserId: 201, new SubmitCheckoutInspectionDto
        {
            BelongingsCleared = true,
            GuardConfirmed = true,
            StudentConfirmationToken = null,
            CurrentElectricityReading = 120,
            CurrentWaterReading = 30
        });

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*xác nhận bằng mật khẩu hợp lệ của sinh viên*");
    }

    [Fact]
    public async Task SubmitCheckoutInspectionAsync_ExpiredStayWithoutStudentToken_SucceedsWithGuardConfirmed()
    {
        var sut = CreateSut();
        var (studentUser, residency, term, bed, room, _, _) = BuildActiveStay();
        var req = new Request
        {
            Id = 952,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Approved",
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 952,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = TodayVn,
                IsExceptionalCase = true,
                ExceptionNote = "[EXPIRED_STAY] Quá hạn lưu trú",
                AssignedGuardId = 201,
                Residency = residency
            }
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(952)).ReturnsAsync(req);
        _requestRepoMock.Setup(r => r.GetLatestRoomMeterReadingsAsync(room.Id)).ReturnsAsync(new Dictionary<string, decimal>
        {
            ["Electricity"] = 100m,
            ["Water"] = 20m
        });
        _requestRepoMock.Setup(r => r.GetRoomAndBedEquipmentsAsync(room.Id, bed.Id)).ReturnsAsync(new List<Equipment>());
        _requestRepoMock.Setup(r => r.GetUtilityPricesByTermAsync(term.Id)).ReturnsAsync(new Dictionary<string, decimal>
        {
            ["Electricity"] = 3000m,
            ["Water"] = 15000m
        });
        _requestRepoMock.Setup(r => r.GetActiveRoomResidentCountAsync(room.Id, term.Id)).ReturnsAsync(1);

        Handover? capturedHandover = null;
        _requestRepoMock.Setup(r => r.SubmitCheckoutInspectionAsync(
                It.IsAny<Request>(),
                It.IsAny<Handover>(),
                It.IsAny<List<HandoverItem>>(),
                It.IsAny<List<MeterReading>>(),
                It.IsAny<List<(int, string, string?)>>(),
                It.IsAny<RequestLog>(),
                It.IsAny<List<Notification>>()))
            .Callback<Request, Handover, List<HandoverItem>, List<MeterReading>, List<(int, string, string?)>, RequestLog, List<Notification>>(
                (_, h, _, _, _, _, _) => capturedHandover = h)
            .Returns(Task.CompletedTask);

        var result = await sut.SubmitCheckoutInspectionAsync(952, guardUserId: 201, new SubmitCheckoutInspectionDto
        {
            BelongingsCleared = false,
            GuardConfirmed = true,
            StudentConfirmationToken = null,
            CurrentElectricityReading = 120m,
            CurrentWaterReading = 24m
        });

        result.HandoverCompleted.Should().BeTrue();
        capturedHandover.Should().NotBeNull();
        capturedHandover!.StudentAcceptedFlag.Should().BeFalse();
    }

    [Fact]
    public async Task SubmitCheckoutInspectionAsync_ValidInput_CreatesCheckoutHandoverAndMeterReadings()
    {
        var sut = CreateSut();
        var (studentUser, residency, term, bed, room, _, _) = BuildActiveStay();
        var req = new Request
        {
            Id = 96,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Approved",
            ProcessedById = 5,
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 96,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = TodayVn.AddDays(10),
                AssignedGuardId = 201,
                Residency = residency
            }
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(96)).ReturnsAsync(req);
        _requestRepoMock.Setup(r => r.GetLatestRoomMeterReadingsAsync(room.Id)).ReturnsAsync(new Dictionary<string, decimal>
        {
            ["Electricity"] = 100m,
            ["Water"] = 20m
        });
        _requestRepoMock.Setup(r => r.GetRoomAndBedEquipmentsAsync(room.Id, bed.Id)).ReturnsAsync(new List<Equipment>
        {
            new() { Id = 1, RoomId = room.Id, BedId = bed.Id, AssetCode = "DESK-01", Condition = "Good" }
        });
        _requestRepoMock.Setup(r => r.GetUtilityPricesByTermAsync(term.Id)).ReturnsAsync(new Dictionary<string, decimal>
        {
            ["Electricity"] = 3000m,
            ["Water"] = 15000m
        });
        _requestRepoMock.Setup(r => r.GetActiveRoomResidentCountAsync(room.Id, term.Id)).ReturnsAsync(2);

        Handover? capturedHandover = null;
        List<MeterReading>? capturedReadings = null;
        _requestRepoMock.Setup(r => r.SubmitCheckoutInspectionAsync(
                It.IsAny<Request>(),
                It.IsAny<Handover>(),
                It.IsAny<List<HandoverItem>>(),
                It.IsAny<List<MeterReading>>(),
                It.IsAny<List<(int, string, string?)>>(),
                It.IsAny<RequestLog>(),
                It.IsAny<List<Notification>>()))
            .Callback<Request, Handover, List<HandoverItem>, List<MeterReading>, List<(int, string, string?)>, RequestLog, List<Notification>>(
                (_, h, _, mrs, _, _, _) =>
                {
                    capturedHandover = h;
                    capturedReadings = mrs;
                })
            .Returns(Task.CompletedTask);

        var confirm = await sut.VerifyStudentInspectionConfirmationAsync(96, guardUserId: 201, "Student@123");
        var result = await sut.SubmitCheckoutInspectionAsync(96, guardUserId: 201, new SubmitCheckoutInspectionDto
        {
            BelongingsCleared = true,
            GuardConfirmed = true,
            StudentConfirmationToken = confirm.ConfirmationToken,
            CurrentElectricityReading = 120m,
            CurrentWaterReading = 24m,
            Items = new List<TransferInspectionItemInputDto>
            {
                new() { EquipmentId = 1, ItemCondition = "Damaged", Description = "Gãy ngăn kéo", CompensationAmount = 200000m }
            }
        });

        result.HandoverCompleted.Should().BeTrue();
        capturedHandover.Should().NotBeNull();
        capturedHandover!.HandoverType.Should().Be("Checkout");
        capturedHandover.ResidencyId.Should().BeNull();
        capturedHandover.BelongingsRemainingFlag.Should().BeFalse();
        capturedHandover.TotalCompensation.Should().Be(200000m);

        capturedReadings.Should().HaveCount(2);
        capturedReadings!.Should().OnlyContain(m => m.CheckoutRequestId == 96 && m.TransferRequestId == null);
    }

    // ==================== ProcessRequestAsync (Step 2 Completed) ====================

    [Fact]
    public async Task ProcessRequestAsync_CheckoutCompleteStep2_WithoutHandover_ThrowsInvalidOperationException()
    {
        var sut = CreateSut();
        var (studentUser, residency, term, _, _, _, _) = BuildActiveStay();
        var req = new Request
        {
            Id = 97,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Approved",
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 97,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = TodayVn.AddDays(10),
                AssignedGuardId = 201,
                Residency = residency
            },
            Handover = null
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(97)).ReturnsAsync(req);

        var act = () => sut.ProcessRequestAsync(97, managerId: 5, new ProcessRequestDto { Decision = "Completed" });

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*Chưa có biên bản kiểm tra trả phòng*");
    }

    [Fact]
    public async Task ProcessRequestAsync_CheckoutCompleteStep2_IssuesUtilityAndCompensationInvoicesAndCompletes()
    {
        var sut = CreateSut();
        var (studentUser, residency, term, bed, room, _, _) = BuildActiveStay();
        var handover = new Handover
        {
            Id = 700,
            HandoverType = "Checkout",
            RequestId = 98,
            RoomId = room.Id,
            GuardId = 201,
            Status = "Completed",
            TotalCompensation = 150000m,
            StudentAcceptedFlag = true,
            HandoverItems = new List<HandoverItem>
            {
                new()
                {
                    Id = 1,
                    EquipmentId = 1,
                    ItemCondition = "Damaged",
                    CompensationAmount = 150000m,
                    Equipment = new Equipment { Id = 1, AssetCode = "DESK-01", Catalog = new EquipmentCatalog { Name = "Bàn học" } }
                }
            }
        };

        var req = new Request
        {
            Id = 98,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Approved",
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            Handover = handover,
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 98,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = TodayVn.AddDays(10),
                AssignedGuardId = 201,
                Residency = residency,
                MeterReadings = new List<MeterReading>
                {
                    new() { Id = 1, MeterType = "Electricity", PreviousValue = 100m, CurrentValue = 110m, Consumption = 10m },
                    new() { Id = 2, MeterType = "Water", PreviousValue = 20m, CurrentValue = 22m, Consumption = 2m }
                }
            }
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(98)).ReturnsAsync(req);

        List<Invoice>? capturedInvoices = null;
        _requestRepoMock.Setup(r => r.CompleteCheckoutAsync(
                It.IsAny<Request>(),
                It.IsAny<CheckoutRequest>(),
                residency.Id,
                bed.Id,
                It.IsAny<DateOnly>(),
                It.IsAny<List<Invoice>>(),
                700,
                5,
                It.IsAny<string?>(),
                It.IsAny<RequestLog>(),
                It.IsAny<Notification>(),
                It.IsAny<List<Notification>?>()))
            .Callback<Request, CheckoutRequest, int, int, DateOnly, List<Invoice>, int?, int, string?, RequestLog, Notification, List<Notification>?>(
                (_, _, _, _, _, invs, _, _, _, _, _, _) => capturedInvoices = invs)
            .Returns(Task.CompletedTask);

        var result = await sut.ProcessRequestAsync(98, managerId: 5, new ProcessRequestDto { Decision = "Completed" });

        result.Status.Should().Be("Completed");
        capturedInvoices.Should().NotBeNull();
        capturedInvoices!.Should().HaveCount(2);
        capturedInvoices.Should().ContainSingle(i => i.InvoiceType == "Utility" && i.HandoverId == 700 && i.Amount == 60000m);
        capturedInvoices.Should().ContainSingle(i => i.InvoiceType == "Compensation" && i.HandoverId == 700 && i.Amount == 150000m);
    }

    // ==================== Cross-blocking & Early Residency Active Checks ====================

    [Fact]
    public async Task GetCheckoutContextAsync_WhenPendingBedTransferExists_ReturnsEligibleFalse()
    {
        var sut = CreateSut();
        var (studentUser, residency, _, _, _, _, _) = BuildActiveStay();

        _requestRepoMock.Setup(r => r.GetUserByIdAsync(10)).ReturnsAsync(studentUser);
        _requestRepoMock.Setup(r => r.GetStudentActiveResidencyAsync(10)).ReturnsAsync(residency);
        _requestRepoMock.Setup(r => r.HasOverdueInvoicesAsync(10)).ReturnsAsync(false);
        _requestRepoMock.Setup(r => r.HasPendingCheckoutAsync(10, residency.TermId)).ReturnsAsync(false);
        _requestRepoMock.Setup(r => r.HasPendingBedTransferAsync(10, residency.TermId)).ReturnsAsync(true);

        var ctx = await sut.GetCheckoutContextAsync(10);

        ctx.Eligible.Should().BeFalse();
        ctx.IneligibleReason.Should().Contain("chuyển giường");
    }

    [Fact]
    public async Task CreateRequestAsync_CheckoutWhenPendingBedTransferExists_ThrowsInvalidOperationException()
    {
        var sut = CreateSut();
        var (studentUser, residency, _, _, _, _, _) = BuildActiveStay();

        _requestRepoMock.Setup(r => r.GetUserByIdAsync(10)).ReturnsAsync(studentUser);
        _requestRepoMock.Setup(r => r.GetStudentActiveResidencyAsync(10)).ReturnsAsync(residency);
        _requestRepoMock.Setup(r => r.HasPendingCheckoutAsync(10, residency.TermId)).ReturnsAsync(false);
        _requestRepoMock.Setup(r => r.HasPendingBedTransferAsync(10, residency.TermId)).ReturnsAsync(true);

        var act = () => sut.CreateRequestAsync(10, new CreateRequestDto
        {
            RequestType = "Checkout",
            ExpectedCheckOutDate = TodayVn.AddDays(10),
            Reason = "Xin trả phòng"
        });

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*chuyển giường*");
    }

    [Fact]
    public async Task GetBedTransferContextAsync_WhenPendingCheckoutExists_ReturnsEligibleFalse()
    {
        var sut = CreateSut();
        var (studentUser, residency, _, _, _, _, _) = BuildActiveStay();

        _requestRepoMock.Setup(r => r.GetUserByIdAsync(10)).ReturnsAsync(studentUser);
        _requestRepoMock.Setup(r => r.GetStudentActiveResidencyAsync(10)).ReturnsAsync(residency);
        _requestRepoMock.Setup(r => r.GetPublishedRoomPricesAsync(residency.TermId))
            .ReturnsAsync(new Dictionary<(int, int), decimal> { [(1, 1)] = 3500000m });
        _requestRepoMock.Setup(r => r.HasOverdueInvoicesAsync(10)).ReturnsAsync(false);
        _requestRepoMock.Setup(r => r.HasPendingBedTransferAsync(10, residency.TermId)).ReturnsAsync(false);
        _requestRepoMock.Setup(r => r.HasPendingCheckoutAsync(10, residency.TermId)).ReturnsAsync(true);

        var ctx = await sut.GetBedTransferContextAsync(10);

        ctx.Eligible.Should().BeFalse();
        ctx.IneligibleReason.Should().Contain("trả phòng");
    }

    [Fact]
    public async Task CreateRequestAsync_BedTransferWhenPendingCheckoutExists_ThrowsInvalidOperationException()
    {
        var sut = CreateSut();
        var (studentUser, residency, _, _, _, _, _) = BuildActiveStay();

        _requestRepoMock.Setup(r => r.GetUserByIdAsync(10)).ReturnsAsync(studentUser);
        _requestRepoMock.Setup(r => r.GetStudentActiveResidencyAsync(10)).ReturnsAsync(residency);
        _requestRepoMock.Setup(r => r.HasOverdueInvoicesAsync(10)).ReturnsAsync(false);
        _requestRepoMock.Setup(r => r.HasPendingBedTransferAsync(10, residency.TermId)).ReturnsAsync(false);
        _requestRepoMock.Setup(r => r.HasPendingCheckoutAsync(10, residency.TermId)).ReturnsAsync(true);

        var act = () => sut.CreateRequestAsync(10, new CreateRequestDto
        {
            RequestType = "BedTransfer",
            ToBedId = 2000,
            Reason = "Xin đổi giường"
        });

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*trả phòng*");
    }

    [Fact]
    public async Task ProcessRequestAsync_CheckoutApproveStep1_WhenResidencyNotActive_ThrowsWithActualStatus()
    {
        var sut = CreateSut();
        var (studentUser, residency, term, _, _, _, _) = BuildActiveStay();
        residency.Status = "Ended";

        var req = new Request
        {
            Id = 99,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Pending",
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 99,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = TodayVn.AddDays(10),
                Residency = residency
            }
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(99)).ReturnsAsync(req);

        var act = () => sut.ProcessRequestAsync(99, managerId: 5, new ProcessRequestDto { Decision = "Approved" });

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*#500*Ended*");
    }

    [Fact]
    public async Task SubmitCheckoutInspectionAsync_WhenResidencyNotActive_ThrowsWithActualStatus()
    {
        var sut = CreateSut();
        var (studentUser, residency, term, _, _, _, _) = BuildActiveStay();
        residency.Status = "Ended";

        var req = new Request
        {
            Id = 100,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Approved",
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 100,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = TodayVn.AddDays(10),
                AssignedGuardId = 201,
                Residency = residency
            }
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(100)).ReturnsAsync(req);

        var act = () => sut.SubmitCheckoutInspectionAsync(100, guardUserId: 201, new SubmitCheckoutInspectionDto
        {
            BelongingsCleared = true,
            CurrentElectricityReading = 120m,
            CurrentWaterReading = 24m
        });

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*#500*Ended*");
    }

    // ==================== Checkout Pooled EW Settlement & Anti-Double-Click Tests ====================

    [Fact]
    public async Task GetCheckoutSettlementAsync_CanonicalMidMonthCheckout_CalculatesPooledExcessWithFixedMonthlyQuota()
    {
        // Arrange: Định mức hàng tháng cố định Điện = 50 kWh/tháng, Nước = 3 m³/tháng:
        // T9: 60 kWh / định mức 50 kWh
        // T10: 70 kWh / định mức 50 kWh
        // T11 (01/11–15/11, Check-out ngày 15/11): 30 kWh / định mức 50 kWh
        // Tổng dùng = 160 kWh, Tổng định mức = 150 kWh -> Vượt = 10 kWh * 3,000 đ = 30,000 đ
        var sut = CreateSut();
        var (studentUser, residency, term, _, room, _, _) = BuildActiveStay();
        term.StartDate = new DateOnly(2026, 9, 1);
        term.EndDate = new DateOnly(2026, 12, 31);
        residency.CheckInDate = new DateOnly(2026, 9, 1);

        var periodSep = new BillingPeriod { Id = 9, TermId = term.Id, TargetMonth = 9, TargetYear = 2026, Status = "Calculated" };
        var periodOct = new BillingPeriod { Id = 10, TermId = term.Id, TargetMonth = 10, TargetYear = 2026, Status = "Calculated" };

        var req = new Request
        {
            Id = 201,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Pending",
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            Handover = new Handover
            {
                Id = 801,
                HandoverType = "Checkout",
                RequestId = 201,
                RoomId = room.Id,
                Status = "Completed",
                CompletedTime = new DateTime(2026, 11, 15, 3, 0, 0, DateTimeKind.Utc)
            },
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 201,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = new DateOnly(2026, 11, 15),
                Residency = residency
            }
        };

        var readings = new List<MeterReading>
        {
            new() { Id = 1, BillingPeriodId = 9, BillingPeriod = periodSep, RoomId = room.Id, MeterType = "Electricity", PreviousValue = 100m, CurrentValue = 160m, Consumption = 60m, Status = "Recorded", RecordedTime = new DateTime(2026, 9, 30) },
            new() { Id = 2, BillingPeriodId = 10, BillingPeriod = periodOct, RoomId = room.Id, MeterType = "Electricity", PreviousValue = 160m, CurrentValue = 230m, Consumption = 70m, Status = "Recorded", RecordedTime = new DateTime(2026, 10, 31) },
            new() { Id = 3, BillingPeriodId = null, CheckoutRequestId = 201, CheckoutRequest = req.CheckoutRequest, RoomId = room.Id, MeterType = "Electricity", PreviousValue = 230m, CurrentValue = 260m, Consumption = 30m, Status = "Recorded", Source = "Handover", RecordedTime = new DateTime(2026, 11, 15) },
            new() { Id = 4, BillingPeriodId = 9, BillingPeriod = periodSep, RoomId = room.Id, MeterType = "Water", PreviousValue = 10m, CurrentValue = 14m, Consumption = 4m, Status = "Recorded", RecordedTime = new DateTime(2026, 9, 30) },
            new() { Id = 5, BillingPeriodId = 10, BillingPeriod = periodOct, RoomId = room.Id, MeterType = "Water", PreviousValue = 14m, CurrentValue = 16m, Consumption = 2m, Status = "Recorded", RecordedTime = new DateTime(2026, 10, 31) },
            new() { Id = 6, BillingPeriodId = null, CheckoutRequestId = 201, CheckoutRequest = req.CheckoutRequest, RoomId = room.Id, MeterType = "Water", PreviousValue = 16m, CurrentValue = 21m, Consumption = 5m, Status = "Recorded", Source = "Handover", RecordedTime = new DateTime(2026, 11, 15) }
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(201)).ReturnsAsync(req);
        _requestRepoMock.Setup(r => r.GetRoomTermReadingsForSettlementAsync(room.Id, term.Id, 201)).ReturnsAsync(readings);
        _requestRepoMock.Setup(r => r.GetRoomTermResidenciesAsync(room.Id, term.Id)).ReturnsAsync(new List<Residency> { residency });
        _requestRepoMock.Setup(r => r.GetStudentPriorTermUtilityBilledAmountAsync(10, term.Id, 801)).ReturnsAsync(0m);

        // Act
        var settlement = await sut.GetCheckoutSettlementAsync(201, callerUserId: 5, isManagerOrAdmin: true);

        // Assert: Điện 160 - (50*3 = 150) = 10 kWh * 3000 = 30,000 đ; Nước (4 + 2 + 5 = 11) - (3*3 = 9) = 2 m³ * 15000 = 30,000 đ
        settlement.Electricity.Rows.Should().OnlyContain(r => r.AppliedQuota == 50m);
        settlement.Electricity.TotalConsumption.Should().Be(160m);
        settlement.Electricity.TotalQuota.Should().Be(150m);
        settlement.Electricity.ExcessConsumption.Should().Be(10m);
        settlement.Electricity.TermSurchargeAmount.Should().Be(30000m);

        settlement.Water.Rows.Should().OnlyContain(r => r.AppliedQuota == 3m);
        settlement.Water.TotalConsumption.Should().Be(11m);
        settlement.Water.TotalQuota.Should().Be(9m);
        settlement.Water.ExcessConsumption.Should().Be(2m);
        settlement.Water.TermSurchargeAmount.Should().Be(30000m);

        settlement.PayableUtilityAmount.Should().Be(60000m);
    }

    [Fact]
    public async Task GetCheckoutSettlementAsync_UnderQuotaElectricity_ClampsNegativeExcessToZeroWithoutCrossOffsettingWater()
    {
        // Arrange: 2 tháng T9, T10 -> Tổng định mức Điện = 100 kWh, dùng chỉ 40 kWh -> âm (-60) đưa về 0, KHÔNG được bù sang tiền Nước!
        // Tổng định mức Nước = 6 m³, dùng 8 m³ -> vượt 2 m³ * 15,000 = 30,000 đ
        var sut = CreateSut();
        var (studentUser, residency, term, _, room, _, _) = BuildActiveStay();
        term.StartDate = new DateOnly(2026, 9, 1);
        term.EndDate = new DateOnly(2026, 12, 31);
        residency.CheckInDate = new DateOnly(2026, 9, 16);

        var periodSep = new BillingPeriod { Id = 9, TermId = term.Id, TargetMonth = 9, TargetYear = 2026, Status = "Calculated" };

        var req = new Request
        {
            Id = 202,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Pending",
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            Handover = new Handover
            {
                Id = 802,
                HandoverType = "Checkout",
                RequestId = 202,
                RoomId = room.Id,
                Status = "Completed",
                CompletedTime = new DateTime(2026, 10, 31, 3, 0, 0, DateTimeKind.Utc)
            },
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 202,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = new DateOnly(2026, 10, 31),
                Residency = residency
            }
        };

        var readings = new List<MeterReading>
        {
            new() { Id = 1, BillingPeriodId = 9, BillingPeriod = periodSep, RoomId = room.Id, MeterType = "Electricity", PreviousValue = 0m, CurrentValue = 15m, Consumption = 15m, Status = "Recorded", RecordedTime = new DateTime(2026, 9, 30) },
            new() { Id = 2, BillingPeriodId = null, CheckoutRequestId = 202, CheckoutRequest = req.CheckoutRequest, RoomId = room.Id, MeterType = "Electricity", PreviousValue = 15m, CurrentValue = 40m, Consumption = 25m, Status = "Recorded", Source = "Handover", RecordedTime = new DateTime(2026, 10, 31) },
            new() { Id = 3, BillingPeriodId = 9, BillingPeriod = periodSep, RoomId = room.Id, MeterType = "Water", PreviousValue = 0m, CurrentValue = 3.5m, Consumption = 3.5m, Status = "Recorded", RecordedTime = new DateTime(2026, 9, 30) },
            new() { Id = 4, BillingPeriodId = null, CheckoutRequestId = 202, CheckoutRequest = req.CheckoutRequest, RoomId = room.Id, MeterType = "Water", PreviousValue = 3.5m, CurrentValue = 8.0m, Consumption = 4.5m, Status = "Recorded", Source = "Handover", RecordedTime = new DateTime(2026, 10, 31) }
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(202)).ReturnsAsync(req);
        _requestRepoMock.Setup(r => r.GetRoomTermReadingsForSettlementAsync(room.Id, term.Id, 202)).ReturnsAsync(readings);
        _requestRepoMock.Setup(r => r.GetRoomTermResidenciesAsync(room.Id, term.Id)).ReturnsAsync(new List<Residency> { residency });
        _requestRepoMock.Setup(r => r.GetStudentPriorTermUtilityBilledAmountAsync(10, term.Id, 802)).ReturnsAsync(0m);

        // Act
        var settlement = await sut.GetCheckoutSettlementAsync(202, callerUserId: 10, isManagerOrAdmin: false);

        // Assert
        settlement.Electricity.TotalQuota.Should().Be(100m);
        settlement.Electricity.TotalConsumption.Should().Be(40m);
        settlement.Electricity.ExcessConsumption.Should().Be(0m);
        settlement.Electricity.TermSurchargeAmount.Should().Be(0m);

        settlement.Water.TotalQuota.Should().Be(6m);
        settlement.Water.TotalConsumption.Should().Be(8m);
        settlement.Water.ExcessConsumption.Should().Be(2.0m);
        settlement.Water.TermSurchargeAmount.Should().Be(30000m);

        settlement.PayableUtilityAmount.Should().Be(30000m);
    }

    [Fact]
    public async Task ProcessRequestAsync_CheckoutSettlement_DeductsPaidPriorInvoicesAndBlocksDoubleClickSubmission()
    {
        // Arrange: 3 tháng định mức Điện = 150 kWh, dùng 185 kWh -> Vượt 35 kWh * 3,000 = 105,000 đ, trừ đã Paid 40,000 đ -> còn 65,000 đ
        var sut = CreateSut();
        var (studentUser, residency, term, bed, room, _, _) = BuildActiveStay();
        term.StartDate = new DateOnly(2026, 9, 1);
        term.EndDate = new DateOnly(2026, 12, 31);
        residency.CheckInDate = new DateOnly(2026, 9, 1);

        var periodSep = new BillingPeriod { Id = 9, TermId = term.Id, TargetMonth = 9, TargetYear = 2026, Status = "Calculated" };
        var periodOct = new BillingPeriod { Id = 10, TermId = term.Id, TargetMonth = 10, TargetYear = 2026, Status = "Calculated" };

        var req = new Request
        {
            Id = 203,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Pending",
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            Handover = new Handover
            {
                Id = 803,
                HandoverType = "Checkout",
                RequestId = 203,
                RoomId = room.Id,
                Status = "Completed",
                CompletedTime = new DateTime(2026, 11, 15, 3, 0, 0, DateTimeKind.Utc)
            },
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 203,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = new DateOnly(2026, 11, 15),
                Residency = residency
            }
        };

        var readings = new List<MeterReading>
        {
            new() { Id = 1, BillingPeriodId = 9, BillingPeriod = periodSep, RoomId = room.Id, MeterType = "Electricity", PreviousValue = 100m, CurrentValue = 160m, Consumption = 60m, Status = "Recorded", RecordedTime = new DateTime(2026, 9, 30) },
            new() { Id = 2, BillingPeriodId = 10, BillingPeriod = periodOct, RoomId = room.Id, MeterType = "Electricity", PreviousValue = 160m, CurrentValue = 230m, Consumption = 70m, Status = "Recorded", RecordedTime = new DateTime(2026, 10, 31) },
            new() { Id = 3, BillingPeriodId = null, CheckoutRequestId = 203, CheckoutRequest = req.CheckoutRequest, RoomId = room.Id, MeterType = "Electricity", PreviousValue = 230m, CurrentValue = 285m, Consumption = 55m, Status = "Recorded", Source = "Handover", RecordedTime = new DateTime(2026, 11, 15) }
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(203)).ReturnsAsync(req);
        _requestRepoMock.Setup(r => r.GetRoomTermReadingsForSettlementAsync(room.Id, term.Id, 203)).ReturnsAsync(readings);
        _requestRepoMock.Setup(r => r.GetRoomTermResidenciesAsync(room.Id, term.Id)).ReturnsAsync(new List<Residency> { residency });
        _requestRepoMock.Setup(r => r.GetStudentPriorTermUtilityBilledAmountAsync(10, term.Id, 803)).ReturnsAsync(40000m);

        List<Invoice>? capturedInvoices = null;
        _requestRepoMock.Setup(r => r.CompleteCheckoutAsync(
                It.IsAny<Request>(),
                It.IsAny<CheckoutRequest>(),
                residency.Id,
                bed.Id,
                It.IsAny<DateOnly>(),
                It.IsAny<List<Invoice>>(),
                803,
                5,
                It.IsAny<string?>(),
                It.IsAny<RequestLog>(),
                It.IsAny<Notification>(),
                It.IsAny<List<Notification>?>()))
            .Callback<Request, CheckoutRequest, int, int, DateOnly, List<Invoice>, int?, int, string?, RequestLog, Notification, List<Notification>?>(
                (_, _, _, _, _, invs, _, _, _, _, _, _) => capturedInvoices = invs)
            .Returns(Task.CompletedTask);

        // Act 1: Bấm tạo thanh toán lần đầu
        var result = await sut.ProcessRequestAsync(203, managerId: 5, new ProcessRequestDto
        {
            Decision = "Completed",
            ActualCheckOutDate = new DateOnly(2026, 11, 15)
        });

        // Assert 1: Tạo đúng hóa đơn INV-CO-UTL = 65,000 đ (105,000 - 40,000) và tự chuyển trạng thái Completed
        result.Status.Should().Be("Completed");
        capturedInvoices.Should().ContainSingle();
        capturedInvoices![0].InvoiceType.Should().Be("Utility");
        capturedInvoices[0].Amount.Should().Be(65000m);
        capturedInvoices[0].InvoiceItems.Should().HaveCount(2);

        // Act & Assert 2: Bấm đúp lần 2 liên tiếp trên cùng đơn -> bị chặn ngay lập tức
        var secondClick = () => sut.ProcessRequestAsync(203, managerId: 5, new ProcessRequestDto
        {
            Decision = "Completed",
            ActualCheckOutDate = new DateOnly(2026, 11, 15)
        });
        await secondClick.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*Completed*không thể tạo thanh toán trùng lặp*");
    }

    [Fact]
    public async Task ProcessRequestAsync_CheckoutRejectWithoutReason_ThrowsInvalidOperationException()
    {
        var sut = CreateSut();
        var (studentUser, residency, term, _, _, _, _) = BuildActiveStay();
        var req = new Request
        {
            Id = 204,
            StudentId = 10,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Pending",
            Term = term,
            Student = new Student { UserId = 10, User = studentUser },
            CheckoutRequest = new CheckoutRequest
            {
                RequestId = 204,
                ResidencyId = residency.Id,
                ExpectedCheckOutDate = TodayVn.AddDays(10),
                Residency = residency
            }
        };

        _requestRepoMock.Setup(r => r.GetRequestByIdAsync(204)).ReturnsAsync(req);

        var act = () => sut.ProcessRequestAsync(204, managerId: 5, new ProcessRequestDto
        {
            Decision = "Rejected",
            Note = "   "
        });

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*lý do từ chối*");
    }
}
