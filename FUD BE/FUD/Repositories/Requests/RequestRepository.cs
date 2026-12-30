using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using FUD.Models;
using FUD.Repositories.Interfaces.Requests;

namespace FUD.Repositories.Requests
{
    public class RequestRepository : IRequestRepository
    {
        private readonly FudContext _context;

        public RequestRepository(FudContext context)
        {
            _context = context;
        }

        public async Task<List<Request>> GetAllRequestsAsync(string? requestType = null, string? status = null)
        {
            var query = _context.Requests
                .AsNoTracking()
                .Include(r => r.Student).ThenInclude(s => s.User)
                .Include(r => r.ProcessedBy).ThenInclude(m => m!.User)
                .AsQueryable();

            if (!string.IsNullOrWhiteSpace(requestType))
            {
                query = query.Where(r => r.RequestType == requestType);
            }

            if (!string.IsNullOrWhiteSpace(status))
            {
                query = query.Where(r => r.Status == status);
            }

            var requests = await query
                .OrderByDescending(r => r.CreatedTime)
                .ToListAsync();

            await HydrateRequestsDetailsAsync(requests, includeStudentRoom: true);
            return requests;
        }

        public async Task<List<Request>> GetStudentRequestsAsync(int studentId)
        {
            var requests = await _context.Requests
                .AsNoTracking()
                .Include(r => r.Student).ThenInclude(s => s.User)
                .Include(r => r.ProcessedBy).ThenInclude(m => m!.User)
                .Where(r => r.StudentId == studentId)
                .OrderByDescending(r => r.CreatedTime)
                .ToListAsync();

            await HydrateRequestsDetailsAsync(requests, includeStudentRoom: false);
            return requests;
        }

        public async Task<Request?> GetRequestByIdAsync(int id)
        {
            var req = await _context.Requests
                .Include(r => r.Student).ThenInclude(s => s.User)
                .Include(r => r.ProcessedBy).ThenInclude(m => m!.User)
                .FirstOrDefaultAsync(r => r.Id == id);

            if (req == null)
            {
                return null;
            }

            if (string.Equals(req.RequestType, "Complaint", System.StringComparison.OrdinalIgnoreCase))
            {
                await _context.Entry(req)
                    .Reference(r => r.ComplaintRequest)
                    .Query()
                    .Include(c => c.ComplaintEvidences)
                    .Include(c => c.Violation).ThenInclude(v => v!.ViolationType)
                    .LoadAsync();
            }
            else if (string.Equals(req.RequestType, "BedTransfer", System.StringComparison.OrdinalIgnoreCase))
            {
                await _context.Entry(req)
                    .Reference(r => r.Term)
                    .Query()
                    .Include(t => t.UtilityPrices)
                    .LoadAsync();

                await _context.Entry(req)
                    .Reference(r => r.BedTransferRequest)
                    .Query()
                    .AsSplitQuery()
                    .Include(bt => bt.FromResidency)
                    .Include(bt => bt.FromBed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Block).ThenInclude(bl => bl.Dorm)
                    .Include(bt => bt.FromBed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Beds).ThenInclude(bd => bd.Residencies.Where(res => res.TermId == req.TermId))
                    .Include(bt => bt.ToBed).ThenInclude(b => b.Room).ThenInclude(rm => rm.RoomType)
                    .Include(bt => bt.ToBed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Block).ThenInclude(bl => bl.Dorm)
                    .Include(bt => bt.AssignedGuard).ThenInclude(g => g!.User)
                    .Include(bt => bt.MeterReadings)
                    .Include(bt => bt.Invoices)
                    .LoadAsync();

                await _context.Entry(req)
                    .Reference(r => r.Handover)
                    .Query()
                    .AsSplitQuery()
                    .Include(h => h.Guard).ThenInclude(g => g.User)
                    .Include(h => h.HandoverItems).ThenInclude(hi => hi.Equipment).ThenInclude(eq => eq.Catalog)
                    .Include(h => h.HandoverItems).ThenInclude(hi => hi.HandoverPhotos)
                    .Include(h => h.Invoices)
                    .LoadAsync();
            }
            else if (string.Equals(req.RequestType, "Checkout", System.StringComparison.OrdinalIgnoreCase))
            {
                await _context.Entry(req)
                    .Reference(r => r.Term)
                    .Query()
                    .Include(t => t.UtilityPrices)
                    .LoadAsync();

                await _context.Entry(req)
                    .Reference(r => r.CheckoutRequest)
                    .Query()
                    .AsSplitQuery()
                    .Include(co => co.Residency).ThenInclude(res => res.Bed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Block).ThenInclude(bl => bl.Dorm)
                    .Include(co => co.Residency).ThenInclude(res => res.Bed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Beds).ThenInclude(bd => bd.Residencies.Where(res => res.TermId == req.TermId))
                    .Include(co => co.AssignedGuard).ThenInclude(g => g!.User)
                    .Include(co => co.MeterReadings)
                    .LoadAsync();

                await _context.Entry(req)
                    .Reference(r => r.Handover)
                    .Query()
                    .AsSplitQuery()
                    .Include(h => h.Guard).ThenInclude(g => g.User)
                    .Include(h => h.HandoverItems).ThenInclude(hi => hi.Equipment).ThenInclude(eq => eq.Catalog)
                    .Include(h => h.HandoverItems).ThenInclude(hi => hi.HandoverPhotos)
                    .Include(h => h.Invoices).ThenInclude(inv => inv.InvoiceItems)
                    .LoadAsync();
            }
            else
            {
                await _context.Entry(req)
                    .Reference(r => r.Term)
                    .LoadAsync();
            }

            return req;
        }

        private async Task HydrateRequestsDetailsAsync(List<Request> requests, bool includeStudentRoom)
        {
            if (requests.Count == 0)
            {
                return;
            }

            if (includeStudentRoom)
            {
                await HydrateStudentRoomsAsync(requests);
            }

            var complaintIds = requests
                .Where(r => string.Equals(r.RequestType, "Complaint", System.StringComparison.OrdinalIgnoreCase))
                .Select(r => r.Id)
                .ToList();

            var bedTransferIds = requests
                .Where(r => string.Equals(r.RequestType, "BedTransfer", System.StringComparison.OrdinalIgnoreCase))
                .Select(r => r.Id)
                .ToList();

            var checkoutIds = requests
                .Where(r => string.Equals(r.RequestType, "Checkout", System.StringComparison.OrdinalIgnoreCase))
                .Select(r => r.Id)
                .ToList();

            if (complaintIds.Count > 0)
            {
                await HydrateComplaintsAsync(requests, complaintIds);
            }

            var handoverRequestIds = new List<int>(bedTransferIds.Count + checkoutIds.Count);
            if (bedTransferIds.Count > 0)
            {
                await HydrateBedTransfersAsync(requests, bedTransferIds);
                handoverRequestIds.AddRange(bedTransferIds);
            }

            if (checkoutIds.Count > 0)
            {
                await HydrateCheckoutsAsync(requests, checkoutIds);
                handoverRequestIds.AddRange(checkoutIds);
            }

            if (handoverRequestIds.Count > 0)
            {
                await HydrateTermsWithUtilityPricesAsync(requests, handoverRequestIds);
                await HydrateRoomTermResidenciesAsync(requests);
                await HydrateHandoversAsync(requests, handoverRequestIds);
            }
        }

        private async Task HydrateStudentRoomsAsync(List<Request> requests)
        {
            var studentIds = requests
                .Select(r => r.StudentId)
                .Distinct()
                .ToList();

            if (studentIds.Count == 0)
            {
                return;
            }

            var rows = await _context.Residencies
                .AsNoTracking()
                .Where(res => studentIds.Contains(res.StudentId))
                .OrderByDescending(res => res.Status == "Active")
                .ThenByDescending(res => res.Id)
                .Select(res => new
                {
                    res.StudentId,
                    RoomNumber = res.Bed.Room.RoomNumber,
                    BlockName = res.Bed.Room.Block.Name
                })
                .ToListAsync();

            var roomByStudent = rows
                .GroupBy(x => x.StudentId)
                .ToDictionary(g => g.Key, g => g.First());

            foreach (var req in requests)
            {
                if (req.Student != null && roomByStudent.TryGetValue(req.StudentId, out var info))
                {
                    req.Student.Residencies = new List<Residency>
                    {
                        new Residency
                        {
                            StudentId = req.StudentId,
                            Bed = new Bed
                            {
                                Room = new Room
                                {
                                    RoomNumber = info.RoomNumber,
                                    Block = new Block { Name = info.BlockName }
                                }
                            }
                        }
                    };
                }
            }
        }

        private async Task HydrateComplaintsAsync(List<Request> requests, List<int> complaintIds)
        {
            var complaints = await _context.ComplaintRequests
                .AsNoTracking()
                .Include(c => c.ComplaintEvidences)
                .Include(c => c.Violation).ThenInclude(v => v!.ViolationType)
                .Where(c => complaintIds.Contains(c.RequestId))
                .ToDictionaryAsync(c => c.RequestId);

            foreach (var req in requests)
            {
                if (complaints.TryGetValue(req.Id, out var complaint))
                {
                    req.ComplaintRequest = complaint;
                }
            }
        }

        private async Task HydrateBedTransfersAsync(List<Request> requests, List<int> bedTransferIds)
        {
            var bedTransfers = await _context.BedTransferRequests
                .AsNoTracking()
                .AsSplitQuery()
                .Include(bt => bt.FromResidency)
                .Include(bt => bt.FromBed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Block).ThenInclude(bl => bl.Dorm)
                .Include(bt => bt.ToBed).ThenInclude(b => b.Room).ThenInclude(rm => rm.RoomType)
                .Include(bt => bt.ToBed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Block).ThenInclude(bl => bl.Dorm)
                .Include(bt => bt.AssignedGuard).ThenInclude(g => g!.User)
                .Include(bt => bt.MeterReadings)
                .Include(bt => bt.Invoices)
                .Where(bt => bedTransferIds.Contains(bt.RequestId))
                .ToDictionaryAsync(bt => bt.RequestId);

            foreach (var req in requests)
            {
                if (bedTransfers.TryGetValue(req.Id, out var bt))
                {
                    req.BedTransferRequest = bt;
                }
            }
        }

        private async Task HydrateCheckoutsAsync(List<Request> requests, List<int> checkoutIds)
        {
            var checkouts = await _context.CheckoutRequests
                .AsNoTracking()
                .Include(co => co.Residency).ThenInclude(res => res.Bed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Block).ThenInclude(bl => bl.Dorm)
                .Include(co => co.AssignedGuard).ThenInclude(g => g!.User)
                .Include(co => co.MeterReadings)
                .Where(co => checkoutIds.Contains(co.RequestId))
                .ToDictionaryAsync(co => co.RequestId);

            foreach (var req in requests)
            {
                if (checkouts.TryGetValue(req.Id, out var co))
                {
                    req.CheckoutRequest = co;
                }
            }
        }

        private async Task HydrateTermsWithUtilityPricesAsync(List<Request> requests, List<int> targetRequestIds)
        {
            var targetSet = targetRequestIds.ToHashSet();
            var termIds = requests
                .Where(r => targetSet.Contains(r.Id))
                .Select(r => r.TermId)
                .Distinct()
                .ToList();

            if (termIds.Count == 0)
            {
                return;
            }

            var terms = await _context.Terms
                .AsNoTracking()
                .Include(t => t.UtilityPrices)
                .Where(t => termIds.Contains(t.Id))
                .ToDictionaryAsync(t => t.Id);

            foreach (var req in requests)
            {
                if (targetSet.Contains(req.Id) && terms.TryGetValue(req.TermId, out var term))
                {
                    req.Term = term;
                }
            }
        }

        private async Task HydrateRoomTermResidenciesAsync(List<Request> requests)
        {
            var roomIds = new HashSet<int>();
            var termIds = new HashSet<int>();

            foreach (var req in requests)
            {
                if (req.BedTransferRequest?.FromBed != null)
                {
                    roomIds.Add(req.BedTransferRequest.FromBed.RoomId);
                    termIds.Add(req.TermId);
                }

                if (req.CheckoutRequest?.Residency?.Bed != null)
                {
                    roomIds.Add(req.CheckoutRequest.Residency.Bed.RoomId);
                    termIds.Add(req.TermId);
                }
            }

            if (roomIds.Count == 0 || termIds.Count == 0)
            {
                return;
            }

            var rows = await _context.Residencies
                .AsNoTracking()
                .Where(res => termIds.Contains(res.TermId) && roomIds.Contains(res.Bed.RoomId))
                .Select(res => new
                {
                    res.Id,
                    res.TermId,
                    res.Status,
                    res.BedId,
                    RoomId = res.Bed.RoomId
                })
                .ToListAsync();

            var bedsByRoom = rows
                .GroupBy(x => x.RoomId)
                .ToDictionary(
                    g => g.Key,
                    g => (ICollection<Bed>)g
                        .GroupBy(x => x.BedId)
                        .Select(bg => new Bed
                        {
                            Id = bg.Key,
                            RoomId = g.Key,
                            Residencies = bg.Select(r => new Residency
                            {
                                Id = r.Id,
                                TermId = r.TermId,
                                Status = r.Status,
                                BedId = r.BedId
                            }).ToList()
                        })
                        .ToList());

            foreach (var req in requests)
            {
                var btRoom = req.BedTransferRequest?.FromBed?.Room;
                if (btRoom != null && bedsByRoom.TryGetValue(btRoom.Id, out var btBeds))
                {
                    btRoom.Beds = btBeds;
                }

                var coRoom = req.CheckoutRequest?.Residency?.Bed?.Room;
                if (coRoom != null && bedsByRoom.TryGetValue(coRoom.Id, out var coBeds))
                {
                    coRoom.Beds = coBeds;
                }
            }
        }

        private async Task HydrateHandoversAsync(List<Request> requests, List<int> requestIds)
        {
            var handovers = await _context.Handovers
                .AsNoTracking()
                .AsSplitQuery()
                .Include(h => h.Guard).ThenInclude(g => g.User)
                .Include(h => h.HandoverItems).ThenInclude(hi => hi.Equipment).ThenInclude(eq => eq.Catalog)
                .Include(h => h.HandoverItems).ThenInclude(hi => hi.HandoverPhotos)
                .Include(h => h.Invoices)
                .Where(h => h.RequestId.HasValue && requestIds.Contains(h.RequestId.Value))
                .ToListAsync();

            var handoverByRequest = handovers
                .Where(h => h.RequestId.HasValue)
                .GroupBy(h => h.RequestId!.Value)
                .ToDictionary(g => g.Key, g => g.First());

            foreach (var req in requests)
            {
                if (handoverByRequest.TryGetValue(req.Id, out var handover))
                {
                    req.Handover = handover;
                }
            }
        }

        public async Task<Request> CreateRequestAsync(Request request)
        {
            await _context.Requests.AddAsync(request);
            await _context.SaveChangesAsync();
            return request;
        }

        public async Task UpdateRequestAsync(Request request)
        {
            _context.Requests.Update(request);
            await _context.SaveChangesAsync();
        }

        public async Task<ComplaintRequest> AddComplaintRequestAsync(ComplaintRequest complaintRequest, IEnumerable<ComplaintEvidence> evidences)
        {
            await _context.ComplaintRequests.AddAsync(complaintRequest);
            if (evidences != null && evidences.Any())
            {
                await _context.ComplaintEvidences.AddRangeAsync(evidences);
            }
            await _context.SaveChangesAsync();
            return complaintRequest;
        }

        public async Task<Term?> GetCurrentActiveTermAsync()
        {
            return await _context.Terms
                .OrderByDescending(t => t.StartDate)
                .FirstOrDefaultAsync();
        }

        public async Task<User?> GetUserByIdAsync(int userId)
        {
            return await _context.Users.FirstOrDefaultAsync(u => u.Id == userId);
        }

        public async Task UpdateUserAsync(User user)
        {
            _context.Users.Update(user);
            await _context.SaveChangesAsync();
        }

        public async Task<Residency?> GetStudentActiveResidencyAsync(int studentId)
        {
            return await _context.Residencies
                .AsNoTracking()
                .Include(r => r.Term)
                .Include(r => r.Bed).ThenInclude(b => b.Room).ThenInclude(rm => rm.RoomType)
                .Include(r => r.Bed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Block).ThenInclude(bl => bl.Dorm)
                .Where(r => r.StudentId == studentId && r.Status == "Active")
                .OrderByDescending(r => r.Term.StartDate)
                .FirstOrDefaultAsync();
        }

        public async Task<bool> HasOverdueInvoicesAsync(int studentId)
        {
            return await _context.Invoices
                .AsNoTracking()
                .AnyAsync(i => i.StudentId == studentId && i.Status == "Overdue");
        }

        public async Task<bool> HasPendingBedTransferAsync(int studentId, int termId)
        {
            return await _context.Requests
                .AsNoTracking()
                .AnyAsync(r => r.StudentId == studentId
                            && r.TermId == termId
                            && r.RequestType == "BedTransfer"
                            && (r.Status == "Pending" || r.Status == "Approved"));
        }

        public async Task<List<Bed>> GetAvailableBedsForTransferAsync(string studentGender, int currentBedId, int termId)
        {
            return await _context.Beds
                .AsNoTracking()
                .Include(b => b.Room).ThenInclude(rm => rm.RoomType)
                .Include(b => b.Room).ThenInclude(rm => rm.Block).ThenInclude(bl => bl.Dorm)
                .Where(b => b.Id != currentBedId
                         && b.Status == "Free"
                         && b.Room.Status == "Active"
                         && b.Room.Block.Status == "Active"
                         && b.Room.Block.Dorm.Status == "Active"
                         && b.Room.Block.GenderType == studentGender
                         && !_context.Residencies.Any(res => res.BedId == b.Id
                                                          && res.TermId == termId
                                                          && (res.Status == "Reserved" || res.Status == "Active"))
                         && !_context.BedTransferRequests.Any(bt => bt.ToBedId == b.Id
                                                                 && bt.Request.TermId == termId
                                                                 && (bt.Request.Status == "Pending" || bt.Request.Status == "Approved")))
                .OrderBy(b => b.Room.Block.Dorm.Code)
                .ThenBy(b => b.Room.Block.Code)
                .ThenBy(b => b.Room.RoomNumber)
                .ThenBy(b => b.BedCode)
                .ToListAsync();
        }

        public async Task<Bed?> GetBedWithLocationByIdAsync(int bedId)
        {
            return await _context.Beds
                .AsNoTracking()
                .Include(b => b.Room).ThenInclude(rm => rm.RoomType)
                .Include(b => b.Room).ThenInclude(rm => rm.Block).ThenInclude(bl => bl.Dorm)
                .FirstOrDefaultAsync(b => b.Id == bedId);
        }

        public async Task<bool> IsBedAvailableForTransferAsync(int bedId, int termId)
        {
            var hasResidency = await _context.Residencies
                .AsNoTracking()
                .AnyAsync(res => res.BedId == bedId
                              && res.TermId == termId
                              && (res.Status == "Reserved" || res.Status == "Active"));

            if (hasResidency) return false;

            var hasPendingTransfer = await _context.BedTransferRequests
                .AsNoTracking()
                .AnyAsync(bt => bt.ToBedId == bedId
                             && bt.Request.TermId == termId
                             && (bt.Request.Status == "Pending" || bt.Request.Status == "Approved"));

            return !hasPendingTransfer;
        }

        public async Task<Dictionary<(int DormId, int RoomTypeId), decimal>> GetPublishedRoomPricesAsync(int termId)
        {
            var priceItems = await _context.PriceItems
                .AsNoTracking()
                .Where(pi => pi.PriceList.TermId == termId && pi.PriceList.Status == "Published")
                .Select(pi => new { pi.DormId, pi.RoomTypeId, pi.UnitPrice })
                .ToListAsync();

            return priceItems.ToDictionary(x => (x.DormId, x.RoomTypeId), x => x.UnitPrice);
        }

        public async Task<Request> CreateBedTransferRequestAsync(Request request, BedTransferRequest transferRequest, RequestLog log)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var toBed = await _context.Beds.FirstOrDefaultAsync(b => b.Id == transferRequest.ToBedId);
                if (toBed == null || toBed.Status != "Free")
                {
                    throw new System.InvalidOperationException("Giường đích hiện không ở trạng thái trống (Free).");
                }

                toBed.Status = "Pending Transfer";

                await _context.Requests.AddAsync(request);
                await _context.SaveChangesAsync();

                transferRequest.RequestId = request.Id;
                await _context.BedTransferRequests.AddAsync(transferRequest);

                log.RequestId = request.Id;
                await _context.RequestLogs.AddAsync(log);

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                return request;
            }
            catch
            {
                await transaction.RollbackAsync();
                throw;
            }
        }

        public async Task<List<Guard>> GetGuardsAsync(int? dormId = null)
        {
            var query = _context.Guards
                .AsNoTracking()
                .Include(g => g.User)
                .Include(g => g.Dorm)
                .Where(g => g.User.AccountStatus == "Active" && g.User.DeletedAt == null);

            if (dormId.HasValue && dormId.Value > 0)
            {
                query = query.Where(g => g.DormId == dormId.Value);
            }

            return await query
                .OrderBy(g => g.Dorm.Name)
                .ThenBy(g => g.User.FullName)
                .ToListAsync();
        }

        public async Task<Guard?> GetGuardByUserIdAsync(int guardUserId)
        {
            return await _context.Guards
                .AsNoTracking()
                .Include(g => g.User)
                .Include(g => g.Dorm)
                .FirstOrDefaultAsync(g => g.UserId == guardUserId && g.User.AccountStatus == "Active" && g.User.DeletedAt == null);
        }

        public async Task<decimal> GetStudentPaidRoomAmountAsync(int studentId, int termId)
        {
            return await _context.Invoices
                .AsNoTracking()
                .Where(i => i.StudentId == studentId
                         && i.TermId == termId
                         && i.Status == "Paid"
                         && (i.InvoiceType == "Booking" || i.InvoiceType == "BedTransfer"))
                .SumAsync(i => (decimal?)i.Amount) ?? 0m;
        }

        public async Task<Dictionary<string, decimal>> GetUtilityPricesByTermAsync(int termId)
        {
            var prices = await _context.UtilityPrices
                .AsNoTracking()
                .Where(u => u.TermId == termId)
                .ToListAsync();

            return prices
                .GroupBy(u => u.MeterType)
                .ToDictionary(g => g.Key, g => g.First().UnitPrice);
        }

        public async Task<Dictionary<string, decimal>> GetLatestRoomMeterReadingsAsync(int roomId)
        {
            var result = new Dictionary<string, decimal>
            {
                ["Electricity"] = 0m,
                ["Water"] = 0m
            };

            var roomReadings = await _context.MeterReadings
                .AsNoTracking()
                .Where(m => m.RoomId == roomId && (m.MeterType == "Electricity" || m.MeterType == "Water"))
                .Select(m => new
                {
                    m.Id,
                    m.MeterType,
                    m.CurrentValue,
                    m.RecordedTime,
                    TargetYear = m.BillingPeriod != null ? (int?)m.BillingPeriod.TargetYear : null,
                    TargetMonth = m.BillingPeriod != null ? (int?)m.BillingPeriod.TargetMonth : null
                })
                .ToListAsync();

            foreach (var meterType in new[] { "Electricity", "Water" })
            {
                var latest = roomReadings
                    .Where(m => m.MeterType == meterType)
                    .OrderByDescending(m => m.TargetYear.HasValue && m.TargetMonth.HasValue
                        ? (m.TargetYear.Value * 100 + m.TargetMonth.Value)
                        : (m.RecordedTime.AddHours(7).Year * 100 + m.RecordedTime.AddHours(7).Month))
                    .ThenByDescending(m => m.CurrentValue)
                    .ThenByDescending(m => m.RecordedTime)
                    .ThenByDescending(m => m.Id)
                    .FirstOrDefault();

                if (latest != null)
                {
                    result[meterType] = latest.CurrentValue;
                }
            }

            return result;
        }

        public async Task<List<MeterReading>> GetRoomMidMonthReadingsAsync(int roomId)
        {
            return await _context.MeterReadings
                .AsNoTracking()
                .Where(m => m.RoomId == roomId
                         && m.BillingPeriodId == null
                         && (m.TransferRequestId != null || m.CheckoutRequestId != null)
                         && (m.MeterType == "Electricity" || m.MeterType == "Water"))
                .OrderBy(m => m.RecordedTime)
                .ThenBy(m => m.Id)
                .ToListAsync();
        }

        public async Task<int> GetActiveRoomResidentCountAsync(int roomId, int termId)
        {
            var count = await _context.Residencies
                .AsNoTracking()
                .CountAsync(r => r.Bed.RoomId == roomId && r.TermId == termId && r.Status == "Active");
            return count > 0 ? count : 1;
        }

        public async Task<List<Equipment>> GetRoomAndBedEquipmentsAsync(int roomId, int bedId)
        {
            return await _context.Equipments
                .AsNoTracking()
                .Include(e => e.Catalog)
                .Where(e => e.RoomId == roomId && (e.BedId == null || e.BedId == bedId))
                .OrderBy(e => e.BedId.HasValue ? 1 : 0)
                .ThenBy(e => e.Catalog.Category)
                .ThenBy(e => e.AssetCode)
                .ToListAsync();
        }

        private async Task EnsureManagerExistsAsync(int managerId)
        {
            var exists = await _context.Managers.AsNoTracking().AnyAsync(m => m.UserId == managerId);
            if (!exists)
            {
                throw new System.InvalidOperationException("Tài khoản người xử lý chưa có hồ sơ Quản lý (Manager) trong hệ thống.");
            }
        }

        private void MarkModifiedIfDetached<TEntity>(TEntity entity) where TEntity : class
        {
            var entry = _context.Entry(entity);
            if (entry.State == EntityState.Detached)
            {
                _context.Attach(entity);
                entry.State = EntityState.Modified;
            }
        }

        public async Task ApproveBedTransferStep1Async(
            Request request,
            BedTransferRequest transferRequest,
            RequestLog log,
            List<Notification> notifications)
        {
            await EnsureManagerExistsAsync(request.ProcessedById ?? 0);
            await using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                MarkModifiedIfDetached(request);
                MarkModifiedIfDetached(transferRequest);
                await _context.RequestLogs.AddAsync(log);
                if (notifications.Count > 0)
                {
                    await _context.Notifications.AddRangeAsync(notifications);
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
            }
            catch
            {
                await transaction.RollbackAsync();
                throw;
            }
        }

        public async Task RejectBedTransferAsync(Request request, RequestLog log, Notification notification)
        {
            await EnsureManagerExistsAsync(request.ProcessedById ?? 0);
            await using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                if (request.BedTransferRequest != null)
                {
                    var toBed = await _context.Beds.FirstOrDefaultAsync(b => b.Id == request.BedTransferRequest.ToBedId);
                    if (toBed != null && (toBed.Status == "Pending Transfer" || toBed.Status == "Holding"))
                    {
                        toBed.Status = "Free";
                    }
                }

                MarkModifiedIfDetached(request);
                await _context.RequestLogs.AddAsync(log);
                await _context.Notifications.AddAsync(notification);

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
            }
            catch
            {
                await transaction.RollbackAsync();
                throw;
            }
        }

        public async Task<List<Request>> GetTransferInspectionTasksForGuardAsync(int guardUserId)
        {
            return await _context.Requests
                .AsSplitQuery()
                .Include(r => r.Term).ThenInclude(t => t.UtilityPrices)
                .Include(r => r.Student).ThenInclude(s => s.User)
                .Include(r => r.BedTransferRequest).ThenInclude(bt => bt!.FromResidency)
                .Include(r => r.BedTransferRequest).ThenInclude(bt => bt!.FromBed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Block).ThenInclude(bl => bl.Dorm)
                .Include(r => r.BedTransferRequest).ThenInclude(bt => bt!.FromBed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Beds).ThenInclude(bd => bd.Residencies)
                .Include(r => r.BedTransferRequest).ThenInclude(bt => bt!.ToBed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Block).ThenInclude(bl => bl.Dorm)
                .Include(r => r.BedTransferRequest).ThenInclude(bt => bt!.AssignedGuard).ThenInclude(g => g!.User)
                .Include(r => r.BedTransferRequest).ThenInclude(bt => bt!.MeterReadings)
                .Include(r => r.Handover).ThenInclude(h => h!.Guard).ThenInclude(g => g.User)
                .Include(r => r.Handover).ThenInclude(h => h!.HandoverItems).ThenInclude(hi => hi.Equipment).ThenInclude(eq => eq.Catalog)
                .Where(r => r.RequestType == "BedTransfer"
                         && (r.Status == "Approved" || r.Status == "Completed")
                         && r.BedTransferRequest != null
                         && r.BedTransferRequest.AssignedGuardId == guardUserId)
                .OrderBy(r => r.Handover != null ? 1 : 0)
                .ThenBy(r => r.BedTransferRequest!.TransferDate)
                .ThenByDescending(r => r.CreatedTime)
                .ToListAsync();
        }

        public async Task SubmitTransferInspectionAsync(
            Request request,
            Handover handover,
            List<HandoverItem> items,
            List<MeterReading> meterReadings,
            List<(int EquipmentId, string Condition, string? Note)> equipmentUpdates,
            RequestLog log,
            List<Notification> notifications)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                await _context.Handovers.AddAsync(handover);
                await _context.SaveChangesAsync();

                foreach (var item in items)
                {
                    item.HandoverId = handover.Id;
                }
                if (items.Count > 0)
                {
                    await _context.HandoverItems.AddRangeAsync(items);
                }

                if (meterReadings.Count > 0)
                {
                    await _context.MeterReadings.AddRangeAsync(meterReadings);
                }

                if (equipmentUpdates.Count > 0)
                {
                    var ids = equipmentUpdates.Select(u => u.EquipmentId).ToList();
                    var trackedEquipments = await _context.Equipments
                        .Where(e => ids.Contains(e.Id))
                        .ToListAsync();

                    foreach (var eq in trackedEquipments)
                    {
                        var upd = equipmentUpdates.First(u => u.EquipmentId == eq.Id);
                        eq.Condition = upd.Condition;
                        if (!string.IsNullOrWhiteSpace(upd.Note))
                        {
                            eq.Note = upd.Note;
                        }
                    }
                }

                log.RequestId = request.Id;
                await _context.RequestLogs.AddAsync(log);
                if (notifications.Count > 0)
                {
                    await _context.Notifications.AddRangeAsync(notifications);
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
            }
            catch
            {
                await transaction.RollbackAsync();
                throw;
            }
        }

        public async Task CompleteBedTransferAsync(
            Request request,
            BedTransferRequest transferRequest,
            int fromResidencyId,
            int fromBedId,
            int toBedId,
            DateOnly checkOutDate,
            Residency newResidency,
            List<Invoice> invoices,
            int? handoverId,
            int managerId,
            string? managerNote,
            RequestLog log,
            Notification studentNotification,
            List<Notification>? invoiceNotifications = null)
        {
            await EnsureManagerExistsAsync(managerId);
            await using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var fromResidency = await _context.Residencies.FirstOrDefaultAsync(r => r.Id == fromResidencyId)
                    ?? throw new System.InvalidOperationException("Không tìm thấy đợt lưu trú cũ của sinh viên.");
                var fromBed = await _context.Beds.FirstOrDefaultAsync(b => b.Id == fromBedId)
                    ?? throw new System.InvalidOperationException("Không tìm thấy giường cũ.");
                var toBed = await _context.Beds.FirstOrDefaultAsync(b => b.Id == toBedId)
                    ?? throw new System.InvalidOperationException("Không tìm thấy giường đích.");

                if (fromResidency.Status != "Active")
                {
                    throw new System.InvalidOperationException($"Đợt lưu trú cũ #{fromResidency.Id} không còn ở trạng thái Active (hiện tại: {fromResidency.Status}).");
                }

                // 1. Kết thúc lưu trú cũ và SaveChanges trước để giải phóng UX_Residency_Student_Term
                fromResidency.Status = "Ended";
                fromResidency.ActualCheckOutDate = fromResidency.CheckInDate.HasValue && checkOutDate < fromResidency.CheckInDate.Value
                    ? fromResidency.CheckInDate.Value
                    : checkOutDate;
                fromBed.Status = "Free";
                await _context.SaveChangesAsync();

                // 2. Tạo lưu trú mới & cập nhật giường đích
                await _context.Residencies.AddAsync(newResidency);
                toBed.Status = "Occupied";
                await _context.SaveChangesAsync();

                transferRequest.NewResidencyId = newResidency.Id;
                MarkModifiedIfDetached(transferRequest);

                // 3. Tạo hóa đơn (Unpaid) kèm chi tiết hạng mục và thông báo Invoice gắn đúng Invoice.Id
                if (invoices.Count > 0)
                {
                    await _context.Invoices.AddRangeAsync(invoices);
                    if (invoiceNotifications != null && invoiceNotifications.Count > 0)
                    {
                        await _context.SaveChangesAsync();
                        for (var i = 0; i < invoices.Count && i < invoiceNotifications.Count; i++)
                        {
                            invoiceNotifications[i].ReferenceId = invoices[i].Id.ToString();
                        }
                        await _context.Notifications.AddRangeAsync(invoiceNotifications);
                    }
                }

                // 4. Cập nhật thông tin review của Manager trên Handover
                if (handoverId.HasValue)
                {
                    var trackedHandover = await _context.Handovers.FirstOrDefaultAsync(h => h.Id == handoverId.Value);
                    if (trackedHandover != null)
                    {
                        trackedHandover.ManagerReviewedById = managerId;
                        trackedHandover.ManagerReviewedTime = System.DateTime.UtcNow;
                        if (!string.IsNullOrWhiteSpace(managerNote))
                        {
                            trackedHandover.ManagerNote = managerNote;
                        }
                    }
                }

                // 5. Hoàn tất Request, ghi Log & Notification
                MarkModifiedIfDetached(request);
                await _context.RequestLogs.AddAsync(log);
                await _context.Notifications.AddAsync(studentNotification);

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
            }
            catch
            {
                await transaction.RollbackAsync();
                throw;
            }
        }

        public async Task<bool> HasPendingCheckoutAsync(int studentId, int termId)
        {
            return await _context.Requests
                .AsNoTracking()
                .AnyAsync(r => r.StudentId == studentId
                            && r.TermId == termId
                            && r.RequestType == "Checkout"
                            && (r.Status == "Pending" || r.Status == "Approved"));
        }

        public async Task<Request> CreateCheckoutRequestAsync(Request request, CheckoutRequest checkoutRequest, RequestLog log)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                await _context.Requests.AddAsync(request);
                await _context.SaveChangesAsync();

                checkoutRequest.RequestId = request.Id;
                log.RequestId = request.Id;

                await _context.CheckoutRequests.AddAsync(checkoutRequest);
                await _context.RequestLogs.AddAsync(log);
                await _context.SaveChangesAsync();

                await transaction.CommitAsync();
                return request;
            }
            catch
            {
                await transaction.RollbackAsync();
                throw;
            }
        }

        public async Task<List<Residency>> GetExpiredStayResidenciesForCheckoutAsync(DateOnly today)
        {
            var activeBookingStatuses = new[] { "Pending Payment", "Pending", "Approved", "Completed" };
            var activeCheckoutStatuses = new[] { "Pending", "Approved", "Completed" };

            return await _context.Residencies
                .AsNoTracking()
                .AsSplitQuery()
                .Include(r => r.Term)
                .Include(r => r.Student).ThenInclude(s => s.User)
                .Include(r => r.Bed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Block).ThenInclude(bl => bl.Dorm)
                .Include(r => r.CheckoutRequests).ThenInclude(co => co.Request).ThenInclude(req => req.Handover)
                .Include(r => r.CheckoutRequests).ThenInclude(co => co.AssignedGuard).ThenInclude(g => g!.User)
                .Where(r =>
                    (r.Term.EndDate < today || (r.PlannedCheckOutDate != null && r.PlannedCheckOutDate < today))
                    && (
                        // 1. Đã được BQL tạo đơn Checkout quá hạn trước đó -> giữ lại hiển thị trạng thái "Đã xử lý"
                        r.CheckoutRequests.Any(co =>
                            co.IsExceptionalCase
                            && co.ExceptionNote != null
                            && co.ExceptionNote.Contains("[EXPIRED_STAY]")
                            && co.Request.Status != "Cancelled"
                            && co.Request.Status != "Rejected")
                        ||
                        // 2. Sinh viên vẫn đang Active, chưa tự làm đơn Checkout và không có Keeping / cư trú kỳ kế tiếp trong KTX
                        (r.Status == "Active"
                         && !r.CheckoutRequests.Any(co => activeCheckoutStatuses.Contains(co.Request.Status))
                         && !_context.BookingRequests.Any(b =>
                             b.StudentId == r.StudentId
                             && activeBookingStatuses.Contains(b.Status)
                             && (b.KeepFromResidencyId == r.Id
                                 || b.Term.StartDate > r.Term.EndDate
                                 || b.Term.EndDate >= today))
                         && !_context.Residencies.Any(res2 =>
                             res2.StudentId == r.StudentId
                             && res2.Id != r.Id
                             && (res2.Status == "Active" || res2.Status == "Reserved")
                             && res2.Term.EndDate >= today))
                    ))
                .OrderBy(r => r.CheckoutRequests.Any(co => activeCheckoutStatuses.Contains(co.Request.Status)) ? 1 : 0)
                .ThenBy(r => r.Term.EndDate)
                .ThenBy(r => r.Bed.Room.Block.Dorm.Code)
                .ThenBy(r => r.Bed.Room.Block.Code)
                .ThenBy(r => r.Bed.Room.RoomNumber)
                .ThenBy(r => r.Bed.BedCode)
                .ToListAsync();
        }

        public async Task<List<Request>> BulkCreateExpiredCheckoutRequestsAsync(
            int managerId,
            List<(Request Request, CheckoutRequest Checkout, RequestLog Log, List<Notification> Notifications)> entries)
        {
            if (entries == null || entries.Count == 0)
            {
                return new List<Request>();
            }

            if (!await _context.Managers.AnyAsync(m => m.UserId == managerId))
            {
                _context.Managers.Add(new Manager { UserId = managerId });
                await _context.SaveChangesAsync();
            }

            var isInMemory = _context.Database.ProviderName != null
                && _context.Database.ProviderName.Contains("InMemory", System.StringComparison.OrdinalIgnoreCase);

            await using var transaction = isInMemory ? null : await _context.Database.BeginTransactionAsync();
            try
            {
                var createdRequests = new List<Request>();
                var activeCheckoutStatuses = new[] { "Pending", "Approved", "Completed" };

                foreach (var (req, co, log, notifications) in entries)
                {
                    var residencyStillActive = await _context.Residencies
                        .AsNoTracking()
                        .AnyAsync(r => r.Id == co.ResidencyId && r.Status == "Active");
                    if (!residencyStillActive)
                    {
                        continue;
                    }

                    var alreadyHasCheckout = await _context.CheckoutRequests
                        .AsNoTracking()
                        .AnyAsync(c => c.ResidencyId == co.ResidencyId && activeCheckoutStatuses.Contains(c.Request.Status));
                    if (alreadyHasCheckout)
                    {
                        continue;
                    }

                    await _context.Requests.AddAsync(req);
                    await _context.SaveChangesAsync();

                    var reqCode = $"REQ-{req.Id:D6}";
                    co.RequestId = req.Id;
                    log.RequestId = req.Id;

                    await _context.CheckoutRequests.AddAsync(co);
                    await _context.RequestLogs.AddAsync(log);

                    if (notifications != null && notifications.Count > 0)
                    {
                        foreach (var notif in notifications)
                        {
                            notif.ReferenceId = req.Id.ToString();
                            notif.Title = notif.Title.Replace("{REQ_CODE}", reqCode);
                            notif.Content = notif.Content.Replace("{REQ_CODE}", reqCode);
                        }
                        await _context.Notifications.AddRangeAsync(notifications);
                    }

                    await _context.SaveChangesAsync();
                    createdRequests.Add(req);
                }

                if (transaction != null)
                {
                    await transaction.CommitAsync();
                }

                return createdRequests;
            }
            catch
            {
                if (transaction != null)
                {
                    await transaction.RollbackAsync();
                }
                throw;
            }
        }

        public async Task CancelCheckoutRequestAsync(Request request, RequestLog log)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                MarkModifiedIfDetached(request);
                await _context.RequestLogs.AddAsync(log);
                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
            }
            catch
            {
                await transaction.RollbackAsync();
                throw;
            }
        }

        public async Task ApproveCheckoutStep1Async(
            Request request,
            CheckoutRequest checkoutRequest,
            RequestLog log,
            List<Notification> notifications)
        {
            await EnsureManagerExistsAsync(request.ProcessedById ?? 0);
            await using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                MarkModifiedIfDetached(request);
                MarkModifiedIfDetached(checkoutRequest);
                await _context.RequestLogs.AddAsync(log);
                if (notifications.Count > 0)
                {
                    await _context.Notifications.AddRangeAsync(notifications);
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
            }
            catch
            {
                await transaction.RollbackAsync();
                throw;
            }
        }

        public async Task RejectCheckoutAsync(Request request, RequestLog log, Notification notification)
        {
            await EnsureManagerExistsAsync(request.ProcessedById ?? 0);
            await using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                MarkModifiedIfDetached(request);
                await _context.RequestLogs.AddAsync(log);
                await _context.Notifications.AddAsync(notification);

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
            }
            catch
            {
                await transaction.RollbackAsync();
                throw;
            }
        }

        public async Task<List<Request>> GetCheckoutInspectionTasksForGuardAsync(int guardUserId)
        {
            var guard = await _context.Guards
                .AsNoTracking()
                .FirstOrDefaultAsync(g => g.UserId == guardUserId);

            var guardDormId = guard?.DormId ?? 0;

            return await _context.Requests
                .AsSplitQuery()
                .Include(r => r.Term).ThenInclude(t => t.UtilityPrices)
                .Include(r => r.Student).ThenInclude(s => s.User)
                .Include(r => r.CheckoutRequest).ThenInclude(co => co!.Residency).ThenInclude(res => res.Bed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Block).ThenInclude(bl => bl.Dorm)
                .Include(r => r.CheckoutRequest).ThenInclude(co => co!.Residency).ThenInclude(res => res.Bed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Beds).ThenInclude(bd => bd.Residencies)
                .Include(r => r.CheckoutRequest).ThenInclude(co => co!.AssignedGuard).ThenInclude(g => g!.User)
                .Include(r => r.CheckoutRequest).ThenInclude(co => co!.MeterReadings)
                .Include(r => r.Handover).ThenInclude(h => h!.Guard).ThenInclude(g => g.User)
                .Include(r => r.Handover).ThenInclude(h => h!.HandoverItems).ThenInclude(hi => hi.Equipment).ThenInclude(eq => eq.Catalog)
                .Include(r => r.Handover).ThenInclude(h => h!.HandoverItems).ThenInclude(hi => hi.HandoverPhotos)
                .Where(r => r.RequestType == "Checkout"
                         && (r.Status == "Pending" || r.Status == "Approved" || r.Status == "Completed")
                         && r.CheckoutRequest != null
                         && (r.CheckoutRequest.AssignedGuardId == guardUserId
                             || (guardDormId > 0 && r.CheckoutRequest.AssignedGuardId == null && r.CheckoutRequest.Residency.Bed.Room.Block.DormId == guardDormId)))
                .OrderBy(r => r.Handover != null ? 1 : 0)
                .ThenBy(r => r.CheckoutRequest!.ExpectedCheckOutDate)
                .ThenByDescending(r => r.CreatedTime)
                .ToListAsync();
        }

        public Task SubmitCheckoutInspectionAsync(
            Request request,
            Handover handover,
            List<HandoverItem> items,
            List<MeterReading> meterReadings,
            List<(int EquipmentId, string Condition, string? Note)> equipmentUpdates,
            RequestLog log,
            List<Notification> notifications)
        {
            return SubmitTransferInspectionAsync(request, handover, items, meterReadings, equipmentUpdates, log, notifications);
        }

        public async Task<List<MeterReading>> GetRoomTermReadingsForSettlementAsync(int roomId, int termId, int checkoutRequestId)
        {
            return await _context.MeterReadings
                .AsNoTracking()
                .Include(m => m.BillingPeriod)
                .Include(m => m.CheckoutRequest).ThenInclude(co => co!.Residency)
                .Include(m => m.CheckoutRequest).ThenInclude(co => co!.Request)
                .Include(m => m.TransferRequest).ThenInclude(bt => bt!.FromResidency)
                .Include(m => m.TransferRequest).ThenInclude(bt => bt!.Request)
                .Where(m => m.RoomId == roomId
                         && (m.CheckoutRequestId == checkoutRequestId
                             || ((m.Status == "Recorded" || m.Status == "Resolved")
                                 && ((m.BillingPeriod != null && m.BillingPeriod.TermId == termId)
                                     || (m.CheckoutRequest != null && m.CheckoutRequest.Request.TermId == termId)
                                     || (m.TransferRequest != null && m.TransferRequest.Request.TermId == termId)))))
                .OrderBy(m => m.RecordedTime)
                .ThenBy(m => m.Id)
                .ToListAsync();
        }

        public async Task<List<Residency>> GetRoomTermResidenciesAsync(int roomId, int termId)
        {
            return await _context.Residencies
                .AsNoTracking()
                .Include(r => r.Bed)
                .Include(r => r.Student).ThenInclude(s => s.User)
                .Where(r => r.TermId == termId
                         && r.Bed.RoomId == roomId
                         && r.CheckInDate != null
                         && (r.Status == "Active" || r.Status == "Ended" || r.Status == "Completed"))
                .ToListAsync();
        }

        public async Task<decimal> GetStudentPriorTermUtilityBilledAmountAsync(int studentId, int termId, int? excludeHandoverId)
        {
            // Chỉ khấu trừ các hóa đơn điện nước ĐÃ THANH TOÁN (Paid) trong kỳ;
            // các hóa đơn điện nước định kỳ đang Unpaid/Overdue sẽ được hủy và gộp sang hóa đơn quyết toán trả phòng (INV-CO-UTL).
            return await _context.Invoices
                .AsNoTracking()
                .Where(i => i.StudentId == studentId
                         && i.TermId == termId
                         && i.InvoiceType == "Utility"
                         && i.Status == "Paid"
                         && (!excludeHandoverId.HasValue || i.HandoverId != excludeHandoverId.Value))
                .SumAsync(i => (decimal?)i.Amount) ?? 0m;
        }

        public Task CompleteCheckoutAsync(
            Request request,
            CheckoutRequest checkoutRequest,
            int residencyId,
            int bedId,
            DateOnly actualCheckOutDate,
            List<Invoice> invoices,
            int? handoverId,
            int managerId,
            string? managerNote,
            RequestLog log,
            Notification studentNotification,
            List<Notification>? invoiceNotifications = null)
        {
            return CompleteCheckoutAsync(
                request,
                checkoutRequest,
                residencyId,
                bedId,
                actualCheckOutDate,
                invoices,
                handoverId,
                managerId,
                managerNote,
                log,
                studentNotification,
                invoiceNotifications,
                null,
                null,
                null);
        }

        public async Task CompleteCheckoutAsync(
            Request request,
            CheckoutRequest checkoutRequest,
            int residencyId,
            int bedId,
            DateOnly actualCheckOutDate,
            List<Invoice> invoices,
            int? handoverId,
            int managerId,
            string? managerNote,
            RequestLog log,
            Notification studentNotification,
            List<Notification>? invoiceNotifications,
            List<HandoverItem>? handoverCompUpdates,
            List<HandoverItem>? newDamageItems,
            List<int>? removedHandoverItemIds)
        {
            await EnsureManagerExistsAsync(managerId);
            await using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                // 0. Đọc trực tiếp trạng thái thật dưới CSDL (AsNoTracking) để không bị ảnh hưởng bởi EF ChangeTracker trong bộ nhớ
                var dbCurrentStatus = await _context.Requests
                    .AsNoTracking()
                    .Where(r => r.Id == request.Id)
                    .Select(r => r.Status)
                    .FirstOrDefaultAsync()
                    ?? throw new System.Collections.Generic.KeyNotFoundException("Không tìm thấy đơn trả phòng.");

                if (dbCurrentStatus != "Pending" && dbCurrentStatus != "Approved")
                {
                    throw new System.InvalidOperationException($"Đơn trả phòng đã ở trạng thái '{dbCurrentStatus}', không thể tạo thanh toán trùng lặp.");
                }

                var trackedRequest = await _context.Requests.FirstOrDefaultAsync(r => r.Id == request.Id)
                    ?? throw new System.Collections.Generic.KeyNotFoundException("Không tìm thấy đơn trả phòng.");

                if (handoverId.HasValue)
                {
                    var alreadyHasCheckoutInvoices = await _context.Invoices
                        .AnyAsync(i => i.HandoverId == handoverId.Value && i.Status != "Cancelled");
                    if (alreadyHasCheckoutInvoices)
                    {
                        throw new System.InvalidOperationException("Phiếu thanh toán cho biên bản trả phòng này đã được phát hành trước đó.");
                    }
                }

                var residency = await _context.Residencies.FirstOrDefaultAsync(r => r.Id == residencyId)
                    ?? throw new System.InvalidOperationException("Không tìm thấy đợt lưu trú hiện tại của sinh viên.");
                var bed = await _context.Beds.FirstOrDefaultAsync(b => b.Id == bedId)
                    ?? throw new System.InvalidOperationException("Không tìm thấy giường hiện tại của sinh viên.");

                if (residency.Status != "Active")
                {
                    throw new System.InvalidOperationException($"Đợt lưu trú #{residency.Id} không còn ở trạng thái Active (hiện tại: {residency.Status}).");
                }

                // 1. Kết thúc lưu trú & giải phóng giường về Free
                residency.Status = "Ended";
                residency.ActualCheckOutDate = residency.CheckInDate.HasValue && actualCheckOutDate < residency.CheckInDate.Value
                    ? residency.CheckInDate.Value
                    : actualCheckOutDate;
                bed.Status = "Free";

                var trackedCo = await _context.CheckoutRequests.FirstOrDefaultAsync(c => c.RequestId == request.Id);
                if (trackedCo != null)
                {
                    trackedCo.ReviewedById = managerId;
                    trackedCo.ReviewedTime = checkoutRequest.ReviewedTime ?? System.DateTime.UtcNow;
                }

                // 2. Cập nhật / thêm / xóa hạng mục hư hỏng, ảnh minh chứng và tổng bồi thường trên Handover
                if (handoverId.HasValue)
                {
                    var trackedHandover = await _context.Handovers
                        .Include(h => h.HandoverItems).ThenInclude(hi => hi.HandoverPhotos)
                        .FirstOrDefaultAsync(h => h.Id == handoverId.Value);
                    if (trackedHandover != null)
                    {
                        if (removedHandoverItemIds != null && removedHandoverItemIds.Count > 0)
                        {
                            var toRemove = trackedHandover.HandoverItems
                                .Where(hi => removedHandoverItemIds.Contains(hi.Id))
                                .ToList();
                            if (toRemove.Count > 0)
                            {
                                var resetEquipIds = toRemove.Select(x => x.EquipmentId).Distinct().ToList();
                                var resetEquips = await _context.Equipments.Where(e => resetEquipIds.Contains(e.Id)).ToListAsync();
                                foreach (var eq in resetEquips)
                                {
                                    eq.Condition = "Good";
                                }
                                foreach (var rem in toRemove)
                                {
                                    if (rem.HandoverPhotos.Count > 0)
                                    {
                                        _context.HandoverPhotos.RemoveRange(rem.HandoverPhotos);
                                    }
                                    trackedHandover.HandoverItems.Remove(rem);
                                    _context.HandoverItems.Remove(rem);
                                }
                            }
                        }

                        if (handoverCompUpdates != null && handoverCompUpdates.Count > 0)
                        {
                            var updMap = handoverCompUpdates.ToDictionary(x => x.Id);
                            foreach (var hi in trackedHandover.HandoverItems)
                            {
                                if (updMap.TryGetValue(hi.Id, out var upd))
                                {
                                    hi.ItemCondition = string.IsNullOrWhiteSpace(upd.ItemCondition) ? hi.ItemCondition : upd.ItemCondition;
                                    hi.Note = upd.Note;
                                    hi.CompensationAmount = hi.ItemCondition == "Good" ? 0m : upd.CompensationAmount;

                                    if (upd.HandoverPhotos != null)
                                    {
                                        if (hi.HandoverPhotos.Count > 0)
                                        {
                                            _context.HandoverPhotos.RemoveRange(hi.HandoverPhotos);
                                            hi.HandoverPhotos.Clear();
                                        }
                                        foreach (var ph in upd.HandoverPhotos)
                                        {
                                            hi.HandoverPhotos.Add(new HandoverPhoto
                                            {
                                                HandoverItemId = hi.Id,
                                                FileUrl = ph.FileUrl
                                            });
                                        }
                                    }
                                }
                            }
                        }

                        if (newDamageItems != null && newDamageItems.Count > 0)
                        {
                            var existingByEquip = trackedHandover.HandoverItems.ToDictionary(x => x.EquipmentId);
                            var brokenEquipIds = new List<int>();
                            foreach (var newItem in newDamageItems)
                            {
                                brokenEquipIds.Add(newItem.EquipmentId);
                                if (existingByEquip.TryGetValue(newItem.EquipmentId, out var existingItem))
                                {
                                    existingItem.ItemCondition = newItem.ItemCondition;
                                    existingItem.Note = newItem.Note;
                                    existingItem.CompensationAmount = newItem.CompensationAmount;
                                    if (newItem.HandoverPhotos != null && newItem.HandoverPhotos.Count > 0)
                                    {
                                        foreach (var ph in newItem.HandoverPhotos)
                                        {
                                            existingItem.HandoverPhotos.Add(new HandoverPhoto
                                            {
                                                HandoverItemId = existingItem.Id,
                                                FileUrl = ph.FileUrl
                                            });
                                        }
                                    }
                                }
                                else
                                {
                                    newItem.HandoverId = trackedHandover.Id;
                                    trackedHandover.HandoverItems.Add(newItem);
                                }
                            }

                            var equipsToBreak = await _context.Equipments.Where(e => brokenEquipIds.Contains(e.Id)).ToListAsync();
                            foreach (var eq in equipsToBreak)
                            {
                                eq.Condition = "Broken";
                            }
                        }

                        trackedHandover.HasDamageOrMissingFlag = trackedHandover.HandoverItems.Any(i => i.ItemCondition != "Good");
                        trackedHandover.TotalCompensation = trackedHandover.HandoverItems.Sum(i => i.ItemCondition == "Good" ? 0m : i.CompensationAmount);
                        trackedHandover.ManagerReviewedById = managerId;
                        trackedHandover.ManagerReviewedTime = System.DateTime.UtcNow;
                        if (!string.IsNullOrWhiteSpace(managerNote))
                        {
                            trackedHandover.ManagerNote = managerNote;
                        }
                    }
                }

                // 2b. Hủy các hóa đơn điện nước định kỳ (UtilityBillId != null) chưa thanh toán trong cùng học kỳ của SV này
                //     để chuyển toàn bộ nghĩa vụ sang hóa đơn quyết toán trả phòng (INV-CO-UTL), tránh bị thu trùng hoặc lệch số tiền.
                var openPeriodicUtilityInvoices = await _context.Invoices
                    .Where(i => i.StudentId == trackedRequest.StudentId
                             && i.TermId == trackedRequest.TermId
                             && i.InvoiceType == "Utility"
                             && i.UtilityBillId != null
                             && i.HandoverId == null
                             && i.TransferRequestId == null
                             && (i.Status == "Unpaid" || i.Status == "Overdue"))
                    .ToListAsync();

                foreach (var oldUtilInv in openPeriodicUtilityInvoices)
                {
                    oldUtilInv.Status = "Cancelled";
                    oldUtilInv.CancelReason = $"Đã chốt gộp sang hóa đơn quyết toán trả phòng REQ-{trackedRequest.Id:D6}.";
                }

                // 3. Tạo hóa đơn (Unpaid) và gắn đúng Invoice.Id cho thông báo
                if (invoices.Count > 0)
                {
                    await _context.Invoices.AddRangeAsync(invoices);
                    if (invoiceNotifications != null && invoiceNotifications.Count > 0)
                    {
                        await _context.SaveChangesAsync();
                        for (var i = 0; i < invoices.Count && i < invoiceNotifications.Count; i++)
                        {
                            invoiceNotifications[i].ReferenceId = invoices[i].Id.ToString();
                        }
                        await _context.Notifications.AddRangeAsync(invoiceNotifications);
                    }
                }

                // 4. Hoàn tất Request, ghi Log & Notification
                var finalProcessedTime = System.DateTime.UtcNow;
                trackedRequest.Status = "Completed";
                trackedRequest.ProcessedById = managerId;
                trackedRequest.ProcessedTime = finalProcessedTime;

                await _context.RequestLogs.AddAsync(log);
                await _context.Notifications.AddAsync(studentNotification);

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
            }
            catch
            {
                await transaction.RollbackAsync();
                throw;
            }
        }
    }
}

