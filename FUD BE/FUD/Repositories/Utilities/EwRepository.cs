using FUD.DTOs.Utilities;
using FUD.Models;
using FUD.Repositories.Interfaces.Utilities;
using Microsoft.EntityFrameworkCore;

namespace FUD.Repositories.Utilities
{
    public class EwRepository : IEwRepository
    {
        private readonly FudContext _ctx;

        public EwRepository(FudContext ctx)
        {
            _ctx = ctx;
        }

        public async Task<IEnumerable<object>> GetGroupedUsagesAsync(string? blockCode, string? meterType, int? month, int? year, int? termId = null, int? billingPeriodId = null, int? dormId = null)
        {
            BillingPeriod? selectedBp = null;
            if (billingPeriodId.HasValue && billingPeriodId.Value > 0)
            {
                selectedBp = await _ctx.BillingPeriods.AsNoTracking().FirstOrDefaultAsync(x => x.Id == billingPeriodId.Value);
            }

            var query = from mr in _ctx.MeterReadings
                        join r in _ctx.Rooms on mr.RoomId equals r.Id
                        join b in _ctx.Blocks on r.BlockId equals b.Id
                        join d in _ctx.Dorms on b.DormId equals d.Id into dGroup
                        from d in dGroup.DefaultIfEmpty()
                        join bp in _ctx.BillingPeriods on mr.BillingPeriodId equals bp.Id into bpGroup
                        from bp in bpGroup.DefaultIfEmpty()
                        join co in _ctx.CheckoutRequests on mr.CheckoutRequestId equals co.RequestId into coGroup
                        from co in coGroup.DefaultIfEmpty()
                        join coReq in _ctx.Requests on co.RequestId equals coReq.Id into coReqGroup
                        from coReq in coReqGroup.DefaultIfEmpty()
                        join coUser in _ctx.Users on coReq.StudentId equals coUser.Id into coUserGroup
                        from coUser in coUserGroup.DefaultIfEmpty()
                        join bt in _ctx.BedTransferRequests on mr.TransferRequestId equals bt.RequestId into btGroup
                        from bt in btGroup.DefaultIfEmpty()
                        join btReq in _ctx.Requests on bt.RequestId equals btReq.Id into btReqGroup
                        from btReq in btReqGroup.DefaultIfEmpty()
                        join btUser in _ctx.Users on btReq.StudentId equals btUser.Id into btUserGroup
                        from btUser in btUserGroup.DefaultIfEmpty()
                        let resolvedTermId = bp != null ? bp.TermId : (coReq != null ? coReq.TermId : (btReq != null ? btReq.TermId : 0))
                        join t in _ctx.Terms on resolvedTermId equals t.Id into tGroup
                        from t in tGroup.DefaultIfEmpty()
                        join u in _ctx.Users on mr.RecordedById equals u.Id into uGroup
                        from u in uGroup.DefaultIfEmpty()
                        where t != null
                        select new {
                            mr.Id,
                            mr.RoomId,
                            mr.MeterType,
                            mr.PreviousValue,
                            mr.CurrentValue,
                            Consumption = (decimal?)(mr.CurrentValue - mr.PreviousValue),
                            mr.Source,
                            mr.Status,
                            mr.Note,
                            mr.EvidenceImageUrl,
                            mr.RecordedTime,
                            mr.CheckoutRequestId,
                            mr.TransferRequestId,
                            ReadingKind = mr.CheckoutRequestId != null ? "Checkout" : (mr.TransferRequestId != null ? "BedTransfer" : "Monthly"),
                            RelatedStudentName = coUser != null ? coUser.FullName : (btUser != null ? btUser.FullName : null),
                            RelatedStudentCode = coUser != null ? coUser.Code : (btUser != null ? btUser.Code : null),
                            RecordedByName = u != null ? u.FullName : "Bảo vệ",
                            r.RoomNumber,
                            r.FloorLevel,
                            BlockId = b.Id,
                            BlockCode = b.Code,
                            BlockName = b.Name,
                            DormId = b.DormId,
                            DormName = d != null ? d.Name : "Dom A",
                            DormCode = d != null ? d.Code : "A",
                            TermId = t.Id,
                            TermStartDate = t.StartDate,
                            BillingPeriodId = (int?)mr.BillingPeriodId,
                            PeriodStatus = bp != null ? bp.Status : "Open",
                            TargetMonth = bp != null ? bp.TargetMonth : mr.RecordedTime.AddHours(7).Month,
                            TargetYear = bp != null ? bp.TargetYear : mr.RecordedTime.AddHours(7).Year,
                            TermName = t.Name + " - " + t.AcademicYear
                        };

            if (!string.IsNullOrEmpty(blockCode))
            {
                var clean = blockCode.Trim().ToUpper();
                query = query.Where(x => x.BlockCode.ToUpper() == clean ||
                                         x.RoomNumber.ToUpper().Contains(clean));
            }

            if (!string.IsNullOrEmpty(meterType))
                query = query.Where(x => x.MeterType == meterType);

            if (termId.HasValue && termId.Value > 0)
                query = query.Where(x => x.TermId == termId.Value);

            if (selectedBp != null)
            {
                var bpId = selectedBp.Id;
                var bpTermId = selectedBp.TermId;
                var bpMonth = selectedBp.TargetMonth;
                var bpYear = selectedBp.TargetYear;
                query = query.Where(x =>
                    x.BillingPeriodId == bpId ||
                    (x.BillingPeriodId == null && x.TermId == bpTermId &&
                     (x.TargetYear == bpYear && x.TargetMonth == bpMonth ||
                      (selectedBp.Status == "Open" && (x.TargetYear > bpYear || (x.TargetYear == bpYear && x.TargetMonth >= bpMonth))))));
            }
            else if (billingPeriodId.HasValue && billingPeriodId.Value > 0)
            {
                query = query.Where(x => x.BillingPeriodId == billingPeriodId.Value);
            }

            if (dormId.HasValue && dormId.Value > 0)
                query = query.Where(x => x.DormId == dormId.Value);

            if (month.HasValue)
                query = query.Where(x => x.TargetMonth == month.Value);

            if (year.HasValue)
                query = query.Where(x => x.TargetYear == year.Value);

            var rawData = await query.ToListAsync();

            var grouped = rawData
                .GroupBy(x => {
                    var roomNum = x.RoomNumber ?? string.Empty;
                    var baseRoom = roomNum.Length > 1 && (roomNum.EndsWith("L", StringComparison.OrdinalIgnoreCase) || roomNum.EndsWith("R", StringComparison.OrdinalIgnoreCase))
                        ? roomNum.Substring(0, roomNum.Length - 1)
                        : roomNum;

                    string displayBlock;
                    if (x.BlockCode.EndsWith(baseRoom, StringComparison.OrdinalIgnoreCase) || x.BlockCode.Contains("-" + baseRoom))
                    {
                        displayBlock = x.BlockCode;
                    }
                    else if (baseRoom.StartsWith(x.BlockCode, StringComparison.OrdinalIgnoreCase))
                    {
                        displayBlock = baseRoom;
                    }
                    else
                    {
                        displayBlock = $"{x.BlockCode}-{baseRoom}";
                    }

                    return (
                        DormName: x.DormName,
                        DormCode: x.DormCode,
                        BlockId: x.BlockId,
                        BlockCode: x.BlockCode,
                        BlockName: x.BlockName,
                        BaseRoom: baseRoom,
                        DisplayBlock: displayBlock,
                        MeterType: x.MeterType,
                        TermId: x.TermId,
                        TermStartDate: x.TermStartDate,
                        TermName: x.TermName
                    );
                })
                .Select(g => {
                    var latestMonth = g
                        .OrderByDescending(x => x.TargetYear)
                        .ThenByDescending(x => x.TargetMonth)
                        .ThenByDescending(x => x.RecordedTime)
                        .First();
                    var latestMonthYear = (latestMonth.TargetYear, latestMonth.TargetMonth);
                    var monthReadings = g
                        .Where(x => x.TargetYear == latestMonthYear.TargetYear && x.TargetMonth == latestMonthYear.TargetMonth)
                        .OrderBy(x => x.RecordedTime)
                        .ThenBy(x => x.Id)
                        .ToList();

                    // Nếu tháng mới nhất chỉ có bản ghi chốt định kỳ tháng trước, vẫn lấy bản ghi mới nhất từng phòng L/R để hiển thị công tơ hiện tại
                    var latestByRoom = g
                        .GroupBy(x => x.RoomId)
                        .Select(rg => rg.OrderByDescending(r => r.RecordedTime).ThenByDescending(r => r.Id).First())
                        .ToList();

                    var roomL = latestByRoom.FirstOrDefault(r => (r.RoomNumber ?? "").EndsWith("L", StringComparison.OrdinalIgnoreCase)) ?? latestByRoom.FirstOrDefault();
                    var roomR = latestByRoom.FirstOrDefault(r => (r.RoomNumber ?? "").EndsWith("R", StringComparison.OrdinalIgnoreCase)) ?? (latestByRoom.Count > 1 ? latestByRoom.Last() : null);

                    string meterDisplay;
                    if (roomL != null && roomR != null && roomL.RoomId != roomR.RoomId)
                    {
                        meterDisplay = $"{roomL.CurrentValue} - {roomR.CurrentValue}";
                    }
                    else if (roomL != null)
                    {
                        meterDisplay = $"{roomL.CurrentValue} - 0";
                    }
                    else
                    {
                        meterDisplay = "0 - 0";
                    }

                    var totalCons = g.Sum(x => x.Consumption ?? (x.CurrentValue - x.PreviousValue));
                    var currentMonthCons = monthReadings.Sum(x => x.Consumption ?? (x.CurrentValue - x.PreviousValue));

                    // Gộp cả bản ghi mới nhất của từng phòng L/R (nếu khác tháng) + toàn bộ các mốc chốt trong tháng mới nhất (Check-out giữa tháng + Chốt định kỳ cuối tháng)
                    var displayReadings = latestByRoom
                        .Concat(monthReadings)
                        .GroupBy(x => x.Id)
                        .Select(rg => rg.First())
                        .OrderBy(x => x.RoomNumber)
                        .ThenBy(x => x.RecordedTime)
                        .ThenBy(x => x.Id)
                        .ToList();

                    var latestEditableIds = latestByRoom.Select(x => x.Id).ToHashSet();

                    var latestReadingsDto = displayReadings.Select(x => new {
                        ReadingId = x.Id,
                        RoomId = x.RoomId,
                        RoomNumber = x.RoomNumber,
                        FloorLevel = x.FloorLevel,
                        MeterType = x.MeterType,
                        PreviousValue = x.PreviousValue,
                        CurrentValue = x.CurrentValue,
                        Consumption = x.Consumption ?? (x.CurrentValue - x.PreviousValue),
                        Source = x.Source,
                        ReadingKind = x.ReadingKind,
                        RelatedStudentName = x.RelatedStudentName,
                        RelatedStudentCode = x.RelatedStudentCode,
                        CheckoutRequestId = x.CheckoutRequestId,
                        TransferRequestId = x.TransferRequestId,
                        IsLatestRoomReading = latestEditableIds.Contains(x.Id) && x.ReadingKind == "Monthly",
                        Status = x.Status,
                        Note = x.Note,
                        EvidenceImageUrl = x.EvidenceImageUrl,
                        RecordedTime = x.RecordedTime,
                        RecordedByName = x.RecordedByName,
                        TargetMonth = x.TargetMonth,
                        TargetYear = x.TargetYear,
                        BillingPeriodId = x.BillingPeriodId
                    }).ToList();

                    return new {
                        Id = g.First().Id,
                        DormName = g.Key.DormName,
                        DormCode = g.Key.DormCode,
                        Block = g.Key.DisplayBlock,
                        TenBlock = g.Key.DisplayBlock,
                        BlockCode = g.Key.BlockCode,
                        BlockName = g.Key.BlockName,
                        RoomNumber = g.Key.BaseRoom,
                        TermId = g.Key.TermId,
                        BillingPeriodId = latestMonth.BillingPeriodId ?? 0,
                        PeriodStatus = latestMonth.PeriodStatus,
                        TargetMonth = latestMonth.TargetMonth,
                        TargetYear = latestMonth.TargetYear,
                        LoaiSuDung = g.Key.MeterType == "Electricity" ? "Điện" : "Nước",
                        RawMeterType = g.Key.MeterType,
                        NgayTao = g.Key.TermStartDate.ToDateTime(TimeOnly.MinValue),
                        HocKy = g.Key.TermName,
                        MeterNumberDisplay = meterDisplay,
                        CurrentMonthConsumption = currentMonthCons,
                        TotalConsumption = totalCons,
                        DonVi = g.Key.MeterType == "Electricity" ? "kW" : "m³",
                        Readings = latestReadingsDto
                    };
                })
                .OrderBy(x => x.DormName)
                .ThenBy(x => x.Block)
                .ThenBy(x => x.LoaiSuDung)
                .Cast<object>()
                .ToList();

            return grouped;
        }

        public async Task<List<BillingPeriod>> GetAllBillingPeriodsAsync()
        {
            return await _ctx.BillingPeriods
                .Include(bp => bp.Term)
                .OrderByDescending(bp => bp.TargetYear)
                .ThenByDescending(bp => bp.TargetMonth)
                .ToListAsync();
        }

        public async Task<List<BillingPeriod>> GetBillingPeriodsAsync() => await GetAllBillingPeriodsAsync();

        public async Task<BillingPeriod?> GetBillingPeriodByIdAsync(int id)
        {
            return await _ctx.BillingPeriods
                .Include(bp => bp.Term)
                .FirstOrDefaultAsync(bp => bp.Id == id);
        }

        public async Task<List<Block>> GetAllBlocksAsync()
        {
            return await _ctx.Blocks
                .Include(b => b.Dorm)
                .Where(x => x.Status == "Active")
                .ToListAsync();
        }

        public async Task<Block?> GetBlockByCodeAsync(string blockCode, int dormId)
        {
            return await _ctx.Blocks.FirstOrDefaultAsync(x => x.Code == blockCode && x.DormId == dormId && x.Status == "Active");
        }

        public async Task<List<Room>> GetAllActiveRoomsWithBlockAsync()
        {
            return await _ctx.Rooms
                .Include(r => r.Block)
                    .ThenInclude(b => b.Dorm)
                .Where(r => r.Status != "Inactive")
                .OrderBy(r => r.Block.Code)
                .ThenBy(r => r.RoomNumber)
                .ToListAsync();
        }

        /// <summary>
        /// Tìm cặp phòng L/R theo block code (ví dụ "A101").
        /// Hỗ trợ 2 cách lưu DB:
        ///   - Block.Code="A101", RoomNumber="A101L"/"A101R"
        ///   - Block.Code="A1",   RoomNumber="01L"/"01R"
        ///   - Block.Code="A101", RoomNumber="L"/"R" (edge case)
        /// </summary>
        public async Task<List<Room>> GetRoomsByBlockCodeAsync(string blockCode)
        {
            if (string.IsNullOrWhiteSpace(blockCode))
                return new List<Room>();

            var clean = blockCode.Trim().ToUpper();

            var allRooms = await _ctx.Rooms
                .Include(r => r.Block)
                    .ThenInclude(b => b.Dorm)
                .Where(r => r.Status != "Inactive")
                .ToListAsync();

            // Khớp trực tiếp mã Block trong DB ("A1", "A2", "B1", "B2") hoặc mã Block+Room
            var matched = allRooms.Where(r =>
            {
                var blockC = r.Block?.Code?.ToUpper() ?? string.Empty;
                var roomN  = r.RoomNumber?.ToUpper() ?? string.Empty;

                // 1. Nếu mã truyền vào đúng là mã Block trong DB (A1, A2, B1, B2)
                if (blockC == clean) return true;

                // 2. Tính fullCode = BlockCode + RoomNumber (bỏ hậu tố L/R)
                var baseRoomN = roomN.EndsWith("L") || roomN.EndsWith("R")
                    ? roomN.Substring(0, roomN.Length - 1)
                    : roomN;

                var fullCode = baseRoomN.StartsWith(blockC) ? baseRoomN : (blockC + baseRoomN);

                // So khớp với clean hoặc các biến thể
                if (fullCode == clean) return true;

                // Trường hợp RoomNumber đã là "A101L"/"A101R"
                var fullWithSuffix = roomN.StartsWith(blockC) ? roomN : (blockC + roomN);
                if (fullWithSuffix == clean + "L" || fullWithSuffix == clean + "R") return true;
                if (roomN == clean + "L" || roomN == clean + "R") return true;
                if (roomN == clean) return true;

                return false;
            }).ToList();

            return matched;
        }

        public async Task<List<MeterReading>> GetReadingsByPeriodAsync(int billingPeriodId)
        {
            return await _ctx.MeterReadings
                .Include(mr => mr.Room)
                    .ThenInclude(r => r.Block)
                .Where(mr => mr.BillingPeriodId == billingPeriodId && mr.CheckoutRequestId == null && mr.TransferRequestId == null)
                .ToListAsync();
        }

        public async Task<MeterReading?> GetReadingForPeriodAsync(int billingPeriodId, int roomId, string meterType)
        {
            return await _ctx.MeterReadings
                .FirstOrDefaultAsync(mr => mr.BillingPeriodId == billingPeriodId &&
                                           mr.RoomId == roomId &&
                                           mr.MeterType == meterType &&
                                           mr.CheckoutRequestId == null &&
                                           mr.TransferRequestId == null);
        }

        public async Task<MeterReading?> GetLatestReadingBeforePeriodAsync(int roomId, string meterType, int targetMonth, int targetYear)
        {
            var existingPeriodMonthly = await _ctx.MeterReadings
                .Include(mr => mr.BillingPeriod)
                .FirstOrDefaultAsync(mr => mr.RoomId == roomId &&
                                           mr.MeterType == meterType &&
                                           mr.CheckoutRequestId == null &&
                                           mr.TransferRequestId == null &&
                                           mr.BillingPeriod != null &&
                                           mr.BillingPeriod.TargetYear == targetYear &&
                                           mr.BillingPeriod.TargetMonth == targetMonth);

            DateTime? upperBoundTime = existingPeriodMonthly?.RecordedTime;
            if (upperBoundTime == null)
            {
                upperBoundTime = await _ctx.MeterReadings
                    .Include(mr => mr.BillingPeriod)
                    .Where(mr => mr.RoomId == roomId &&
                                 mr.MeterType == meterType &&
                                 mr.CheckoutRequestId == null &&
                                 mr.TransferRequestId == null &&
                                 mr.BillingPeriod != null &&
                                 (mr.BillingPeriod.TargetYear > targetYear ||
                                  (mr.BillingPeriod.TargetYear == targetYear && mr.BillingPeriod.TargetMonth > targetMonth)))
                    .OrderBy(mr => mr.BillingPeriod!.TargetYear)
                    .ThenBy(mr => mr.BillingPeriod!.TargetMonth)
                    .Select(mr => (DateTime?)mr.RecordedTime)
                    .FirstOrDefaultAsync();
            }

            var candidates = await _ctx.MeterReadings
                .Include(mr => mr.BillingPeriod)
                .Include(mr => mr.CheckoutRequest).ThenInclude(co => co!.Request).ThenInclude(r => r.Student).ThenInclude(s => s.User)
                .Include(mr => mr.TransferRequest).ThenInclude(bt => bt!.Request).ThenInclude(r => r.Student).ThenInclude(s => s.User)
                .Where(mr => mr.RoomId == roomId &&
                             mr.MeterType == meterType &&
                             (existingPeriodMonthly == null || mr.Id != existingPeriodMonthly.Id) &&
                             ((mr.BillingPeriodId != null &&
                               mr.CheckoutRequestId == null &&
                               mr.TransferRequestId == null &&
                               mr.BillingPeriod != null &&
                               (mr.BillingPeriod.TargetYear < targetYear ||
                                (mr.BillingPeriod.TargetYear == targetYear && mr.BillingPeriod.TargetMonth < targetMonth)))
                              ||
                              ((mr.CheckoutRequestId != null || mr.TransferRequestId != null) &&
                               (upperBoundTime == null || mr.RecordedTime <= upperBoundTime.Value))))
                .ToListAsync();

            if (candidates.Count > 0)
            {
                return candidates
                    .OrderByDescending(mr => mr.BillingPeriod != null
                        ? (mr.BillingPeriod.TargetYear * 100 + mr.BillingPeriod.TargetMonth)
                        : (mr.RecordedTime.AddHours(7).Year * 100 + mr.RecordedTime.AddHours(7).Month))
                    .ThenByDescending(mr => mr.RecordedTime)
                    .ThenByDescending(mr => mr.CurrentValue)
                    .ThenByDescending(mr => mr.Id)
                    .First();
            }

            return await _ctx.MeterReadings
                .Include(mr => mr.BillingPeriod)
                .Include(mr => mr.CheckoutRequest).ThenInclude(co => co!.Request).ThenInclude(r => r.Student).ThenInclude(s => s.User)
                .Include(mr => mr.TransferRequest).ThenInclude(bt => bt!.Request).ThenInclude(r => r.Student).ThenInclude(s => s.User)
                .Where(mr => mr.RoomId == roomId &&
                             mr.MeterType == meterType &&
                             (existingPeriodMonthly == null || mr.Id != existingPeriodMonthly.Id))
                .OrderByDescending(mr => mr.RecordedTime)
                .ThenByDescending(mr => mr.Id)
                .FirstOrDefaultAsync();
        }

        public async Task<decimal> GetLatestReadingValueAsync(int roomId, string meterType, int currentBillingPeriodId)
        {
            var period = await _ctx.BillingPeriods.AsNoTracking().FirstOrDefaultAsync(bp => bp.Id == currentBillingPeriodId);
            if (period != null)
            {
                var prior = await GetLatestReadingBeforePeriodAsync(roomId, meterType, period.TargetMonth, period.TargetYear);
                return prior?.CurrentValue ?? 0m;
            }

            var lastReading = await _ctx.MeterReadings
                .Where(mr => mr.RoomId == roomId &&
                             mr.MeterType == meterType &&
                             (mr.BillingPeriodId == null || mr.BillingPeriodId < currentBillingPeriodId))
                .OrderByDescending(mr => mr.RecordedTime)
                .ThenByDescending(mr => mr.Id)
                .FirstOrDefaultAsync();

            return lastReading?.CurrentValue ?? 0m;
        }

        public async Task AddMeterReadingAsync(MeterReading reading)
        {
            await _ctx.MeterReadings.AddAsync(reading);
        }

        public async Task<MeterReading> AddReadingAsync(MeterReading reading)
        {
            await _ctx.MeterReadings.AddAsync(reading);
            await _ctx.SaveChangesAsync();
            return reading;
        }

        public async Task<MeterReading?> GetReadingByIdAsync(int id)
        {
            return await _ctx.MeterReadings
                .Include(mr => mr.Room)
                    .ThenInclude(r => r.Block)
                        .ThenInclude(b => b.Dorm)
                .FirstOrDefaultAsync(mr => mr.Id == id);
        }

        public async Task<MeterReading?> GetByIdAsync(int id) => await GetReadingByIdAsync(id);

        public async Task<Guard?> GetGuardByUserIdAsync(int userId)
        {
            return await _ctx.Guards
                .Include(g => g.Dorm)
                .FirstOrDefaultAsync(g => g.UserId == userId);
        }

        public async Task<int?> GetGuardDormIdAsync(int userId)
        {
            var guard = await _ctx.Guards
                .AsNoTracking()
                .FirstOrDefaultAsync(g => g.UserId == userId);
            return guard?.DormId;
        }

        public async Task<int?> GetValidManagerIdAsync(int userId)
        {
            var exists = await _ctx.Managers.AnyAsync(m => m.UserId == userId);
            if (exists) return userId;
            return await _ctx.Managers.Select(m => (int?)m.UserId).FirstOrDefaultAsync();
        }

        public async Task UpdateReadingAsync(MeterReading reading)
        {
            _ctx.MeterReadings.Update(reading);
            await _ctx.SaveChangesAsync();
        }

        public void DeleteReading(MeterReading reading)
        {
            _ctx.MeterReadings.Remove(reading);
        }

        // ── Import Batches ──────────────────────────────────────
        public async Task AddImportBatchAsync(ImportBatch batch)
        {
            await _ctx.ImportBatches.AddAsync(batch);
            await _ctx.SaveChangesAsync();
        }

        public async Task<List<ImportBatch>> GetImportBatchesAsync(int? billingPeriodId, int? dormId = null)
        {
            var query = _ctx.ImportBatches
                .Include(b => b.BillingPeriod)
                .Include(b => b.Block)
                .Include(b => b.Guard)
                    .ThenInclude(g => g.User)
                .AsQueryable();

            if (billingPeriodId.HasValue)
                query = query.Where(b => b.BillingPeriodId == billingPeriodId.Value);

            if (dormId.HasValue && dormId.Value > 0)
                query = query.Where(b => b.Block != null && b.Block.DormId == dormId.Value);

            return await query.OrderByDescending(b => b.ImportTime).ToListAsync();
        }

        public async Task<ImportBatch?> GetImportBatchByIdAsync(int id)
        {
            return await _ctx.ImportBatches
                .Include(b => b.BillingPeriod)
                .Include(b => b.Block)
                .Include(b => b.Guard)
                    .ThenInclude(g => g.User)
                .FirstOrDefaultAsync(b => b.Id == id);
        }

        // ── Anomalies & Manager Adjust/Confirm ──────────────────
        public async Task AddUsageAnomalyAsync(UsageAnomaly anomaly)
        {
            await _ctx.UsageAnomalies.AddAsync(anomaly);
        }

        public async Task AddAnomalyAsync(UsageAnomaly anomaly)
        {
            await _ctx.UsageAnomalies.AddAsync(anomaly);
            await _ctx.SaveChangesAsync();
        }

        public async Task<List<UsageAnomaly>> GetAnomaliesAsync(int? billingPeriodId, string? status)
        {
            var query = _ctx.UsageAnomalies
                .Include(ua => ua.Reading)
                    .ThenInclude(r => r.Room)
                        .ThenInclude(rm => rm.Block)
                            .ThenInclude(b => b.Dorm)
                .Include(ua => ua.Reading)
                    .ThenInclude(r => r.BillingPeriod)
                        .ThenInclude(bp => bp!.Term)
                .Include(ua => ua.Reading)
                    .ThenInclude(r => r.RecordedBy)
                        .ThenInclude(g => g.User)
                .Include(ua => ua.ResolvedBy)
                    .ThenInclude(m => m!.User)
                .AsQueryable();

            if (billingPeriodId.HasValue)
                query = query.Where(ua => ua.Reading.BillingPeriodId == billingPeriodId.Value);

            if (!string.IsNullOrWhiteSpace(status))
                query = query.Where(ua => ua.Status == status);

            return await query
                .OrderByDescending(ua => ua.Status == "Flagged" ? 1 : 0)
                .ThenByDescending(ua => ua.CreatedTime)
                .ToListAsync();
        }

        public async Task<UsageAnomaly?> GetAnomalyByIdAsync(int id)
        {
            return await _ctx.UsageAnomalies
                .Include(ua => ua.Reading)
                    .ThenInclude(r => r.Room)
                        .ThenInclude(rm => rm.Block)
                            .ThenInclude(b => b.Dorm)
                .Include(ua => ua.Reading)
                    .ThenInclude(r => r.BillingPeriod)
                        .ThenInclude(bp => bp!.Term)
                .Include(ua => ua.Reading)
                    .ThenInclude(r => r.RecordedBy)
                        .ThenInclude(g => g.User)
                .Include(ua => ua.ResolvedBy)
                    .ThenInclude(m => m!.User)
                .FirstOrDefaultAsync(ua => ua.Id == id);
        }

        public async Task<List<UsageAnomaly>> GetActiveAnomaliesByReadingIdAsync(int readingId)
        {
            return await _ctx.UsageAnomalies
                .Where(ua => ua.ReadingId == readingId && ua.Status != "Resolved")
                .ToListAsync();
        }

        public async Task<decimal> GetRoomTermConsumptionBeforePeriodAsync(int roomId, string meterType, int termId, int currentBillingPeriodId)
        {
            var prevReadings = await _ctx.MeterReadings
                .AsNoTracking()
                .Include(m => m.BillingPeriod)
                .Where(m => m.RoomId == roomId
                         && m.MeterType == meterType
                         && m.BillingPeriodId != null
                         && m.BillingPeriodId != currentBillingPeriodId
                         && m.BillingPeriod != null
                         && m.BillingPeriod.TermId == termId
                         && m.CheckoutRequestId == null
                         && m.TransferRequestId == null)
                .ToListAsync();

            return prevReadings.Sum(m => m.Consumption ?? (m.CurrentValue - m.PreviousValue));
        }

        public async Task<RoomSurchargeCalculationResult> CalculateAndPublishRoomSurchargeAsync(int billingPeriodId, int roomId)
        {
            var period = await _ctx.BillingPeriods.FirstOrDefaultAsync(bp => bp.Id == billingPeriodId);
            var room = await _ctx.Rooms.Include(r => r.Block).FirstOrDefaultAsync(r => r.Id == roomId);

            if (period == null || room == null)
            {
                return new RoomSurchargeCalculationResult
                {
                    RoomId = roomId,
                    RoomNumber = room?.RoomNumber ?? string.Empty,
                    Calculated = false
                };
            }

            var readings = await _ctx.MeterReadings
                .Where(m => m.BillingPeriodId == billingPeriodId
                         && m.RoomId == roomId
                         && m.CheckoutRequestId == null
                         && m.TransferRequestId == null)
                .ToListAsync();

            if (!readings.Any())
            {
                return new RoomSurchargeCalculationResult
                {
                    RoomId = roomId,
                    RoomNumber = room.RoomNumber,
                    Calculated = false
                };
            }

            if (readings.Any(m => m.Status == "Flagged"))
            {
                return new RoomSurchargeCalculationResult
                {
                    RoomId = roomId,
                    RoomNumber = room.RoomNumber,
                    Calculated = false,
                    HasFlaggedReadings = true
                };
            }

            var checkedInResidencies = await _ctx.Residencies
                .Include(r => r.Bed)
                .Where(r => r.TermId == period.TermId
                         && r.Bed.RoomId == roomId
                         && (r.Status == "Active" || r.Status == "Completed")
                         && r.CheckInDate != null)
                .ToListAsync();

            if (checkedInResidencies.Count == 0 && room.BlockId > 0)
            {
                var clusterRoomIds = await _ctx.Rooms
                    .Where(r => r.BlockId == room.BlockId)
                    .Select(r => r.Id)
                    .ToListAsync();

                checkedInResidencies = await _ctx.Residencies
                    .Include(r => r.Bed)
                    .Where(r => r.TermId == period.TermId
                             && clusterRoomIds.Contains(r.Bed.RoomId)
                             && (r.Status == "Active" || r.Status == "Completed")
                             && r.CheckInDate != null)
                    .ToListAsync();
            }

            var studentIds = checkedInResidencies.Select(r => r.StudentId).Distinct().ToList();
            int residentCount = studentIds.Count;
            int divisionCount = residentCount > 0 ? residentCount : 1;

            var prices = await _ctx.UtilityPrices.Where(p => p.TermId == period.TermId).ToListAsync();
            decimal elecPrice = prices.FirstOrDefault(p => p.MeterType == "Electricity")?.UnitPrice ?? 2500m;
            decimal waterPrice = prices.FirstOrDefault(p => p.MeterType == "Water")?.UnitPrice ?? 10000m;

            // Kiểm tra xem trong tháng này có bản ghi chốt giữa kỳ (Check-out / BedTransfer) trước lần chốt định kỳ không
            var prevMonthlyTime = await _ctx.MeterReadings
                .Include(m => m.BillingPeriod)
                .Where(m => m.RoomId == roomId
                         && m.CheckoutRequestId == null
                         && m.TransferRequestId == null
                         && m.BillingPeriod != null
                         && (m.BillingPeriod.TargetYear < period.TargetYear
                             || (m.BillingPeriod.TargetYear == period.TargetYear && m.BillingPeriod.TargetMonth < period.TargetMonth)))
                .OrderByDescending(m => m.BillingPeriod!.TargetYear)
                .ThenByDescending(m => m.BillingPeriod!.TargetMonth)
                .Select(m => (DateTime?)m.RecordedTime)
                .FirstOrDefaultAsync();

            var latestMonthlyRecordedTime = readings.Max(m => m.RecordedTime);
            var midMonthHandoverReadings = await _ctx.MeterReadings
                .Include(m => m.CheckoutRequest).ThenInclude(co => co!.Residency)
                .Include(m => m.TransferRequest).ThenInclude(bt => bt!.FromResidency)
                .Where(m => m.RoomId == roomId
                         && (m.CheckoutRequestId != null || m.TransferRequestId != null)
                         && (prevMonthlyTime == null || m.RecordedTime > prevMonthlyTime.Value)
                         && m.RecordedTime <= latestMonthlyRecordedTime)
                .OrderBy(m => m.RecordedTime)
                .ThenBy(m => m.Id)
                .ToListAsync();

            // Lọc chỉ lấy các bản ghi bàn giao thực sự nằm trước mốc chốt cuối tháng (CurrentValue <= PreviousValue của bản ghi tháng)
            midMonthHandoverReadings = midMonthHandoverReadings
                .Where(hm =>
                {
                    var monthlyForType = readings.FirstOrDefault(r => r.MeterType == hm.MeterType);
                    return monthlyForType != null && hm.CurrentValue <= monthlyForType.PreviousValue;
                })
                .ToList();

            decimal totalKwh;
            decimal totalM3;
            decimal elecCost;
            decimal waterCost;
            decimal totalCost;
            decimal sharePerStudent;
            var perStudentPayableMap = new Dictionary<int, decimal>();

            if (midMonthHandoverReadings.Count > 0 && residentCount > 0)
            {
                // Có sinh viên rời giữa tháng -> Chia theo từng chặng công tơ (person-days) cho các SV còn ở lại cuối tháng
                int daysInMonth = DateTime.DaysInMonth(period.TargetYear, period.TargetMonth);
                var monthStart = new DateOnly(period.TargetYear, period.TargetMonth, 1);
                var monthEnd = new DateOnly(period.TargetYear, period.TargetMonth, daysInMonth);

                var allRoomResidenciesInMonth = await _ctx.Residencies
                    .Include(r => r.Bed)
                    .Where(r => r.TermId == period.TermId
                             && r.Bed.RoomId == roomId
                             && (r.Status == "Active" || r.Status == "Ended" || r.Status == "Completed")
                             && r.CheckInDate != null)
                    .ToListAsync();

                var studentElecUsage = studentIds.ToDictionary(id => id, _ => 0m);
                var studentWaterUsage = studentIds.ToDictionary(id => id, _ => 0m);

                foreach (var mType in new[] { "Electricity", "Water" })
                {
                    var segReadings = midMonthHandoverReadings
                        .Where(m => m.MeterType == mType)
                        .Concat(readings.Where(m => m.MeterType == mType))
                        .OrderBy(m => m.RecordedTime)
                        .ThenBy(m => m.Id)
                        .ToList();

                    var segStart = monthStart;
                    for (int idx = 0; idx < segReadings.Count; idx++)
                    {
                        var seg = segReadings[idx];
                        var segCons = Math.Max(0m, seg.Consumption ?? (seg.CurrentValue - seg.PreviousValue));
                        DateOnly segEnd;
                        if (idx == segReadings.Count - 1)
                        {
                            segEnd = monthEnd;
                        }
                        else
                        {
                            var coDate = seg.CheckoutRequest?.Residency?.ActualCheckOutDate
                                      ?? seg.CheckoutRequest?.ExpectedCheckOutDate
                                      ?? seg.TransferRequest?.FromResidency?.ActualCheckOutDate
                                      ?? seg.TransferRequest?.TransferDate
                                      ?? DateOnly.FromDateTime(seg.RecordedTime.AddHours(7));
                            if (coDate < segStart) coDate = segStart;
                            if (coDate > monthEnd) coDate = monthEnd;
                            segEnd = coDate;
                        }

                        var personDays = new Dictionary<int, int>();
                        foreach (var res in allRoomResidenciesInMonth)
                        {
                            var effStart = res.CheckInDate!.Value > segStart ? res.CheckInDate.Value : segStart;
                            var effEnd = res.ActualCheckOutDate.HasValue && res.ActualCheckOutDate.Value < segEnd
                                ? res.ActualCheckOutDate.Value
                                : segEnd;
                            int d = effEnd >= effStart ? (effEnd.DayNumber - effStart.DayNumber + 1) : 0;
                            if (d > 0)
                            {
                                personDays[res.StudentId] = personDays.GetValueOrDefault(res.StudentId, 0) + d;
                            }
                        }

                        int totalPersonDays = personDays.Values.Sum();
                        if (totalPersonDays > 0)
                        {
                            foreach (var sid in studentIds)
                            {
                                if (personDays.TryGetValue(sid, out var d) && d > 0)
                                {
                                    var shareCons = segCons * d / totalPersonDays;
                                    if (mType == "Electricity")
                                        studentElecUsage[sid] += shareCons;
                                    else
                                        studentWaterUsage[sid] += shareCons;
                                }
                            }
                        }
                        else
                        {
                            foreach (var sid in studentIds)
                            {
                                var shareCons = segCons / divisionCount;
                                if (mType == "Electricity")
                                    studentElecUsage[sid] += shareCons;
                                else
                                    studentWaterUsage[sid] += shareCons;
                            }
                        }

                        if (segEnd < monthEnd)
                        {
                            segStart = segEnd.AddDays(1);
                        }
                    }
                }

                totalKwh = midMonthHandoverReadings.Where(m => m.MeterType == "Electricity").Sum(m => m.Consumption ?? (m.CurrentValue - m.PreviousValue))
                         + readings.Where(m => m.MeterType == "Electricity").Sum(m => m.Consumption ?? (m.CurrentValue - m.PreviousValue));
                totalM3 = midMonthHandoverReadings.Where(m => m.MeterType == "Water").Sum(m => m.Consumption ?? (m.CurrentValue - m.PreviousValue))
                        + readings.Where(m => m.MeterType == "Water").Sum(m => m.Consumption ?? (m.CurrentValue - m.PreviousValue));

                elecCost = 0m;
                waterCost = 0m;
                foreach (var sid in studentIds)
                {
                    var res = checkedInResidencies.FirstOrDefault(r => r.StudentId == sid);
                    var effStart = res?.CheckInDate != null && res.CheckInDate.Value > monthStart ? res.CheckInDate.Value : monthStart;
                    var effEnd = res?.ActualCheckOutDate != null && res.ActualCheckOutDate.Value < monthEnd ? res.ActualCheckOutDate.Value : monthEnd;
                    int stayedDays = effEnd >= effStart ? (effEnd.DayNumber - effStart.DayNumber + 1) : daysInMonth;
                    if (stayedDays <= 0) stayedDays = daysInMonth;

                    decimal stuElecQuota = 50m * stayedDays / daysInMonth;
                    decimal stuWaterQuota = 3m * stayedDays / daysInMonth;

                    decimal stuElecCost = Math.Max(0m, studentElecUsage[sid] - stuElecQuota) * elecPrice;
                    decimal stuWaterCost = Math.Max(0m, studentWaterUsage[sid] - stuWaterQuota) * waterPrice;
                    decimal stuTotal = Math.Round(stuElecCost + stuWaterCost, 0, MidpointRounding.AwayFromZero);

                    elecCost += stuElecCost;
                    waterCost += stuWaterCost;
                    perStudentPayableMap[sid] = stuTotal;
                }

                elecCost = Math.Round(elecCost, 0, MidpointRounding.AwayFromZero);
                waterCost = Math.Round(waterCost, 0, MidpointRounding.AwayFromZero);
                totalCost = perStudentPayableMap.Values.Sum();
                sharePerStudent = residentCount > 0 ? Math.Round(totalCost / residentCount, 0, MidpointRounding.AwayFromZero) : 0m;
            }
            else
            {
                totalKwh = readings
                    .Where(m => m.MeterType == "Electricity")
                    .Sum(m => m.Consumption ?? (m.CurrentValue - m.PreviousValue));

                totalM3 = readings
                    .Where(m => m.MeterType == "Water")
                    .Sum(m => m.Consumption ?? (m.CurrentValue - m.PreviousValue));

                decimal overKwh = Math.Max(0m, totalKwh - (50m * divisionCount));
                decimal overM3 = Math.Max(0m, totalM3 - (3m * divisionCount));

                elecCost = overKwh * elecPrice;
                waterCost = overM3 * waterPrice;
                totalCost = elecCost + waterCost;

                sharePerStudent = (residentCount > 0 && totalCost > 0)
                    ? Math.Round(totalCost / residentCount, 0, MidpointRounding.AwayFromZero)
                    : 0m;

                foreach (var sid in studentIds)
                {
                    perStudentPayableMap[sid] = sharePerStudent;
                }
            }

            var bill = await _ctx.UtilityBills
                .FirstOrDefaultAsync(ub => ub.RoomId == roomId && ub.BillingPeriodId == billingPeriodId && ub.Status != "Corrected");

            if (bill == null)
            {
                bill = new UtilityBill
                {
                    RoomId = roomId,
                    BillingPeriodId = billingPeriodId
                };
                await _ctx.UtilityBills.AddAsync(bill);
            }

            bill.TotalKwh = totalKwh;
            bill.TotalM3 = totalM3;
            bill.ElectricityUnitPrice = elecPrice;
            bill.WaterUnitPrice = waterPrice;
            bill.ElectricityCost = elecCost;
            bill.WaterCost = waterCost;
            bill.TotalCost = totalCost;
            bill.NumberOfResidents = residentCount;
            bill.SharePerStudent = sharePerStudent;
            bill.PublishedTime = DateTime.UtcNow;
            bill.Status = "Published";

            await _ctx.SaveChangesAsync();

            var notifiedStudents = new List<int>();
            int invoicesCreated = 0;

            if (residentCount > 0)
            {
                foreach (var studentId in studentIds)
                {
                    var studentReport = await GetStudentEwReportAsync(studentId, period.TermId);
                    if (studentReport == null || studentReport.IsCheckedOut)
                    {
                        // Sinh viên đã Check-out quyết toán qua hóa đơn trả phòng (INV-CO-UTL), hủy hóa đơn định kỳ Unpaid cũ nếu còn sót
                        var stalePeriodicInvoices = await _ctx.Invoices
                            .Where(i => i.StudentId == studentId
                                     && i.TermId == period.TermId
                                     && i.InvoiceType == "Utility"
                                     && i.UtilityBillId != null
                                     && i.HandoverId == null
                                     && i.TransferRequestId == null
                                     && i.DeletedAt == null
                                     && (i.Status == "Unpaid" || i.Status == "Overdue"))
                            .ToListAsync();

                        foreach (var stale in stalePeriodicInvoices)
                        {
                            stale.Status = "Cancelled";
                            stale.CancelReason = "Đã chuyển sang quyết toán tại hóa đơn trả phòng (Check-out).";
                        }
                        continue;
                    }

                    var studentTermPayable = Math.Round(studentReport.PayableUtilityAmount, 0, MidpointRounding.AwayFromZero);

                    // Tìm toàn bộ hóa đơn điện nước định kỳ (UtilityBillId != null) chưa thanh toán trong cùng học kỳ của SV này
                    var openTermUtilInvoices = await _ctx.Invoices
                        .Include(i => i.InvoiceItems)
                        .Where(i => i.StudentId == studentId
                                 && i.TermId == period.TermId
                                 && i.InvoiceType == "Utility"
                                 && i.UtilityBillId != null
                                 && i.HandoverId == null
                                 && i.TransferRequestId == null
                                 && i.DeletedAt == null
                                 && i.Status == "Unpaid")
                        .OrderByDescending(i => i.IssuedTime)
                        .ThenByDescending(i => i.Id)
                        .ToListAsync();

                    if (studentTermPayable <= 0m)
                    {
                        foreach (var oldInv in openTermUtilInvoices)
                        {
                            oldInv.Status = "Cancelled";
                            oldInv.CancelReason = "Tổng tiêu thụ điện nước gộp kỳ hiện nằm trong định mức miễn phí / đã thanh toán đủ.";
                        }
                        continue;
                    }

                    var desiredItems = BuildTermUtilityInvoiceItems(room.RoomNumber, studentReport);
                    var primaryInv = openTermUtilInvoices.FirstOrDefault();

                    // Nếu có nhiều hơn 1 hóa đơn tháng lẻ cũ đang Unpaid -> hủy bớt để chỉ giữ ĐÚNG 1 hóa đơn tổng hợp cả kỳ
                    foreach (var extraInv in openTermUtilInvoices.Skip(1))
                    {
                        extraInv.Status = "Cancelled";
                        extraInv.CancelReason = "Hợp nhất vào hóa đơn điện nước tổng hợp cả học kỳ (4 tháng).";
                    }

                    if (primaryInv == null)
                    {
                        var invNumber = $"INV-UTL-TERM-{period.TermId}-{studentId:000}-{DateTime.UtcNow:MMddHHmmss}";
                        var newInv = new Invoice
                        {
                            StudentId = studentId,
                            TermId = period.TermId,
                            InvoiceNumber = invNumber,
                            InvoiceType = "Utility",
                            UtilityBillId = bill.Id,
                            Amount = studentTermPayable,
                            IssuedTime = DateTime.UtcNow,
                            DueDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(14)),
                            Status = "Unpaid"
                        };
                        await _ctx.Invoices.AddAsync(newInv);
                        foreach (var item in desiredItems)
                        {
                            item.Invoice = newInv;
                            await _ctx.InvoiceItems.AddAsync(item);
                        }
                        invoicesCreated++;
                        notifiedStudents.Add(studentId);
                    }
                    else
                    {
                        bool amountChanged = primaryInv.Amount != studentTermPayable;
                        primaryInv.UtilityBillId = bill.Id;
                        primaryInv.Amount = studentTermPayable;
                        primaryInv.IssuedTime = DateTime.UtcNow;

                        if (primaryInv.InvoiceItems.Count > 0)
                        {
                            _ctx.InvoiceItems.RemoveRange(primaryInv.InvoiceItems);
                        }
                        foreach (var item in desiredItems)
                        {
                            item.InvoiceId = primaryInv.Id;
                            await _ctx.InvoiceItems.AddAsync(item);
                        }

                        if (amountChanged)
                        {
                            notifiedStudents.Add(studentId);
                        }
                    }
                }

                await _ctx.SaveChangesAsync();
            }

            return new RoomSurchargeCalculationResult
            {
                RoomId = roomId,
                RoomNumber = room.RoomNumber,
                Calculated = true,
                HasFlaggedReadings = false,
                TotalCost = totalCost,
                NumberOfResidents = residentCount,
                SharePerStudent = sharePerStudent,
                InvoicesCreated = invoicesCreated,
                NotifiedStudentIds = notifiedStudents
            };
        }

        private static List<InvoiceItem> BuildTermUtilityInvoiceItems(string roomNumber, StudentEwReportDto report)
        {
            static string Trunc(string s) => s.Length > 250 ? s[..250] : s;

            var recordedMonths = report.Rows
                .Select(r => $"{r.TargetMonth}/{r.TargetYear}")
                .Distinct()
                .ToList();
            var monthsLabel = recordedMonths.Count > 0
                ? string.Join(", ", recordedMonths)
                : report.TermName;

            var items = new List<InvoiceItem>();

            if (report.ElectricOverUsagePayment > 0m)
            {
                items.Add(new InvoiceItem
                {
                    Description = Trunc($"[Điện gộp kỳ {report.TermName}] P.{roomNumber} ({monthsLabel}): Dùng {report.TotalElectricUsage:0.##} kWh - Định mức {report.TotalElectricQuota:0.##} kWh = Vượt {report.TotalElectricOverUsage:0.##} kWh"),
                    Quantity = report.TotalElectricOverUsage > 0m ? report.TotalElectricOverUsage : 1m,
                    UnitPrice = report.ElectricUnitPrice,
                    Amount = report.ElectricOverUsagePayment
                });
            }

            if (report.WaterOverUsagePayment > 0m)
            {
                items.Add(new InvoiceItem
                {
                    Description = Trunc($"[Nước gộp kỳ {report.TermName}] P.{roomNumber} ({monthsLabel}): Dùng {report.TotalWaterUsage:0.##} m³ - Định mức {report.TotalWaterQuota:0.##} m³ = Vượt {report.TotalWaterOverUsage:0.##} m³"),
                    Quantity = report.TotalWaterOverUsage > 0m ? report.TotalWaterOverUsage : 1m,
                    UnitPrice = report.WaterUnitPrice,
                    Amount = report.WaterOverUsagePayment
                });
            }

            if (report.PaidUtilityAmountInTerm > 0m && items.Count > 0)
            {
                var deduct = Math.Min(report.PaidUtilityAmountInTerm, items.Sum(x => x.Amount));
                if (deduct > 0m)
                {
                    items.Add(new InvoiceItem
                    {
                        Description = Trunc($"[Khấu trừ] Đã thanh toán hóa đơn điện nước trước đó trong học kỳ {report.TermName}"),
                        Quantity = 1m,
                        UnitPrice = -deduct,
                        Amount = -deduct
                    });
                }
            }

            return items;
        }

        // ── Student EW Usage ────────────────────────────────────
        public async Task<List<StudentTermOptionDto>> GetStudentTermsAsync(int studentUserId)
        {
            var terms = await _ctx.Residencies
                .AsNoTracking()
                .Where(r => r.StudentId == studentUserId && r.Status != "Cancelled")
                .Select(r => new {
                    r.TermId,
                    r.Term.Name,
                    r.Term.AcademicYear,
                    r.Term.StartDate,
                    r.Term.EndDate,
                    r.Status
                })
                .ToListAsync();

            var today = DateOnly.FromDateTime(DateTime.Today);
            return terms
                .GroupBy(t => t.TermId)
                .Select(g => g.OrderByDescending(x => x.Status == "Active" ? 2 : x.Status == "Ended" ? 1 : 0).First())
                .OrderByDescending(t => t.StartDate)
                .Select(t => new StudentTermOptionDto
                {
                    TermId = t.TermId,
                    TermName = t.Name,
                    AcademicYear = t.AcademicYear,
                    IsCurrent = (today >= t.StartDate && today <= t.EndDate) || t.Status == "Active"
                })
                .ToList();
        }

        public async Task<StudentEwReportDto?> GetStudentEwReportAsync(int studentUserId, int? termId)
        {
            var residencyQuery = _ctx.Residencies
                .AsNoTracking()
                .Include(r => r.Term)
                .Include(r => r.Bed)
                    .ThenInclude(b => b.Room)
                        .ThenInclude(rm => rm.Block)
                .Where(r => r.StudentId == studentUserId && r.Status != "Cancelled");

            Residency? studentResidency = null;
            if (termId.HasValue && termId.Value > 0)
            {
                studentResidency = await residencyQuery
                    .OrderByDescending(r => r.Status == "Active" ? 2 : (r.Status == "Ended" || r.Status == "Completed") ? 1 : 0)
                    .ThenByDescending(r => r.Id)
                    .FirstOrDefaultAsync(r => r.TermId == termId.Value);
            }
            else
            {
                studentResidency = await residencyQuery
                    .OrderByDescending(r => r.Status == "Active" ? 2 : (r.Status == "Ended" || r.Status == "Completed") ? 1 : 0)
                    .ThenByDescending(r => r.Term.StartDate)
                    .ThenByDescending(r => r.Id)
                    .FirstOrDefaultAsync();
            }

            if (studentResidency == null || studentResidency.Bed == null || studentResidency.Bed.Room == null)
            {
                return null;
            }

            var targetTermId = studentResidency.TermId;
            var currentRoom = studentResidency.Bed.Room;
            var currentBlock = currentRoom.Block;

            var rawRoomNum = currentRoom.RoomNumber ?? "";
            var baseRoom = rawRoomNum.EndsWith("L", StringComparison.OrdinalIgnoreCase) || rawRoomNum.EndsWith("R", StringComparison.OrdinalIgnoreCase)
                ? rawRoomNum.Substring(0, rawRoomNum.Length - 1)
                : rawRoomNum;

            var studentRoomId = currentRoom.Id;
            var studentRoomNumber = !string.IsNullOrEmpty(rawRoomNum) ? rawRoomNum : baseRoom;

            var clusterRooms = await _ctx.Rooms
                .AsNoTracking()
                .Where(r => r.BlockId == currentBlock.Id)
                .ToListAsync();
            var clusterRoomIds = clusterRooms.Select(r => r.Id).ToList();

            // 1. Lấy TẤT CẢ sinh viên đã từng Check-in ở phòng này trong kỳ (bao gồm cả Active, Ended/Check-out, Completed)
            //    để chia person-days chính xác cho các tháng ở chung, không bị tụt xuống 1 người khi có bạn rời phòng!
            var checkedInResidencies = await _ctx.Residencies
                .AsNoTracking()
                .Include(r => r.Student)
                    .ThenInclude(s => s.User)
                .Where(r => r.TermId == targetTermId
                         && r.Bed.RoomId == studentRoomId
                         && (r.Status == "Active" || r.Status == "Ended" || r.Status == "Completed")
                         && r.CheckInDate != null)
                .ToListAsync();

            if (checkedInResidencies.Count == 0)
            {
                checkedInResidencies = await _ctx.Residencies
                    .AsNoTracking()
                    .Include(r => r.Student)
                        .ThenInclude(s => s.User)
                    .Where(r => r.TermId == targetTermId
                             && clusterRoomIds.Contains(r.Bed.RoomId)
                             && (r.Status == "Active" || r.Status == "Ended" || r.Status == "Completed")
                             && r.CheckInDate != null)
                    .ToListAsync();
            }

            if (studentResidency.CheckInDate != null && checkedInResidencies.All(r => r.Id != studentResidency.Id))
            {
                checkedInResidencies.Add(studentResidency);
            }

            int residentCount = checkedInResidencies.Select(r => r.StudentId).Distinct().Count();
            if (residentCount <= 0) residentCount = 1;

            var roommates = checkedInResidencies
                .GroupBy(r => r.StudentId)
                .Select(g =>
                {
                    var latest = g.OrderByDescending(x => x.Id).First();
                    var name = latest.Student?.User?.FullName ?? $"SV #{latest.StudentId}";
                    var code = latest.Student?.User?.Code ?? "";
                    var label = string.IsNullOrWhiteSpace(code) ? name : $"{name} ({code})";
                    if ((latest.Status == "Ended" || latest.Status == "Completed") && latest.ActualCheckOutDate.HasValue)
                    {
                        label += $" [Check-out {latest.ActualCheckOutDate.Value:dd/MM}]";
                    }
                    return label;
                })
                .ToList();

            // Kiểm tra thông tin đơn Check-out của chính sinh viên này (nếu đã Check-out hoặc đang có biên bản Check-out)
            var myCheckoutReq = await _ctx.Requests
                .AsNoTracking()
                .Include(r => r.CheckoutRequest)
                .Include(r => r.Handover)
                .Where(r => r.StudentId == studentUserId
                         && r.TermId == targetTermId
                         && r.RequestType == "Checkout"
                         && r.Status != "Rejected"
                         && r.Status != "Cancelled"
                         && r.CheckoutRequest != null
                         && r.CheckoutRequest.ResidencyId == studentResidency.Id)
                .OrderByDescending(r => r.Id)
                .FirstOrDefaultAsync();

            bool isCheckedOut = studentResidency.Status == "Ended"
                             || studentResidency.Status == "Completed"
                             || (myCheckoutReq != null && myCheckoutReq.Status == "Completed");

            var termStart = studentResidency.Term?.StartDate ?? new DateOnly(DateTime.Today.Year, 1, 1);
            var termEnd = studentResidency.Term?.EndDate ?? new DateOnly(DateTime.Today.Year, 12, 31);
            var myCheckIn = studentResidency.CheckInDate ?? termStart;
            DateOnly? myCheckOut = studentResidency.ActualCheckOutDate
                ?? (isCheckedOut ? myCheckoutReq?.CheckoutRequest?.ExpectedCheckOutDate : null);

            // 2. Lấy toàn bộ bản ghi chỉ số công tơ của phòng trong học kỳ:
            //    Gồm cả chốt tháng định kỳ (BillingPeriod) VÀ chốt bàn giao giữa kỳ (Check-out / BedTransfer)
            var readings = await _ctx.MeterReadings
                .AsNoTracking()
                .Include(m => m.BillingPeriod)
                .Include(m => m.CheckoutRequest).ThenInclude(co => co!.Residency)
                .Include(m => m.CheckoutRequest).ThenInclude(co => co!.Request)
                .Include(m => m.TransferRequest).ThenInclude(bt => bt!.FromResidency)
                .Include(m => m.TransferRequest).ThenInclude(bt => bt!.Request)
                .Where(m => m.RoomId == studentRoomId
                         && (m.Status == "Recorded" || m.Status == "Resolved")
                         && ((m.BillingPeriod != null && m.BillingPeriod.TermId == targetTermId)
                             || (m.CheckoutRequest != null && m.CheckoutRequest.Request.TermId == targetTermId)
                             || (m.TransferRequest != null && m.TransferRequest.Request.TermId == targetTermId)))
                .OrderBy(m => m.RecordedTime)
                .ThenBy(m => m.Id)
                .ToListAsync();

            if (readings.Count == 0)
            {
                readings = await _ctx.MeterReadings
                    .AsNoTracking()
                    .Include(m => m.BillingPeriod)
                    .Include(m => m.CheckoutRequest).ThenInclude(co => co!.Residency)
                    .Include(m => m.CheckoutRequest).ThenInclude(co => co!.Request)
                    .Include(m => m.TransferRequest).ThenInclude(bt => bt!.FromResidency)
                    .Include(m => m.TransferRequest).ThenInclude(bt => bt!.Request)
                    .Where(m => clusterRoomIds.Contains(m.RoomId)
                             && (m.Status == "Recorded" || m.Status == "Resolved")
                             && ((m.BillingPeriod != null && m.BillingPeriod.TermId == targetTermId)
                                 || (m.CheckoutRequest != null && m.CheckoutRequest.Request.TermId == targetTermId)
                                 || (m.TransferRequest != null && m.TransferRequest.Request.TermId == targetTermId)))
                    .OrderBy(m => m.RecordedTime)
                    .ThenBy(m => m.Id)
                    .ToListAsync();
            }

            var prices = await _ctx.UtilityPrices.AsNoTracking().Where(p => p.TermId == targetTermId).ToListAsync();
            var elecPrice = prices.FirstOrDefault(p => p.MeterType.Contains("Elec") || p.MeterType.Contains("Điện"))?.UnitPrice ?? 2500m;
            var waterPrice = prices.FirstOrDefault(p => p.MeterType.Contains("Water") || p.MeterType.Contains("Nước"))?.UnitPrice ?? 10000m;

            static string NormalizeMeterType(string mt) =>
                (mt.Contains("Elec", StringComparison.OrdinalIgnoreCase) || mt.Contains("Điện", StringComparison.OrdinalIgnoreCase))
                    ? "Electricity"
                    : "Water";

            // Phân bổ từng bản ghi công tơ vào đúng (TargetYear, TargetMonth):
            // - Bản ghi chốt định kỳ lấy theo BillingPeriod (TargetYear, TargetMonth).
            // - Bản ghi bàn giao giữa kỳ (Check-out / BedTransfer) lấy theo ngày trả/chuyển thực tế,
            //   và NẾU tháng trước đã chốt định kỳ (PreviousValue >= CurrentValue của tháng đã chốt) thì BẮT BUỘC sang tháng kế tiếp,
            //   tuyệt đối không cộng dồn nhầm chỉ số giữa tháng 11 vào tháng 10 đã chốt!
            (int Year, int Month) ResolveReadingYearMonth(MeterReading mr, List<MeterReading> sameTypeMonthlyReadings)
            {
                if (mr.BillingPeriod != null && mr.CheckoutRequestId == null && mr.TransferRequestId == null)
                {
                    return (mr.BillingPeriod.TargetYear, mr.BillingPeriod.TargetMonth);
                }

                var refDate = mr.CheckoutRequest?.Residency?.ActualCheckOutDate
                           ?? mr.CheckoutRequest?.ExpectedCheckOutDate
                           ?? mr.TransferRequest?.FromResidency?.ActualCheckOutDate
                           ?? mr.TransferRequest?.TransferDate
                           ?? DateOnly.FromDateTime(mr.RecordedTime.AddHours(7));

                int candY = refDate.Year;
                int candM = refDate.Month;

                var closedBefore = sameTypeMonthlyReadings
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

            var rows = new List<StudentEwMonthlyRowDto>();

            foreach (var rawType in new[] { "Water", "Electricity" })
            {
                var typeReadings = readings
                    .Where(m => NormalizeMeterType(m.MeterType) == rawType)
                    .OrderBy(m => m.RecordedTime)
                    .ThenBy(m => m.Id)
                    .ToList();

                if (typeReadings.Count == 0) continue;

                var monthlyPeriodReadings = typeReadings
                    .Where(m => m.BillingPeriod != null && m.CheckoutRequestId == null && m.TransferRequestId == null)
                    .ToList();

                var myCheckoutReading = myCheckoutReq != null
                    ? typeReadings.FirstOrDefault(m => m.CheckoutRequestId == myCheckoutReq.Id)
                    : null;

                var buckets = typeReadings
                    .Select(m => new { Reading = m, YM = ResolveReadingYearMonth(m, monthlyPeriodReadings) })
                    .GroupBy(x => x.YM)
                    .OrderBy(g => g.Key.Year)
                    .ThenBy(g => g.Key.Month)
                    .ToList();

                foreach (var bucket in buckets)
                {
                    int y = bucket.Key.Year;
                    int m = bucket.Key.Month;
                    int daysInMonth = DateTime.DaysInMonth(y, m);
                    var monthFirst = new DateOnly(y, m, 1);
                    var monthLast = new DateOnly(y, m, daysInMonth);

                    // Nếu sinh viên đã Check-out trước tháng này -> không tính các tháng sau khi đã rời phòng
                    if (isCheckedOut && myCheckOut.HasValue && monthFirst > myCheckOut.Value)
                    {
                        continue;
                    }

                    // Nếu sinh viên mới Check-in sau tháng này -> bỏ qua tháng trước khi vào ở
                    if (myCheckIn > monthLast)
                    {
                        continue;
                    }

                    var bucketReadings = bucket
                        .Select(x => x.Reading)
                        .OrderBy(r => r.PreviousValue)
                        .ThenBy(r => r.RecordedTime)
                        .ThenBy(r => r.Id)
                        .ToList();

                    bool isMyCheckoutMonth = isCheckedOut && myCheckOut.HasValue && myCheckOut.Value.Year == y && myCheckOut.Value.Month == m;
                    if (isMyCheckoutMonth && myCheckoutReading != null)
                    {
                        // Chỉ lấy các chặng công tơ tính đến đúng mốc chốt Check-out của sinh viên này
                        bucketReadings = bucketReadings
                            .Where(r => r.CheckoutRequestId == myCheckoutReq!.Id
                                     || (r.BillingPeriodId == null && r.CurrentValue <= myCheckoutReading.PreviousValue))
                            .ToList();
                    }

                    if (bucketReadings.Count == 0) continue;

                    bool hasPeriodicEndOfMonth = bucketReadings.Any(r => r.BillingPeriodId != null && r.CheckoutRequestId == null && r.TransferRequestId == null);

                    // Khoảng ngày hiệu lực trong tháng của sinh viên để tính định mức theo ngày (prorated)
                    var stayStart = myCheckIn > monthFirst ? myCheckIn : monthFirst;
                    DateOnly stayEnd;
                    if (isCheckedOut && myCheckOut.HasValue && myCheckOut.Value < monthLast)
                    {
                        stayEnd = myCheckOut.Value;
                    }
                    else if (!hasPeriodicEndOfMonth)
                    {
                        // Tháng hiện tại chưa chốt cuối tháng, mới chỉ có bản ghi chốt giữa tháng (khi bạn cùng phòng Check-out/Transfer)
                        var lastSeg = bucketReadings.Last();
                        var cutoffDate = lastSeg.CheckoutRequest?.Residency?.ActualCheckOutDate
                                      ?? lastSeg.CheckoutRequest?.ExpectedCheckOutDate
                                      ?? lastSeg.TransferRequest?.FromResidency?.ActualCheckOutDate
                                      ?? lastSeg.TransferRequest?.TransferDate
                                      ?? DateOnly.FromDateTime(lastSeg.RecordedTime.AddHours(7));
                        if (cutoffDate < stayStart) cutoffDate = stayStart;
                        if (cutoffDate > monthLast) cutoffDate = monthLast;
                        stayEnd = cutoffDate;
                    }
                    else
                    {
                        stayEnd = monthLast;
                    }

                    int stayedDays = stayEnd >= stayStart ? (stayEnd.DayNumber - stayStart.DayNumber + 1) : 0;
                    if (stayedDays <= 0) continue;

                    // Chỉ áp prorate ngày lẻ khi:
                    // 1) Tháng Check-out giữa tháng, HOẶC
                    // 2) Tháng chưa có bản ghi cuối tháng (chỉ mới tạm chốt giữa tháng), HOẶC
                    // 3) Sinh viên vào ở giữa kỳ (sau ngày 10 của tháng đầu học kỳ hoặc tháng khác tháng đầu học kỳ)
                    bool isMidTermCheckIn = myCheckIn > monthFirst && (myCheckIn.Month != termStart.Month || myCheckIn.Day > 10);
                    bool isPartialQuota = (isCheckedOut && myCheckOut.HasValue && myCheckOut.Value < monthLast && isMyCheckoutMonth)
                                       || !hasPeriodicEndOfMonth
                                       || isMidTermCheckIn;

                    bool isElec = rawType == "Electricity";
                    decimal baseQuota = isElec ? 50m : 3m;
                    decimal unitPrice = isElec ? elecPrice : waterPrice;
                    decimal appliedQuota = isPartialQuota
                        ? Math.Round(baseQuota * stayedDays / daysInMonth, 2, MidpointRounding.AwayFromZero)
                        : baseQuota;

                    // Tính tiêu thụ cá nhân theo từng chặng công tơ (person-days)
                    decimal myMonthCons = 0m;
                    decimal roomMonthCons = 0m;
                    int maxSharedResidents = 1;
                    var segStart = monthFirst;

                    for (int idx = 0; idx < bucketReadings.Count; idx++)
                    {
                        var seg = bucketReadings[idx];
                        decimal segCons = Math.Max(0m, seg.Consumption ?? (seg.CurrentValue - seg.PreviousValue));
                        roomMonthCons += segCons;

                        DateOnly segEnd;
                        if (seg.BillingPeriodId != null && seg.CheckoutRequestId == null && seg.TransferRequestId == null)
                        {
                            segEnd = monthLast;
                        }
                        else
                        {
                            var coDate = seg.CheckoutRequest?.Residency?.ActualCheckOutDate
                                      ?? seg.CheckoutRequest?.ExpectedCheckOutDate
                                      ?? seg.TransferRequest?.FromResidency?.ActualCheckOutDate
                                      ?? seg.TransferRequest?.TransferDate
                                      ?? DateOnly.FromDateTime(seg.RecordedTime.AddHours(7));
                            if (coDate < segStart) coDate = segStart;
                            if (coDate > monthLast) coDate = monthLast;
                            segEnd = coDate;
                        }

                        var personDays = new Dictionary<int, int>();
                        foreach (var rStay in checkedInResidencies)
                        {
                            var rIn = rStay.CheckInDate ?? termStart;
                            // Nếu sinh viên vào đầu kỳ (trước ngày 10 tháng mở kỳ) và chặng là chốt cả tháng thì coi như ở từ đầu tháng để chia đều chuẩn
                            if (rIn.Year == termStart.Year && rIn.Month == termStart.Month && rIn.Day <= 10 && rIn > monthFirst && y == termStart.Year && m == termStart.Month)
                            {
                                rIn = monthFirst;
                            }
                            var rOut = rStay.ActualCheckOutDate;

                            var effStart = rIn > segStart ? rIn : segStart;
                            var effEnd = rOut.HasValue && rOut.Value < segEnd ? rOut.Value : segEnd;
                            int d = effEnd >= effStart ? (effEnd.DayNumber - effStart.DayNumber + 1) : 0;
                            if (d > 0)
                            {
                                personDays[rStay.StudentId] = personDays.GetValueOrDefault(rStay.StudentId, 0) + d;
                            }
                        }

                        if (personDays.Count > maxSharedResidents)
                        {
                            maxSharedResidents = personDays.Count;
                        }

                        int totalPersonDays = personDays.Values.Sum();
                        if (totalPersonDays > 0 && personDays.TryGetValue(studentUserId, out var myDays) && myDays > 0)
                        {
                            myMonthCons += segCons * myDays / totalPersonDays;
                        }
                        else if (totalPersonDays == 0 && residentCount > 0)
                        {
                            myMonthCons += segCons / residentCount;
                        }

                        if (segEnd < monthLast)
                        {
                            segStart = segEnd.AddDays(1);
                        }
                    }

                    var yourUsage = Math.Round(myMonthCons, 2, MidpointRounding.AwayFromZero);
                    var yourOverUsage = Math.Round(yourUsage - appliedQuota, 2, MidpointRounding.AwayFromZero);
                    var yourOverPayment = yourOverUsage > 0m ? Math.Round(yourOverUsage * unitPrice, 0, MidpointRounding.AwayFromZero) : 0m;
                    var latestDate = bucketReadings.Max(r => r.RecordedTime);

                    string periodLabel;
                    string note;
                    if (isMyCheckoutMonth)
                    {
                        periodLabel = stayedDays < daysInMonth
                            ? $"{m} - {y} (Check-out {stayStart:dd/MM}–{stayEnd:dd/MM})"
                            : $"{m} - {y} (Check-out)";
                        note = stayedDays < daysInMonth
                            ? $"Chốt trả phòng theo ngày ({stayedDays}/{daysInMonth} ngày · {maxSharedResidents} SV)"
                            : $"Chốt trả phòng cuối tháng ({maxSharedResidents} SV)";
                    }
                    else if (!hasPeriodicEndOfMonth)
                    {
                        periodLabel = $"{m} - {y} (Tạm chốt đến {stayEnd:dd/MM})";
                        note = $"Mốc chốt giữa tháng khi bạn cùng phòng trả/chuyển phòng ({stayedDays}/{daysInMonth} ngày · {maxSharedResidents} SV)";
                    }
                    else if (isPartialQuota)
                    {
                        periodLabel = $"{m} - {y} ({stayStart:dd/MM}–{stayEnd:dd/MM})";
                        note = $"Tính định mức theo ngày ở thực tế ({stayedDays}/{daysInMonth} ngày · {maxSharedResidents} SV)";
                    }
                    else
                    {
                        periodLabel = $"{m} - {y}";
                        note = bucketReadings.Count > 1
                            ? $"Gộp {bucketReadings.Count} chặng công tơ trong tháng (person-days · tối đa {maxSharedResidents} SV)"
                            : $"Chốt định kỳ ({maxSharedResidents} SV)";
                    }

                    rows.Add(new StudentEwMonthlyRowDto
                    {
                        Block = studentRoomNumber,
                        RoomNumber = studentRoomNumber,
                        MonthYear = $"{m} - {y}",
                        PeriodLabel = periodLabel,
                        TargetMonth = m,
                        TargetYear = y,
                        RecordDate = latestDate,
                        Type = isElec ? "Điện" : "Nước",
                        RawType = rawType,
                        StartReading = bucketReadings.First().PreviousValue,
                        EndReading = bucketReadings.Last().CurrentValue,
                        RoomTotalUsage = Math.Round(roomMonthCons, 2, MidpointRounding.AwayFromZero),
                        YourUsage = yourUsage,
                        QuotaMonthly = appliedQuota,
                        YourOverUsage = yourOverUsage,
                        UnitPrice = unitPrice,
                        YourOverUsagePayment = yourOverPayment,
                        StayedDays = stayedDays,
                        DaysInMonth = daysInMonth,
                        SharedResidentCount = maxSharedResidents,
                        IsCheckoutCutoff = isMyCheckoutMonth,
                        IsPartialMonth = isPartialQuota,
                        Note = note
                    });
                }
            }

            rows = rows
                .OrderBy(r => r.TargetYear)
                .ThenBy(r => r.TargetMonth)
                .ThenBy(r => r.RawType == "Water" ? 0 : 1)
                .ToList();

            var elecRows = rows.Where(r => r.RawType == "Electricity").ToList();
            var waterRows = rows.Where(r => r.RawType == "Water").ToList();

            var totalElecUsage = Math.Round(elecRows.Sum(r => r.YourUsage), 2, MidpointRounding.AwayFromZero);
            var totalElecQuota = Math.Round(elecRows.Sum(r => r.QuotaMonthly), 2, MidpointRounding.AwayFromZero);
            var totalElecOverUsage = Math.Max(0m, Math.Round(totalElecUsage - totalElecQuota, 2, MidpointRounding.AwayFromZero));

            var totalWaterUsage = Math.Round(waterRows.Sum(r => r.YourUsage), 2, MidpointRounding.AwayFromZero);
            var totalWaterQuota = Math.Round(waterRows.Sum(r => r.QuotaMonthly), 2, MidpointRounding.AwayFromZero);
            var totalWaterOverUsage = Math.Max(0m, Math.Round(totalWaterUsage - totalWaterQuota, 2, MidpointRounding.AwayFromZero));

            decimal elecPayment = totalElecOverUsage > 0m
                ? Math.Round(totalElecOverUsage * elecPrice, 0, MidpointRounding.AwayFromZero)
                : 0m;
            decimal waterPayment = totalWaterOverUsage > 0m
                ? Math.Round(totalWaterOverUsage * waterPrice, 0, MidpointRounding.AwayFromZero)
                : 0m;

            decimal grossSurcharge = elecPayment + waterPayment;

            decimal paidUtilityInTerm = await _ctx.Invoices
                .AsNoTracking()
                .Where(i => i.StudentId == studentUserId
                         && i.TermId == targetTermId
                         && i.InvoiceType == "Utility"
                         && i.Status == "Paid"
                         && i.DeletedAt == null)
                .SumAsync(i => (decimal?)i.Amount) ?? 0m;

            decimal payableUtility = Math.Max(0m, grossSurcharge - paidUtilityInTerm);

            return new StudentEwReportDto
            {
                TermId = targetTermId,
                TermName = studentResidency.Term?.Name ?? "",
                AcademicYear = studentResidency.Term?.AcademicYear ?? "",
                BlockId = currentBlock.Id,
                BlockCode = currentBlock.Code,
                BlockName = currentBlock.Name,
                RoomNumber = baseRoom,
                NumberOfCheckedInResidents = residentCount,
                Roommates = roommates,
                ResidencyStatus = studentResidency.Status,
                IsCheckedOut = isCheckedOut,
                CheckInDate = studentResidency.CheckInDate,
                ActualCheckOutDate = myCheckOut,
                CheckoutRequestId = myCheckoutReq?.Id,
                CheckoutHandoverId = myCheckoutReq?.Handover?.Id,
                Rows = rows,
                TotalElectricUsage = totalElecUsage,
                ElectricQuota = 50m,
                TotalElectricQuota = totalElecQuota,
                TotalElectricOverUsage = totalElecOverUsage,
                ElectricUnitPrice = elecPrice,
                ElectricOverUsagePayment = elecPayment,
                TotalWaterUsage = totalWaterUsage,
                WaterQuota = 3m,
                TotalWaterQuota = totalWaterQuota,
                TotalWaterOverUsage = totalWaterOverUsage,
                WaterUnitPrice = waterPrice,
                WaterOverUsagePayment = waterPayment,
                GrossTermSurchargeAmount = grossSurcharge,
                PaidUtilityAmountInTerm = paidUtilityInTerm,
                PayableUtilityAmount = payableUtility
            };
        }

        public async Task SaveChangesAsync()
        {
            await _ctx.SaveChangesAsync();
        }
    }
}
