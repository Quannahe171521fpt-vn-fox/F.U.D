using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using FluentAssertions;
using FUD.Models;
using FUD.Repositories.Requests;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace FUD.Tests.Requests;

public class RequestRepositoryTests
{
    private static FudContext CreateContext(string dbName)
    {
        var options = new DbContextOptionsBuilder<FudContext>()
            .UseInMemoryDatabase(databaseName: dbName)
            .Options;
        return new FudContext(options);
    }

    private static async Task SeedSampleRequestsAsync(string dbName)
    {
        await using var ctx = CreateContext(dbName);

        var termCurrent = new Term
        {
            Id = 1,
            Name = "Fall 2026",
            AcademicYear = "2026-2027",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31)
        };
        var termOld = new Term
        {
            Id = 2,
            Name = "Summer 2026",
            AcademicYear = "2025-2026",
            StartDate = new DateOnly(2026, 5, 1),
            EndDate = new DateOnly(2026, 8, 31)
        };

        var utilityElec = new UtilityPrice { Id = 1, TermId = 1, MeterType = "Electricity", UnitPrice = 3000m };
        var utilityWater = new UtilityPrice { Id = 2, TermId = 1, MeterType = "Water", UnitPrice = 15000m };

        var dorm = new Dorm { Id = 1, Name = "Dom A", Code = "DA", CampusId = 1, Status = "Active" };
        var block = new Block { Id = 1, DormId = 1, Name = "Block 101", Code = "B101", GenderType = "Female", Status = "Active" };
        var roomType = new RoomType { Id = 1, Name = "Phòng 4 giường", BedCapacity = 4 };
        var room1 = new Room { Id = 10, BlockId = 1, RoomTypeId = 1, RoomNumber = "101R", FloorLevel = 1, Status = "Active" };
        var room2 = new Room { Id = 20, BlockId = 1, RoomTypeId = 1, RoomNumber = "202L", FloorLevel = 2, Status = "Active" };

        var bed1 = new Bed { Id = 101, RoomId = 10, BedCode = "101R-1", Status = "Occupied" };
        var bed2 = new Bed { Id = 102, RoomId = 10, BedCode = "101R-2", Status = "Occupied" };
        var bed3 = new Bed { Id = 201, RoomId = 20, BedCode = "202L-1", Status = "Pending Transfer" };

        var studentUser = new User { Id = 10, Code = "SE180001", FullName = "Nguyễn A", Gender = "Female", Email = "a@fpt.edu.vn", PasswordHash = "x", AccountStatus = "Active" };
        var student2User = new User { Id = 11, Code = "SE180002", FullName = "Trần B", Gender = "Female", Email = "b@fpt.edu.vn", PasswordHash = "x", AccountStatus = "Active" };
        var guardUser = new User { Id = 20, Code = "GRD01", FullName = "Lê Bảo Vệ", Gender = "Male", Email = "g@fpt.edu.vn", PasswordHash = "x", AccountStatus = "Active" };
        var managerUser = new User { Id = 30, Code = "MGR01", FullName = "Phạm Quản Lý", Gender = "Male", Email = "m@fpt.edu.vn", PasswordHash = "x", AccountStatus = "Active" };

        var student1 = new Student { UserId = 10 };
        var student2 = new Student { UserId = 11 };
        var guard = new Guard { UserId = 20, DormId = 1 };
        var manager = new Manager { UserId = 30 };

        // Current-term residencies (2 active in room 10) + 1 historical term residency in room 10
        var resCurrent1 = new Residency { Id = 100, StudentId = 10, BedId = 101, TermId = 1, Status = "Active", CheckInDate = new DateOnly(2026, 9, 1) };
        var resCurrent2 = new Residency { Id = 101, StudentId = 11, BedId = 102, TermId = 1, Status = "Active", CheckInDate = new DateOnly(2026, 9, 1) };
        var resOldTerm = new Residency { Id = 99, StudentId = 10, BedId = 101, TermId = 2, Status = "Ended", CheckInDate = new DateOnly(2026, 5, 1) };

        var catalog = new EquipmentCatalog { Id = 1, Name = "Điều hòa", Category = "Điện lạnh" };
        var equipment = new Equipment { Id = 1, CatalogId = 1, RoomId = 10, AssetCode = "AC-101R-1", Condition = "Good" };

        var vType = new ViolationType { Id = 1, Name = "Nấu ăn trong phòng" };
        var violation = new Violation
        {
            Id = 50,
            Code = "VIO-050",
            StudentId = 10,
            RoomId = 10,
            ViolationTypeId = 1,
            RecordedById = 20,
            OccurrenceTime = DateTime.UtcNow.AddDays(-2),
            Description = "Nấu ăn",
            Status = "Recorded",
            InitialLevel = "Cảnh cáo"
        };

        // 1. Complaint request
        var reqComplaint = new Request
        {
            Id = 1,
            StudentId = 10,
            TermId = 1,
            RequestType = "Complaint",
            Status = "Pending",
            Reason = "Khiếu nại biên bản",
            CreatedTime = DateTime.UtcNow.AddHours(-3)
        };
        var complaint = new ComplaintRequest
        {
            RequestId = 1,
            TargetType = "Violation",
            ViolationId = 50,
            Content = "Em không nấu ăn"
        };
        var compEvidence = new ComplaintEvidence { Id = 1, ComplaintRequestId = 1, FileUrl = "https://cdn/ev1.jpg" };

        // 2. BedTransfer request (with Handover + MeterReading + Invoice)
        var reqBedTransfer = new Request
        {
            Id = 2,
            StudentId = 10,
            TermId = 1,
            RequestType = "BedTransfer",
            Status = "Approved",
            Reason = "Đổi sang phòng bạn",
            ProcessedById = 30,
            CreatedTime = DateTime.UtcNow.AddHours(-2)
        };
        var bedTransfer = new BedTransferRequest
        {
            RequestId = 2,
            FromResidencyId = 100,
            FromBedId = 101,
            ToBedId = 201,
            TransferReason = "Đổi sang phòng bạn",
            AssignedGuardId = 20,
            TransferDate = new DateOnly(2026, 11, 5),
            PriceDifference = 500000m
        };
        var btMeter = new MeterReading
        {
            Id = 1,
            RoomId = 10,
            TransferRequestId = 2,
            MeterType = "Electricity",
            PreviousValue = 100,
            CurrentValue = 120,
            Consumption = 20,
            Source = "Handover",
            Status = "Confirmed",
            RecordedById = 20,
            RecordedTime = DateTime.UtcNow
        };
        var btHandover = new Handover
        {
            Id = 10,
            HandoverType = "BedTransfer",
            RequestId = 2,
            ResidencyId = 100,
            RoomId = 10,
            GuardId = 20,
            Status = "Completed",
            TotalCompensation = 100000m,
            StudentAcceptedFlag = true,
            CreatedTime = DateTime.UtcNow
        };
        var btHandoverItem = new HandoverItem
        {
            Id = 10,
            HandoverId = 10,
            EquipmentId = 1,
            ItemCondition = "Damaged",
            Note = "Xước vỏ",
            CompensationAmount = 100000m
        };
        var btInvoice = new Invoice
        {
            Id = 10,
            StudentId = 10,
            TermId = 1,
            InvoiceNumber = "INV-TRF-001",
            InvoiceType = "BedTransfer",
            TransferRequestId = 2,
            Amount = 500000m,
            IssuedTime = DateTime.UtcNow,
            DueDate = new DateOnly(2026, 11, 15),
            Status = "Unpaid"
        };

        // 3. Checkout request (with Handover + Invoice + InvoiceItem)
        var reqCheckout = new Request
        {
            Id = 3,
            StudentId = 11,
            TermId = 1,
            RequestType = "Checkout",
            Status = "Completed",
            Reason = "Ra ở ngoài",
            ProcessedById = 30,
            CreatedTime = DateTime.UtcNow.AddHours(-1)
        };
        var checkout = new CheckoutRequest
        {
            RequestId = 3,
            ResidencyId = 101,
            ExpectedCheckOutDate = new DateOnly(2026, 12, 10),
            AssignedGuardId = 20
        };
        var coHandover = new Handover
        {
            Id = 11,
            HandoverType = "Checkout",
            RequestId = 3,
            ResidencyId = 101,
            RoomId = 10,
            GuardId = 20,
            Status = "Completed",
            TotalCompensation = 0m,
            StudentAcceptedFlag = true,
            CreatedTime = DateTime.UtcNow
        };
        var coInvoice = new Invoice
        {
            Id = 11,
            StudentId = 11,
            TermId = 1,
            InvoiceNumber = "INV-CO-001",
            InvoiceType = "Utility",
            HandoverId = 11,
            Amount = 60000m,
            IssuedTime = DateTime.UtcNow,
            DueDate = new DateOnly(2026, 12, 17),
            Status = "Unpaid"
        };
        var coInvoiceItem = new InvoiceItem
        {
            Id = 1,
            InvoiceId = 11,
            Description = "[Điện] Vượt định mức",
            Quantity = 20,
            UnitPrice = 3000m,
            Amount = 60000m
        };

        ctx.AddRange(
            termCurrent, termOld, utilityElec, utilityWater,
            dorm, block, roomType, room1, room2, bed1, bed2, bed3,
            studentUser, student2User, guardUser, managerUser,
            student1, student2, guard, manager,
            resCurrent1, resCurrent2, resOldTerm,
            catalog, equipment, vType, violation,
            reqComplaint, complaint, compEvidence,
            reqBedTransfer, bedTransfer, btMeter, btHandover, btHandoverItem, btInvoice,
            reqCheckout, checkout, coHandover, coInvoice, coInvoiceItem);

        await ctx.SaveChangesAsync();
    }

    [Fact]
    public async Task GetAllRequestsAsync_HydratesEachRequestTypeWithoutTrackingOrHistoricalResidencies()
    {
        var dbName = Guid.NewGuid().ToString();
        await SeedSampleRequestsAsync(dbName);

        await using var ctx = CreateContext(dbName);
        var repo = new RequestRepository(ctx);

        var list = await repo.GetAllRequestsAsync();

        list.Should().HaveCount(3);
        ctx.ChangeTracker.Entries().Should().BeEmpty();

        var complaintReq = list.Single(r => r.Id == 1);
        complaintReq.Student.User.FullName.Should().Be("Nguyễn A");
        complaintReq.Student.Residencies.Should().HaveCount(1);
        complaintReq.Student.Residencies.First().Bed.Room.RoomNumber.Should().Be("101R");
        complaintReq.ComplaintRequest.Should().NotBeNull();
        complaintReq.ComplaintRequest!.Violation!.Code.Should().Be("VIO-050");
        complaintReq.ComplaintRequest.Violation.ViolationType.Name.Should().Be("Nấu ăn trong phòng");
        complaintReq.ComplaintRequest.ComplaintEvidences.Should().HaveCount(1);
        complaintReq.BedTransferRequest.Should().BeNull();
        complaintReq.CheckoutRequest.Should().BeNull();

        var btReq = list.Single(r => r.Id == 2);
        btReq.Term.UtilityPrices.Should().HaveCount(2);
        btReq.BedTransferRequest.Should().NotBeNull();
        btReq.BedTransferRequest!.FromBed.Room.Block.Dorm.Name.Should().Be("Dom A");
        btReq.BedTransferRequest.ToBed.Room.RoomType.Name.Should().Be("Phòng 4 giường");
        btReq.BedTransferRequest.MeterReadings.Should().HaveCount(1);
        btReq.BedTransferRequest.Invoices.Should().HaveCount(1);
        btReq.Handover.Should().NotBeNull();
        btReq.Handover!.HandoverItems.Should().HaveCount(1);
        btReq.Handover.HandoverItems.First().Equipment.Catalog.Name.Should().Be("Điều hòa");
        // Only current-term residencies (2) in Room 10, excluding old Term 2 residency
        btReq.BedTransferRequest.FromBed.Room.Beds
            .SelectMany(b => b.Residencies)
            .Should().HaveCount(2)
            .And.OnlyContain(res => res.TermId == 1);

        var coReq = list.Single(r => r.Id == 3);
        coReq.Term.UtilityPrices.Should().HaveCount(2);
        coReq.CheckoutRequest.Should().NotBeNull();
        coReq.CheckoutRequest!.Residency.Bed.Room.Block.Dorm.Name.Should().Be("Dom A");
        coReq.Handover.Should().NotBeNull();
        coReq.Handover!.Invoices.Should().HaveCount(1);
        coReq.CheckoutRequest.Residency.Bed.Room.Beds
            .SelectMany(b => b.Residencies)
            .Should().HaveCount(2)
            .And.OnlyContain(res => res.TermId == 1);
    }

    [Fact]
    public async Task GetStudentRequestsAsync_ReturnsOnlyStudentRequestsUntracked()
    {
        var dbName = Guid.NewGuid().ToString();
        await SeedSampleRequestsAsync(dbName);

        await using var ctx = CreateContext(dbName);
        var repo = new RequestRepository(ctx);

        var list = await repo.GetStudentRequestsAsync(11);

        list.Should().HaveCount(1);
        list[0].Id.Should().Be(3);
        list[0].CheckoutRequest.Should().NotBeNull();
        list[0].Handover.Should().NotBeNull();
        ctx.ChangeTracker.Entries().Should().BeEmpty();
    }

    [Fact]
    public async Task GetRequestByIdAsync_LoadsOnlyMatchingTypeGraphAndKeepsTracking()
    {
        var dbName = Guid.NewGuid().ToString();
        await SeedSampleRequestsAsync(dbName);

        // Complaint
        await using (var ctx = CreateContext(dbName))
        {
            var repo = new RequestRepository(ctx);
            var req = await repo.GetRequestByIdAsync(1);

            req.Should().NotBeNull();
            req!.ComplaintRequest.Should().NotBeNull();
            req.ComplaintRequest!.Violation!.ViolationType.Name.Should().Be("Nấu ăn trong phòng");
            req.ComplaintRequest.ComplaintEvidences.Should().HaveCount(1);
            ctx.Entry(req).State.Should().Be(EntityState.Unchanged);
        }

        // BedTransfer
        await using (var ctx = CreateContext(dbName))
        {
            var repo = new RequestRepository(ctx);
            var req = await repo.GetRequestByIdAsync(2);

            req.Should().NotBeNull();
            req!.Term.UtilityPrices.Should().HaveCount(2);
            req.BedTransferRequest.Should().NotBeNull();
            req.BedTransferRequest!.FromBed.Room.Beds
                .SelectMany(b => b.Residencies)
                .Should().HaveCount(2)
                .And.OnlyContain(res => res.TermId == 1);
            req.Handover.Should().NotBeNull();
            req.Handover!.HandoverItems.First().Equipment.Catalog.Name.Should().Be("Điều hòa");
            ctx.Entry(req).State.Should().Be(EntityState.Unchanged);
        }

        // Checkout (must include Handover.Invoices.InvoiceItems for GetCheckoutSettlementAsync)
        await using (var ctx = CreateContext(dbName))
        {
            var repo = new RequestRepository(ctx);
            var req = await repo.GetRequestByIdAsync(3);

            req.Should().NotBeNull();
            req!.CheckoutRequest.Should().NotBeNull();
            req.Handover.Should().NotBeNull();
            req.Handover!.Invoices.Should().HaveCount(1);
            req.Handover.Invoices.First().InvoiceItems.Should().HaveCount(1);
            req.CheckoutRequest.Residency.Bed.Room.Beds
                .SelectMany(b => b.Residencies)
                .Should().HaveCount(2)
                .And.OnlyContain(res => res.TermId == 1);
            ctx.Entry(req).State.Should().Be(EntityState.Unchanged);
        }
    }
}
