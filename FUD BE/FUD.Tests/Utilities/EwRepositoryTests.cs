using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using FluentAssertions;
using FUD.Models;
using FUD.Repositories.Utilities;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace FUD.Tests.Utilities;

/// <summary>
/// Unit tests cho EwRepository (Truy vấn & tính phụ trội Điện – Nước) - Tầng Repository.
/// Sử dụng EF Core InMemory cô lập mỗi test case, kiểm tra công thức định mức, làm tròn 1.000 VNĐ, UtilityBill & Invoice.
/// </summary>
public class EwRepositoryTests
{
    private static FudContext CreateInMemoryContext()
    {
        var options = new DbContextOptionsBuilder<FudContext>()
            .UseInMemoryDatabase(databaseName: Guid.NewGuid().ToString())
            .Options;

        return new FudContext(options);
    }

    private static async Task<(Term Term, BillingPeriod PeriodOct, BillingPeriod PeriodNov, Room RoomL, Room RoomR)>
        SeedStandardDormAndTermAsync(FudContext ctx)
    {
        var dorm = new Dorm { Id = 1, CampusId = 1, Code = "A", Name = "Dom A", Status = "Active" };
        var block = new Block { Id = 10, DormId = 1, Code = "A1", Name = "Block A1", GenderType = "Male", Status = "Active", Dorm = dorm };
        var roomL = new Room { Id = 101, BlockId = 10, RoomTypeId = 1, RoomNumber = "01L", FloorLevel = 1, Status = "Active", Block = block };
        var roomR = new Room { Id = 102, BlockId = 10, RoomTypeId = 1, RoomNumber = "01R", FloorLevel = 1, Status = "Active", Block = block };
        var inactiveRoom = new Room { Id = 103, BlockId = 10, RoomTypeId = 1, RoomNumber = "02L", FloorLevel = 1, Status = "Inactive", Block = block };

        var term = new Term
        {
            Id = 1,
            Name = "Fall",
            AcademicYear = "2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31)
        };

        var periodOct = new BillingPeriod { Id = 1, TermId = 1, TargetMonth = 10, TargetYear = 2026, Status = "Calculated", Term = term };
        var periodNov = new BillingPeriod { Id = 2, TermId = 1, TargetMonth = 11, TargetYear = 2026, Status = "Open", Term = term };

        var prices = new List<UtilityPrice>
        {
            new() { Id = 1, TermId = 1, MeterType = "Electricity", UnitPrice = 3000m },
            new() { Id = 2, TermId = 1, MeterType = "Water", UnitPrice = 10000m }
        };

        await ctx.Dorms.AddAsync(dorm);
        await ctx.Blocks.AddAsync(block);
        await ctx.Rooms.AddRangeAsync(roomL, roomR, inactiveRoom);
        await ctx.Terms.AddAsync(term);
        await ctx.BillingPeriods.AddRangeAsync(periodOct, periodNov);
        await ctx.UtilityPrices.AddRangeAsync(prices);
        await ctx.SaveChangesAsync();

        return (term, periodOct, periodNov, roomL, roomR);
    }

    private static async Task SeedCheckedInStudentsAsync(FudContext ctx, int roomId, int termId, params int[] studentIds)
    {
        int bedIdx = 1;
        foreach (var studentId in studentIds)
        {
            var user = new User
            {
                Id = studentId,
                Code = $"HE180{studentId}",
                FullName = $"Student {studentId}",
                Email = $"sv{studentId}@fpt.edu.vn",
                Gender = "Male",
                AccountStatus = "Active",
                CreatedAt = DateTime.UtcNow
            };
            var student = new Student { UserId = studentId, User = user };
            var bed = new Bed { Id = roomId * 10 + bedIdx, RoomId = roomId, BedCode = $"B{bedIdx}", Status = "Occupied" };
            var residency = new Residency
            {
                Id = roomId * 100 + bedIdx,
                StudentId = studentId,
                BedId = bed.Id,
                TermId = termId,
                CheckInDate = new DateOnly(2026, 9, 5),
                Status = "Active",
                Bed = bed,
                Student = student
            };

            await ctx.Users.AddAsync(user);
            await ctx.Students.AddAsync(student);
            await ctx.Beds.AddAsync(bed);
            await ctx.Residencies.AddAsync(residency);
            bedIdx++;
        }

        await ctx.SaveChangesAsync();
    }

    #region GetRoomsByBlockCodeAsync & Reading History Lookup Tests

    [Theory]
    [InlineData("A1")]
    [InlineData("a101")]
    [InlineData("01l")]
    public async Task GetRoomsByBlockCodeAsync_WhenCodeMatchesBlockOrCombinedRoom_ReturnsActiveRoomsOnly(string searchCode)
    {
        // Arrange
        using var ctx = CreateInMemoryContext();
        await SeedStandardDormAndTermAsync(ctx);
        var sut = new EwRepository(ctx);

        // Act
        var rooms = await sut.GetRoomsByBlockCodeAsync(searchCode);

        // Assert
        rooms.Should().NotBeEmpty();
        rooms.Should().NotContain(r => r.Status == "Inactive");
        rooms.Select(r => r.RoomNumber).Should().Contain("01L");
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("Z999")]
    public async Task GetRoomsByBlockCodeAsync_WhenCodeIsBlankOrNotFound_ReturnsEmptyList(string invalidCode)
    {
        // Arrange
        using var ctx = CreateInMemoryContext();
        await SeedStandardDormAndTermAsync(ctx);
        var sut = new EwRepository(ctx);

        // Act
        var rooms = await sut.GetRoomsByBlockCodeAsync(invalidCode);

        // Assert
        rooms.Should().BeEmpty();
    }

    [Fact]
    public async Task GetLatestReadingBeforePeriodAsync_WhenMultiplePeriodsExist_ReturnsMostRecentPriorPeriodReading()
    {
        // Arrange
        using var ctx = CreateInMemoryContext();
        var (_, periodOct, periodNov, roomL, _) = await SeedStandardDormAndTermAsync(ctx);
        var periodSep = new BillingPeriod { Id = 3, TermId = 1, TargetMonth = 9, TargetYear = 2026, Status = "Calculated" };
        await ctx.BillingPeriods.AddAsync(periodSep);

        await ctx.MeterReadings.AddRangeAsync(
            new MeterReading { Id = 1, BillingPeriodId = 3, RoomId = roomL.Id, MeterType = "Electricity", PreviousValue = 0, CurrentValue = 100m, Source = "Manual", Status = "Recorded", RecordedById = 10, RecordedTime = new DateTime(2026, 9, 30) },
            new MeterReading { Id = 2, BillingPeriodId = periodOct.Id, RoomId = roomL.Id, MeterType = "Electricity", PreviousValue = 100m, CurrentValue = 230m, Source = "Manual", Status = "Recorded", RecordedById = 10, RecordedTime = new DateTime(2026, 10, 31) },
            new MeterReading { Id = 3, BillingPeriodId = periodNov.Id, RoomId = roomL.Id, MeterType = "Electricity", PreviousValue = 230m, CurrentValue = 350m, Source = "Manual", Status = "Recorded", RecordedById = 10, RecordedTime = new DateTime(2026, 11, 30) });
        await ctx.SaveChangesAsync();

        var sut = new EwRepository(ctx);

        // Act
        var priorToNov = await sut.GetLatestReadingBeforePeriodAsync(roomL.Id, "Electricity", targetMonth: 11, targetYear: 2026);

        // Assert
        priorToNov.Should().NotBeNull();
        priorToNov!.CurrentValue.Should().Be(230m);
    }

    [Fact]
    public async Task GetRoomTermConsumptionBeforePeriodAsync_WhenCheckoutReadingExists_ExcludesCheckoutAndCurrentPeriod()
    {
        // Arrange
        using var ctx = CreateInMemoryContext();
        var (_, periodOct, periodNov, roomL, _) = await SeedStandardDormAndTermAsync(ctx);

        await ctx.MeterReadings.AddRangeAsync(
            new MeterReading { Id = 1, BillingPeriodId = periodOct.Id, RoomId = roomL.Id, MeterType = "Electricity", PreviousValue = 100m, CurrentValue = 220m, Consumption = 120m, Source = "Manual", Status = "Recorded", RecordedById = 10, RecordedTime = DateTime.UtcNow },
            new MeterReading { Id = 2, BillingPeriodId = periodOct.Id, RoomId = roomL.Id, MeterType = "Electricity", PreviousValue = 220m, CurrentValue = 240m, Consumption = 20m, CheckoutRequestId = 77, Source = "Manual", Status = "Recorded", RecordedById = 10, RecordedTime = DateTime.UtcNow },
            new MeterReading { Id = 3, BillingPeriodId = periodNov.Id, RoomId = roomL.Id, MeterType = "Electricity", PreviousValue = 220m, CurrentValue = 400m, Consumption = 180m, Source = "Manual", Status = "Recorded", RecordedById = 10, RecordedTime = DateTime.UtcNow });
        await ctx.SaveChangesAsync();

        var sut = new EwRepository(ctx);

        // Act
        var prevTermConsumption = await sut.GetRoomTermConsumptionBeforePeriodAsync(roomL.Id, "Electricity", termId: 1, currentBillingPeriodId: periodNov.Id);

        // Assert
        prevTermConsumption.Should().Be(120m);
    }

    #endregion

    #region CalculateAndPublishRoomSurchargeAsync Tests

    [Fact]
    public async Task CalculateAndPublishRoomSurchargeAsync_WhenRoomHasFlaggedReading_SkipsBillingAndMarksHasFlagged()
    {
        // Arrange
        using var ctx = CreateInMemoryContext();
        var (_, _, periodNov, roomL, _) = await SeedStandardDormAndTermAsync(ctx);
        await SeedCheckedInStudentsAsync(ctx, roomL.Id, termId: 1, 201, 202);

        await ctx.MeterReadings.AddAsync(new MeterReading
        {
            Id = 1,
            BillingPeriodId = periodNov.Id,
            RoomId = roomL.Id,
            MeterType = "Electricity",
            PreviousValue = 100m,
            CurrentValue = 2500m,
            Source = "Manual",
            Status = "Flagged",
            RecordedById = 10,
            RecordedTime = DateTime.UtcNow
        });
        await ctx.SaveChangesAsync();

        var sut = new EwRepository(ctx);

        // Act
        var result = await sut.CalculateAndPublishRoomSurchargeAsync(periodNov.Id, roomL.Id);

        // Assert
        result.Calculated.Should().BeFalse();
        result.HasFlaggedReadings.Should().BeTrue();
        (await ctx.UtilityBills.CountAsync()).Should().Be(0);
        (await ctx.Invoices.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task CalculateAndPublishRoomSurchargeAsync_WhenUsageWithinQuota_PublishesZeroCostUtilityBillWithoutInvoices()
    {
        // Arrange: 2 students -> free quota = 100 kWh & 6 m3
        using var ctx = CreateInMemoryContext();
        var (_, _, periodNov, roomL, _) = await SeedStandardDormAndTermAsync(ctx);
        await SeedCheckedInStudentsAsync(ctx, roomL.Id, termId: 1, 201, 202);

        await ctx.MeterReadings.AddRangeAsync(
            new MeterReading { Id = 1, BillingPeriodId = periodNov.Id, RoomId = roomL.Id, MeterType = "Electricity", PreviousValue = 100m, CurrentValue = 200m, Consumption = 100m, Source = "Manual", Status = "Recorded", RecordedById = 10, RecordedTime = DateTime.UtcNow },
            new MeterReading { Id = 2, BillingPeriodId = periodNov.Id, RoomId = roomL.Id, MeterType = "Water", PreviousValue = 10m, CurrentValue = 16m, Consumption = 6m, Source = "Manual", Status = "Recorded", RecordedById = 10, RecordedTime = DateTime.UtcNow });
        await ctx.SaveChangesAsync();

        var sut = new EwRepository(ctx);

        // Act
        var result = await sut.CalculateAndPublishRoomSurchargeAsync(periodNov.Id, roomL.Id);

        // Assert
        result.Calculated.Should().BeTrue();
        result.TotalCost.Should().Be(0m);
        result.SharePerStudent.Should().Be(0m);
        result.InvoicesCreated.Should().Be(0);
        (await ctx.UtilityBills.CountAsync()).Should().Be(1);
        (await ctx.Invoices.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task CalculateAndPublishRoomSurchargeAsync_WhenOverQuota_SplitsEquallyWithoutThousandRoundingAndCreatesUtilityInvoices()
    {
        // Arrange:
        // 2 students -> Elec quota = 100 kWh, Water quota = 6 m3
        // Elec consumption = 121 kWh -> over 21 kWh * 3500 = 73,500 VND
        // Water consumption = 8 m3 -> over 2 m3 * 15000 = 30,000 VND
        // TotalCost = 103,500 VND -> 103,500 / 2 = 51,750 VND/student (giữ nguyên giá, không làm tròn lên 52,000)
        using var ctx = CreateInMemoryContext();
        var (_, _, periodNov, roomL, _) = await SeedStandardDormAndTermAsync(ctx);
        foreach (var p in ctx.UtilityPrices)
        {
            if (p.MeterType == "Electricity") p.UnitPrice = 3500m;
            if (p.MeterType == "Water") p.UnitPrice = 15000m;
        }
        await ctx.SaveChangesAsync();
        await SeedCheckedInStudentsAsync(ctx, roomL.Id, termId: 1, 301, 302);

        await ctx.MeterReadings.AddRangeAsync(
            new MeterReading { Id = 1, BillingPeriodId = periodNov.Id, RoomId = roomL.Id, MeterType = "Electricity", PreviousValue = 100m, CurrentValue = 221m, Consumption = 121m, Source = "Manual", Status = "Recorded", RecordedById = 10, RecordedTime = DateTime.UtcNow },
            new MeterReading { Id = 2, BillingPeriodId = periodNov.Id, RoomId = roomL.Id, MeterType = "Water", PreviousValue = 20m, CurrentValue = 28m, Consumption = 8m, Source = "Manual", Status = "Recorded", RecordedById = 10, RecordedTime = DateTime.UtcNow });
        await ctx.SaveChangesAsync();

        var sut = new EwRepository(ctx);

        // Act
        var result = await sut.CalculateAndPublishRoomSurchargeAsync(periodNov.Id, roomL.Id);

        // Assert
        result.Calculated.Should().BeTrue();
        result.TotalCost.Should().Be(103500m);
        result.NumberOfResidents.Should().Be(2);
        result.SharePerStudent.Should().Be(51750m);
        result.InvoicesCreated.Should().Be(2);
        result.NotifiedStudentIds.Should().BeEquivalentTo(new[] { 301, 302 });

        var invoices = await ctx.Invoices.Include(i => i.InvoiceItems).ToListAsync();
        invoices.Should().HaveCount(2);
        invoices.Should().OnlyContain(i => i.InvoiceType == "Utility" && i.Status == "Unpaid" && i.Amount == 51750m);
    }

    [Fact]
    public async Task CalculateAndPublishRoomSurchargeAsync_WhenRecalculatedForUnpaidInvoice_UpdatesExistingInvoiceAmountWithoutDuplicating()
    {
        // Arrange
        using var ctx = CreateInMemoryContext();
        var (_, _, periodNov, roomL, _) = await SeedStandardDormAndTermAsync(ctx);
        await SeedCheckedInStudentsAsync(ctx, roomL.Id, termId: 1, 401, 402);

        var elecReading = new MeterReading
        {
            Id = 1,
            BillingPeriodId = periodNov.Id,
            RoomId = roomL.Id,
            MeterType = "Electricity",
            PreviousValue = 0m,
            CurrentValue = 120m, // Over 20 kWh * 3000 = 60,000 -> 30,000 / student
            Consumption = 120m,
            Source = "Manual",
            Status = "Recorded",
            RecordedById = 10,
            RecordedTime = DateTime.UtcNow
        };
        await ctx.MeterReadings.AddAsync(elecReading);
        await ctx.SaveChangesAsync();

        var sut = new EwRepository(ctx);
        await sut.CalculateAndPublishRoomSurchargeAsync(periodNov.Id, roomL.Id);

        // Update consumption to 140 kWh -> Over 40 kWh * 3000 = 120,000 -> 60,000 / student
        elecReading.CurrentValue = 140m;
        elecReading.Consumption = 140m;
        await ctx.SaveChangesAsync();

        // Act
        var secondRun = await sut.CalculateAndPublishRoomSurchargeAsync(periodNov.Id, roomL.Id);

        // Assert
        secondRun.InvoicesCreated.Should().Be(0);
        secondRun.SharePerStudent.Should().Be(60000m);
        (await ctx.Invoices.CountAsync()).Should().Be(2);
        (await ctx.Invoices.ToListAsync()).Should().OnlyContain(i => i.Amount == 60000m);
    }

    #endregion

    #region Student EW Report Tests

    [Fact]
    public async Task GetStudentEwReportAsync_WhenStudentHasNoResidency_ReturnsNull()
    {
        // Arrange
        using var ctx = CreateInMemoryContext();
        var sut = new EwRepository(ctx);

        // Act
        var report = await sut.GetStudentEwReportAsync(studentUserId: 999, termId: 1);

        // Assert
        report.Should().BeNull();
    }

    [Fact]
    public async Task GetStudentEwReportAsync_WhenStudentHasValidAndFlaggedReadings_ExcludesFlaggedAndCalculatesPersonalShare()
    {
        // Arrange: 2 students in roomL
        // Oct Electricity (Recorded): 140 kWh -> per student = 70 kWh -> over quota (50) = +20 kWh -> 20 * 3000 = 60,000 VND
        // Nov Electricity (Flagged): 900 kWh -> MUST BE EXCLUDED until Manager resolves
        using var ctx = CreateInMemoryContext();
        var (_, periodOct, periodNov, roomL, _) = await SeedStandardDormAndTermAsync(ctx);
        await SeedCheckedInStudentsAsync(ctx, roomL.Id, termId: 1, 501, 502);

        await ctx.MeterReadings.AddRangeAsync(
            new MeterReading { Id = 1, BillingPeriodId = periodOct.Id, RoomId = roomL.Id, MeterType = "Electricity", PreviousValue = 0m, CurrentValue = 140m, Consumption = 140m, Source = "Manual", Status = "Recorded", RecordedById = 10, RecordedTime = new DateTime(2026, 10, 31) },
            new MeterReading { Id = 2, BillingPeriodId = periodNov.Id, RoomId = roomL.Id, MeterType = "Electricity", PreviousValue = 140m, CurrentValue = 1040m, Consumption = 900m, Source = "Manual", Status = "Flagged", RecordedById = 10, RecordedTime = new DateTime(2026, 11, 30) });
        await ctx.SaveChangesAsync();

        var sut = new EwRepository(ctx);

        // Act
        var report = await sut.GetStudentEwReportAsync(studentUserId: 501, termId: 1);

        // Assert
        report.Should().NotBeNull();
        report!.NumberOfCheckedInResidents.Should().Be(2);
        report.Rows.Should().ContainSingle();
        report.TotalElectricUsage.Should().Be(70m);
        report.TotalElectricOverUsage.Should().Be(20m);
        report.ElectricOverUsagePayment.Should().Be(60000m);
    }

    [Fact]
    public async Task GetStudentEwReportAsync_WhenOverUsageMultipliedByUnitPriceHasOddHundreds_KeepsExactAmountWithoutRoundingToThousand()
    {
        // Arrange: Phòng 202L có 2 SV, giá điện 3,500 đ/kWh, giá nước 15,000 đ/m³
        // Tháng 9: Điện 121 kWh (60.50/SV -> vượt +10.50 kWh = 36,750 đ), Nước 8 m³ (4.00/SV -> vượt +1.00 m³ = 15,000 đ)
        // Tháng 10: Điện 480 kWh (240.00/SV -> vượt +190.00 kWh = 665,000 đ), Nước 10 m³ (5.00/SV -> vượt +2.00 m³ = 30,000 đ)
        // Tổng Điện vượt: 200.50 kWh * 3,500 = 701,750 VNĐ (KHÔNG làm tròn thành 702,000 VNĐ)
        // Tổng Nước vượt: 3.00 m³ * 15,000 = 45,000 VNĐ
        using var ctx = CreateInMemoryContext();
        var (_, periodOct, periodNov, roomL, _) = await SeedStandardDormAndTermAsync(ctx);
        foreach (var p in ctx.UtilityPrices)
        {
            if (p.MeterType == "Electricity") p.UnitPrice = 3500m;
            if (p.MeterType == "Water") p.UnitPrice = 15000m;
        }
        await ctx.SaveChangesAsync();
        await SeedCheckedInStudentsAsync(ctx, roomL.Id, termId: 1, 601, 602);

        await ctx.MeterReadings.AddRangeAsync(
            new MeterReading { Id = 1, BillingPeriodId = periodOct.Id, RoomId = roomL.Id, MeterType = "Electricity", PreviousValue = 100m, CurrentValue = 221m, Consumption = 121m, Source = "Import", Status = "Recorded", RecordedById = 10, RecordedTime = new DateTime(2026, 10, 1) },
            new MeterReading { Id = 2, BillingPeriodId = periodOct.Id, RoomId = roomL.Id, MeterType = "Water", PreviousValue = 10m, CurrentValue = 18m, Consumption = 8m, Source = "Import", Status = "Recorded", RecordedById = 10, RecordedTime = new DateTime(2026, 10, 1) },
            new MeterReading { Id = 3, BillingPeriodId = periodNov.Id, RoomId = roomL.Id, MeterType = "Electricity", PreviousValue = 221m, CurrentValue = 701m, Consumption = 480m, Source = "Import", Status = "Resolved", RecordedById = 10, RecordedTime = new DateTime(2026, 11, 1) },
            new MeterReading { Id = 4, BillingPeriodId = periodNov.Id, RoomId = roomL.Id, MeterType = "Water", PreviousValue = 18m, CurrentValue = 28m, Consumption = 10m, Source = "Import", Status = "Recorded", RecordedById = 10, RecordedTime = new DateTime(2026, 11, 1) });
        await ctx.SaveChangesAsync();

        var sut = new EwRepository(ctx);

        // Act
        var report = await sut.GetStudentEwReportAsync(studentUserId: 601, termId: 1);

        // Assert
        report.Should().NotBeNull();
        report!.TotalElectricOverUsage.Should().Be(200.50m);
        report.ElectricOverUsagePayment.Should().Be(701750m);
        report.TotalWaterOverUsage.Should().Be(3.00m);
        report.WaterOverUsagePayment.Should().Be(45000m);
        report.Rows.Should().Contain(r => r.RawType == "Electricity" && r.YourOverUsage == 10.50m && r.YourOverUsagePayment == 36750m);
        report.Rows.Should().Contain(r => r.RawType == "Electricity" && r.YourOverUsage == 190.00m && r.YourOverUsagePayment == 665000m);
    }

    [Fact]
    public async Task GetLatestReadingBeforePeriodAsync_WhenMidMonthCheckoutCutoffExistsAfterPriorPeriod_ReturnsCheckoutReading3626_8InsteadOf470()
    {
        // Arrange: Phòng 101R chốt tháng 10 = 470, giữa tháng 11 có SV Check-out chốt công tơ = 3626.8 (BillingPeriodId = null)
        using var ctx = CreateInMemoryContext();
        var (_, periodOct, periodNov, _, roomR) = await SeedStandardDormAndTermAsync(ctx);

        await ctx.MeterReadings.AddRangeAsync(
            new MeterReading
            {
                Id = 10,
                BillingPeriodId = periodOct.Id,
                RoomId = roomR.Id,
                MeterType = "Electricity",
                PreviousValue = 289m,
                CurrentValue = 470m,
                Consumption = 181m,
                Source = "Import",
                Status = "Recorded",
                RecordedById = 10,
                RecordedTime = new DateTime(2026, 11, 1, 1, 0, 0, DateTimeKind.Utc)
            },
            new MeterReading
            {
                Id = 11,
                BillingPeriodId = null,
                CheckoutRequestId = 12,
                RoomId = roomR.Id,
                MeterType = "Electricity",
                PreviousValue = 470m,
                CurrentValue = 3626.8m,
                Consumption = 3156.8m,
                Source = "Handover",
                Status = "Recorded",
                RecordedById = 10,
                RecordedTime = new DateTime(2026, 11, 15, 8, 0, 0, DateTimeKind.Utc)
            });
        await ctx.SaveChangesAsync();

        var sut = new EwRepository(ctx);

        // Act: Khi Bảo vệ mở màn nhập chỉ số định kỳ Tháng 11/2026
        var latestOld = await sut.GetLatestReadingBeforePeriodAsync(roomR.Id, "Electricity", periodNov.TargetMonth, periodNov.TargetYear);
        var periodicNovReading = await sut.GetReadingForPeriodAsync(periodNov.Id, roomR.Id, "Electricity");

        // Assert: Chỉ số cũ phải là 3626.8 (mốc Check-out), nhưng kỳ tháng 11 vẫn chưa tính là đã chốt để cho phép chốt lần 2 ngày 30
        latestOld.Should().NotBeNull();
        latestOld!.CurrentValue.Should().Be(3626.8m);
        latestOld.CheckoutRequestId.Should().Be(12);
        periodicNovReading.Should().BeNull();
    }

    [Fact]
    public async Task CalculateAndPublishRoomSurchargeAndStudentReport_WhenRoommateCheckedOutMidMonth_SplitsByPersonDaysAndConsolidatesTermInvoice()
    {
        // Arrange: Phòng 01L có 2 SV (701 Check-out ngày 15/11/2026 -> Status = Ended, 702 ở hết tháng -> Active)
        // Tháng 10: Điện 120 kWh (chia 2 SV = 60 kWh/người)
        // Tháng 11 chặng 1 (01/11–15/11, Check-out SV 701): 120 -> 180 = 60 kWh (chia 2 SV = 30 kWh/người)
        // Tháng 11 chặng 2 (16/11–30/11, chốt cuối tháng): 180 -> 250 = 70 kWh (chỉ còn SV 702 ở = 70 kWh cho SV 702, 0 kWh cho SV 701)
        using var ctx = CreateInMemoryContext();
        var (term, periodOct, periodNov, roomL, _) = await SeedStandardDormAndTermAsync(ctx);
        await SeedCheckedInStudentsAsync(ctx, roomL.Id, term.Id, 701, 702);

        var res701 = await ctx.Residencies.FirstAsync(r => r.StudentId == 701);
        res701.CheckInDate = new DateOnly(2026, 9, 1);
        res701.Status = "Ended";
        res701.ActualCheckOutDate = new DateOnly(2026, 11, 15);

        var res702 = await ctx.Residencies.FirstAsync(r => r.StudentId == 702);
        res702.CheckInDate = new DateOnly(2026, 9, 1);

        var coReqEntity = new Request
        {
            Id = 88,
            StudentId = 701,
            TermId = term.Id,
            RequestType = "Checkout",
            Status = "Completed",
            CreatedTime = new DateTime(2026, 11, 10)
        };
        var coDetail = new CheckoutRequest
        {
            RequestId = 88,
            ResidencyId = res701.Id,
            ExpectedCheckOutDate = new DateOnly(2026, 11, 15),
            Residency = res701,
            Request = coReqEntity
        };
        coReqEntity.CheckoutRequest = coDetail;
        await ctx.Requests.AddAsync(coReqEntity);
        await ctx.CheckoutRequests.AddAsync(coDetail);

        await ctx.MeterReadings.AddRangeAsync(
            new MeterReading
            {
                Id = 21,
                BillingPeriodId = periodOct.Id,
                RoomId = roomL.Id,
                MeterType = "Electricity",
                PreviousValue = 0m,
                CurrentValue = 120m,
                Consumption = 120m,
                Source = "Manual",
                Status = "Recorded",
                RecordedById = 10,
                RecordedTime = new DateTime(2026, 10, 31, 8, 0, 0, DateTimeKind.Utc)
            },
            new MeterReading
            {
                Id = 22,
                BillingPeriodId = null,
                CheckoutRequestId = 88,
                CheckoutRequest = coDetail,
                RoomId = roomL.Id,
                MeterType = "Electricity",
                PreviousValue = 120m,
                CurrentValue = 180m,
                Consumption = 60m,
                Source = "Handover",
                Status = "Recorded",
                RecordedById = 10,
                RecordedTime = new DateTime(2026, 11, 15, 8, 0, 0, DateTimeKind.Utc)
            },
            new MeterReading
            {
                Id = 23,
                BillingPeriodId = periodNov.Id,
                RoomId = roomL.Id,
                MeterType = "Electricity",
                PreviousValue = 180m,
                CurrentValue = 250m,
                Consumption = 70m,
                Source = "Manual",
                Status = "Recorded",
                RecordedById = 10,
                RecordedTime = new DateTime(2026, 11, 30, 8, 0, 0, DateTimeKind.Utc)
            });
        await ctx.SaveChangesAsync();

        var sut = new EwRepository(ctx);

        // Act 1: Báo cáo EW của SV 701 (đã Check-out ngày 15/11)
        var reportCheckedOut = await sut.GetStudentEwReportAsync(701, term.Id);

        // Act 2: Báo cáo EW của SV 702 (ở lại hết tháng 11) + phát hành hóa đơn gộp kỳ
        var reportRemaining = await sut.GetStudentEwReportAsync(702, term.Id);
        await sut.CalculateAndPublishRoomSurchargeAsync(periodOct.Id, roomL.Id);
        await sut.CalculateAndPublishRoomSurchargeAsync(periodNov.Id, roomL.Id);

        // Assert 1: SV 701 thấy rõ cả tháng 10 (60 kWh / định mức 50) VÀ đợt Check-out tháng 11 (30 kWh / định mức cố định 50)
        // Tổng dùng = 90 kWh, Tổng định mức 2 tháng = 100 kWh -> Trong định mức (Vượt 0 kWh = 0 đ, KHÔNG bị cộng 70 kWh chặng sau khi rời phòng)
        reportCheckedOut.Should().NotBeNull();
        reportCheckedOut!.IsCheckedOut.Should().BeTrue();
        reportCheckedOut.NumberOfCheckedInResidents.Should().Be(2);
        reportCheckedOut.Rows.Should().HaveCount(2);
        reportCheckedOut.Rows.Should().Contain(r => r.TargetMonth == 11 && r.IsCheckoutCutoff && r.YourUsage == 30m && r.QuotaMonthly == 50m);
        reportCheckedOut.TotalElectricUsage.Should().Be(90m);
        reportCheckedOut.TotalElectricQuota.Should().Be(100m);
        reportCheckedOut.TotalElectricOverUsage.Should().Be(0m);
        reportCheckedOut.ElectricOverUsagePayment.Should().Be(0m);

        // Assert 2: SV 702 có Tháng 10 = 60 kWh (chia 2 SV, không bị chia cho 1 SV!) + Tháng 11 = 30 + 70 = 100 kWh
        // Tổng dùng = 160 kWh, Tổng định mức 2 tháng = 100 kWh -> Vượt 60 kWh * 3000 = 180,000 đ
        reportRemaining.Should().NotBeNull();
        reportRemaining!.NumberOfCheckedInResidents.Should().Be(2);
        reportRemaining.TotalElectricUsage.Should().Be(160m);
        reportRemaining.TotalElectricQuota.Should().Be(100m);
        reportRemaining.TotalElectricOverUsage.Should().Be(60m);
        reportRemaining.ElectricOverUsagePayment.Should().Be(180000m);

        // Assert 3: Chỉ có ĐÚNG 1 hóa đơn điện nước tổng hợp cả kỳ Unpaid cho SV 702 (khớp 180,000 đ), SV 701 không bị lập hóa đơn định kỳ
        var activeUtilInvoices = await ctx.Invoices
            .Where(i => i.InvoiceType == "Utility" && i.Status == "Unpaid")
            .ToListAsync();
        activeUtilInvoices.Should().ContainSingle();
        activeUtilInvoices[0].StudentId.Should().Be(702);
        activeUtilInvoices[0].Amount.Should().Be(180000m);
    }

    #endregion

    #region EnsureCurrentBillingPeriodAsync Tests

    [Fact]
    public async Task EnsureCurrentBillingPeriodAsync_WhenActiveTermCoversDateAndPeriodMissing_CreatesOpenPeriod()
    {
        // Arrange
        using var ctx = CreateInMemoryContext();
        var (term, _, _, _, _) = await SeedStandardDormAndTermAsync(ctx);
        var sut = new EwRepository(ctx);

        // Act
        await sut.EnsureCurrentBillingPeriodAsync(new DateOnly(2026, 12, 3));

        // Assert
        var decPeriod = await ctx.BillingPeriods
            .FirstOrDefaultAsync(bp => bp.TargetMonth == 12 && bp.TargetYear == 2026);
        decPeriod.Should().NotBeNull();
        decPeriod!.TermId.Should().Be(term.Id);
        decPeriod.Status.Should().Be("Open");
    }

    [Fact]
    public async Task EnsureCurrentBillingPeriodAsync_WhenPeriodAlreadyExists_DoesNotDuplicateOrReopen()
    {
        // Arrange
        using var ctx = CreateInMemoryContext();
        await SeedStandardDormAndTermAsync(ctx);
        var sut = new EwRepository(ctx);

        // Act (October 2026 already exists with Status = Calculated)
        await sut.EnsureCurrentBillingPeriodAsync(new DateOnly(2026, 10, 15));

        // Assert
        var octPeriods = await ctx.BillingPeriods
            .Where(bp => bp.TargetMonth == 10 && bp.TargetYear == 2026)
            .ToListAsync();
        octPeriods.Should().ContainSingle();
        octPeriods[0].Status.Should().Be("Calculated");
    }

    [Fact]
    public async Task EnsureCurrentBillingPeriodAsync_WhenNoTermCoversDate_DoesNotCreatePeriod()
    {
        // Arrange
        using var ctx = CreateInMemoryContext();
        await SeedStandardDormAndTermAsync(ctx);
        var sut = new EwRepository(ctx);

        // Act (August 2026 is outside Fall 2026)
        await sut.EnsureCurrentBillingPeriodAsync(new DateOnly(2026, 8, 20));

        // Assert
        var augExists = await ctx.BillingPeriods
            .AnyAsync(bp => bp.TargetMonth == 8 && bp.TargetYear == 2026);
        augExists.Should().BeFalse();
    }

    #endregion
}
