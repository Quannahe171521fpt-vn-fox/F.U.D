using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using FUD.DTOs.Booking;
using FUD.Models;
using FUD.Repositories.Interfaces.Booking;
using Microsoft.EntityFrameworkCore;

namespace FUD.Repositories.Booking;

public class BookingRepository : IBookingRepository
{
    private readonly FudContext _context;

    public BookingRepository(FudContext context)
    {
        _context = context;
    }

    public async Task<(RegistrationPeriod? Period, Term? Term)> GetOpenBookingPeriodAsync(DateOnly today)
    {
        var period = await _context.RegistrationPeriods
            .Include(p => p.Term)
            .AsNoTracking()
            .Where(p => p.PeriodType == "Booking" && p.ActiveFlag && p.StartDate <= today && today <= p.EndDate)
            .OrderByDescending(p => p.StartDate)
            .FirstOrDefaultAsync();

        return (period, period?.Term);
    }

    public async Task<User?> GetUserByIdAsync(int userId)
    {
        return await _context.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId);
    }

    public async Task<Residency?> GetStudentResidencyForTermAsync(int studentId, int termId)
    {
        return await _context.Residencies
            .AsNoTracking()
            .Include(r => r.Bed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Block).ThenInclude(blk => blk.Dorm)
            .Include(r => r.Term)
            .FirstOrDefaultAsync(r => r.StudentId == studentId && r.TermId == termId && (r.Status == "Active" || r.Status == "Reserved"));
    }

    public async Task<BookingRequest?> GetStudentBookingForTermAsync(int studentId, int termId)
    {
        await FUD.Services.Payments.PendingBookingPaymentCleaner.PurgeExpiredPendingBookingsAsync(
            _context, DateTime.Now, DateTime.UtcNow.AddHours(7));

        return await _context.BookingRequests
            .AsNoTracking()
            .Include(b => b.Bed).ThenInclude(b => b.Room).ThenInclude(rm => rm.Block).ThenInclude(blk => blk.Dorm)
            .Include(b => b.Term)
            .Where(b => b.StudentId == studentId
                        && b.TermId == termId
                        && b.Status != "Cancelled"
                        && b.Status != "Rejected"
                        && b.Status != "Expired")
            .OrderByDescending(b => b.CreatedTime)
            .FirstOrDefaultAsync();
    }

    public async Task<List<Invoice>> GetOutstandingDebtInvoicesAsync(int studentId, int targetTermId)
    {
        return await _context.Invoices
            .AsNoTracking()
            .Where(i => i.StudentId == studentId
                     && i.DeletedAt == null
                     && (i.Status == "Unpaid" || i.Status == "Overdue" || i.Status == "Processing")
                     && !(i.InvoiceType == "RoomFee" && i.TermId == targetTermId))
            .OrderByDescending(i => i.Status == "Overdue")
            .ThenBy(i => i.DueDate)
            .ToListAsync();
    }

    public async Task<Bed?> GetBedByIdAsync(int bedId)
    {
        return await _context.Beds
            .Include(b => b.Room).ThenInclude(r => r.Block).ThenInclude(blk => blk.Dorm)
            .FirstOrDefaultAsync(b => b.Id == bedId);
    }

    public async Task<bool> IsBedAvailableForTermAsync(int bedId, int termId, int? excludeBookingId = null)
    {
        await FUD.Services.Payments.PendingBookingPaymentCleaner.PurgeExpiredPendingBookingsAsync(
            _context, DateTime.Now, DateTime.UtcNow.AddHours(7));

        var bed = await _context.Beds.AsNoTracking().FirstOrDefaultAsync(b => b.Id == bedId);
        if (bed == null || bed.Status != "Free") return false;

        var hasResidency = await _context.Residencies.AsNoTracking()
            .AnyAsync(r => r.BedId == bedId && r.TermId == termId && (r.Status == "Active" || r.Status == "Reserved"));
        if (hasResidency) return false;

        var hasBooking = await _context.BookingRequests.AsNoTracking()
            .AnyAsync(b => b.BedId == bedId && b.TermId == termId 
                        && (excludeBookingId == null || b.Id != excludeBookingId) 
                        // 'Pending Payment' cũng chiếm chỗ: SV đã tạo đơn và đang chờ thanh toán.
                        && (b.Status == "Pending Payment" || b.Status == "Pending" || b.Status == "Approved" || b.Status == "Completed"));
        if (hasBooking) return false;

        var hasTransfer = await _context.BedTransferRequests.AsNoTracking()
            .AnyAsync(bt => bt.ToBedId == bedId && bt.Request.TermId == termId
                         && (bt.Request.Status == "Pending" || bt.Request.Status == "Approved"));
        if (hasTransfer) return false;

        return true;
    }

    public async Task<decimal?> GetBedPriceAsync(int bedId, int termId)
    {
        var bed = await _context.Beds
            .AsNoTracking()
            .Include(b => b.Room).ThenInclude(r => r.Block)
            .FirstOrDefaultAsync(b => b.Id == bedId);

        if (bed == null) return null;

        var dormId = bed.Room.Block.DormId;
        var roomTypeId = bed.Room.RoomTypeId;

        return await _context.PriceItems
            .AsNoTracking()
            .Where(pi => pi.PriceList.TermId == termId && pi.PriceList.Status == "Published" && pi.DormId == dormId && pi.RoomTypeId == roomTypeId)
            .Select(pi => (decimal?)pi.UnitPrice)
            .FirstOrDefaultAsync();
    }

    public Task<List<BookingAvailableDormDto>> GetAvailableDormsAsync(int termId, string gender)
        => GetAvailableDormsCoreAsync(termId, gender, null);

    public Task<List<BookingAvailableDormDto>> GetAvailableDormsAsync(int termId, string gender, int roomTypeId)
        => GetAvailableDormsCoreAsync(termId, gender, roomTypeId);

    private async Task<List<BookingAvailableDormDto>> GetAvailableDormsCoreAsync(int termId, string gender, int? roomTypeId)
    {
        var unavailableBedIds = await GetUnavailableBedIdsAsync(termId);

        var dorms = await _context.Dorms
            .AsNoTracking()
            .Where(d => d.Status == "Active")
            .Select(d => new BookingAvailableDormDto
            {
                DormId = d.Id,
                DormName = d.Name,
                DormCode = d.Code,
                TotalAvailableBeds = d.Blocks
                    .Where(b => b.Status == "Active" && b.GenderType == gender)
                    .SelectMany(b => b.Rooms)
                    .Where(r => r.Status == "Active" && (!roomTypeId.HasValue || r.RoomTypeId == roomTypeId.Value))
                    .SelectMany(r => r.Beds)
                    .Count(b => b.Status == "Free" && !unavailableBedIds.Contains(b.Id))
            })
            .Where(d => d.TotalAvailableBeds > 0)
            .ToListAsync();

        if (roomTypeId.HasValue && dorms.Count > 0)
        {
            var dormIds = dorms.Select(d => d.DormId).ToList();
            var priceByDorm = await _context.PriceItems
                .AsNoTracking()
                .Where(pi => pi.PriceList.TermId == termId
                          && pi.PriceList.Status == "Published"
                          && pi.RoomTypeId == roomTypeId.Value
                          && dormIds.Contains(pi.DormId))
                .Select(pi => new { pi.DormId, pi.UnitPrice })
                .ToListAsync();

            var priceLookup = priceByDorm
                .GroupBy(x => x.DormId)
                .ToDictionary(g => g.Key, g => g.First().UnitPrice);

            foreach (var dorm in dorms)
            {
                if (priceLookup.TryGetValue(dorm.DormId, out var price))
                {
                    dorm.TermPrice = price;
                }
            }
        }

        return dorms;
    }

    public Task<List<BookingAvailableBlockDto>> GetAvailableBlocksAsync(int dormId, string gender, int termId)
        => GetAvailableBlocksCoreAsync(dormId, gender, termId, null);

    public Task<List<BookingAvailableBlockDto>> GetAvailableBlocksAsync(int dormId, string gender, int termId, int roomTypeId)
        => GetAvailableBlocksCoreAsync(dormId, gender, termId, roomTypeId);

    private async Task<List<BookingAvailableBlockDto>> GetAvailableBlocksCoreAsync(int dormId, string gender, int termId, int? roomTypeId)
    {
        var unavailableBedIds = await GetUnavailableBedIdsAsync(termId);

        var blocks = await _context.Blocks
            .AsNoTracking()
            .Where(b => b.DormId == dormId && b.Status == "Active" && b.GenderType == gender)
            .Select(b => new BookingAvailableBlockDto
            {
                BlockId = b.Id,
                BlockName = b.Name,
                BlockCode = b.Code,
                GenderType = b.GenderType,
                DormId = b.DormId,
                TotalAvailableBeds = b.Rooms
                    .Where(r => r.Status == "Active" && (!roomTypeId.HasValue || r.RoomTypeId == roomTypeId.Value))
                    .SelectMany(r => r.Beds)
                    .Count(bed => bed.Status == "Free" && !unavailableBedIds.Contains(bed.Id))
            })
            .Where(b => b.TotalAvailableBeds > 0)
            .ToListAsync();

        return blocks;
    }

    public Task<List<BookingAvailableRoomDto>> GetAvailableRoomsAsync(int blockId, int termId)
        => GetAvailableRoomsCoreAsync(blockId, termId, null);

    public Task<List<BookingAvailableRoomDto>> GetAvailableRoomsAsync(int blockId, int termId, int roomTypeId)
        => GetAvailableRoomsCoreAsync(blockId, termId, roomTypeId);

    private async Task<List<BookingAvailableRoomDto>> GetAvailableRoomsCoreAsync(int blockId, int termId, int? roomTypeId)
    {
        var unavailableBedIds = await GetUnavailableBedIdsAsync(termId);

        var dormId = await _context.Blocks
            .AsNoTracking()
            .Where(b => b.Id == blockId)
            .Select(b => (int?)b.DormId)
            .FirstOrDefaultAsync();

        var priceByRoomType = new Dictionary<int, decimal>();
        if (dormId.HasValue)
        {
            var priceItems = await _context.PriceItems
                .AsNoTracking()
                .Where(pi => pi.PriceList.TermId == termId && pi.PriceList.Status == "Published" && pi.DormId == dormId.Value)
                .Select(pi => new { pi.RoomTypeId, pi.UnitPrice })
                .ToListAsync();

            priceByRoomType = priceItems
                .GroupBy(pi => pi.RoomTypeId)
                .ToDictionary(g => g.Key, g => g.First().UnitPrice);
        }

        var rooms = await _context.Rooms
            .AsNoTracking()
            .Include(r => r.RoomType)
            .Where(r => r.BlockId == blockId && r.Status == "Active" && (!roomTypeId.HasValue || r.RoomTypeId == roomTypeId.Value))
            .Select(r => new BookingAvailableRoomDto
            {
                RoomId = r.Id,
                RoomNumber = r.RoomNumber,
                FloorLevel = r.FloorLevel,
                RoomTypeId = r.RoomTypeId,
                RoomTypeName = r.RoomType != null ? r.RoomType.Name : string.Empty,
                BedCapacity = r.RoomType != null ? r.RoomType.BedCapacity : 0,
                BlockId = r.BlockId,
                FreeBeds = r.Beds.Count(bed => bed.Status == "Free" && !unavailableBedIds.Contains(bed.Id))
            })
            .Where(r => r.FreeBeds > 0)
            .ToListAsync();

        foreach (var room in rooms)
        {
            if (priceByRoomType.TryGetValue(room.RoomTypeId, out var price))
            {
                room.TermPrice = price;
            }
        }

        return rooms;
    }

    public async Task<List<BookingAvailableBedDto>> GetAvailableBedsAsync(int roomId, int termId)
    {
        var unavailableBedIds = await GetUnavailableBedIdsAsync(termId);

        var room = await _context.Rooms
            .AsNoTracking()
            .Include(r => r.Block)
            .FirstOrDefaultAsync(r => r.Id == roomId);

        if (room == null) return new List<BookingAvailableBedDto>();

        var price = await _context.PriceItems
            .AsNoTracking()
            .Where(pi => pi.PriceList.TermId == termId && pi.PriceList.Status == "Published" && pi.DormId == room.Block.DormId && pi.RoomTypeId == room.RoomTypeId)
            .Select(pi => (decimal?)pi.UnitPrice)
            .FirstOrDefaultAsync();

        var beds = await _context.Beds
            .AsNoTracking()
            .Where(b => b.RoomId == roomId && b.Status == "Free" && !unavailableBedIds.Contains(b.Id))
            .Select(b => new BookingAvailableBedDto
            {
                BedId = b.Id,
                BedCode = b.BedCode,
                PositionInRoom = b.PositionInRoom,
                RoomId = b.RoomId,
                RoomNumber = room.RoomNumber,
                TermPrice = price
            })
            .ToListAsync();

        return beds;
    }

    public Task<List<BookingRoomTypePriceDto>> GetRoomTypePricesAsync(int termId)
        => GetRoomTypePricesCoreAsync(termId, null);

    public Task<List<BookingRoomTypePriceDto>> GetRoomTypePricesAsync(int termId, string gender)
        => GetRoomTypePricesCoreAsync(termId, gender);

    private async Task<List<BookingRoomTypePriceDto>> GetRoomTypePricesCoreAsync(int termId, string? gender)
    {
        var roomTypes = await _context.RoomTypes
            .AsNoTracking()
            .OrderBy(rt => rt.BedCapacity)
            .ThenBy(rt => rt.Name)
            .ToListAsync();

        var priceItems = await _context.PriceItems
            .AsNoTracking()
            .Where(pi => pi.PriceList.TermId == termId && pi.PriceList.Status == "Published")
            .Select(pi => new { pi.RoomTypeId, pi.UnitPrice })
            .ToListAsync();

        var priceLookup = priceItems
            .GroupBy(pi => pi.RoomTypeId)
            .ToDictionary(
                g => g.Key,
                g => new
                {
                    Min = g.Min(x => x.UnitPrice),
                    Max = g.Max(x => x.UnitPrice)
                });

        Dictionary<int, int>? availableBedsByRoomType = null;
        if (!string.IsNullOrWhiteSpace(gender))
        {
            var unavailableBedIds = await GetUnavailableBedIdsAsync(termId);
            var counts = await _context.Beds
                .AsNoTracking()
                .Where(b => b.Status == "Free"
                         && !unavailableBedIds.Contains(b.Id)
                         && b.Room.Status == "Active"
                         && b.Room.Block.Status == "Active"
                         && b.Room.Block.Dorm.Status == "Active"
                         && b.Room.Block.GenderType == gender)
                .GroupBy(b => b.Room.RoomTypeId)
                .Select(g => new { RoomTypeId = g.Key, Count = g.Count() })
                .ToListAsync();

            availableBedsByRoomType = counts.ToDictionary(x => x.RoomTypeId, x => x.Count);
        }

        return roomTypes.Select(rt =>
        {
            priceLookup.TryGetValue(rt.Id, out var prices);
            int? totalAvailable = null;
            if (availableBedsByRoomType != null)
            {
                totalAvailable = availableBedsByRoomType.TryGetValue(rt.Id, out var c) ? c : 0;
            }
            return new BookingRoomTypePriceDto
            {
                RoomTypeId = rt.Id,
                RoomTypeName = rt.Name,
                BedCapacity = rt.BedCapacity,
                UnitPrice = prices?.Min,
                MaxUnitPrice = prices?.Max,
                TotalAvailableBeds = totalAvailable
            };
        }).ToList();
    }

    public async Task<BookingRequest> CreateBookingRequestAsync(BookingRequest request)
    {
        // Ensure student record exists in Students table
        var studentExists = await _context.Students.AnyAsync(s => s.UserId == request.StudentId);
        if (!studentExists)
        {
            _context.Students.Add(new Student
            {
                UserId = request.StudentId,
                Major = "Chưa cập nhật",
                Cohort = "K17"
            });
            await _context.SaveChangesAsync();
        }

        _context.BookingRequests.Add(request);
        await _context.SaveChangesAsync();
        return request;
    }

    public async Task<BookingRequest?> GetBookingRequestByIdAsync(int id)
    {
        return await _context.BookingRequests
            .Include(b => b.Bed).ThenInclude(b => b.Room).ThenInclude(r => r.Block).ThenInclude(blk => blk.Dorm)
            .Include(b => b.Term)
            .Include(b => b.Student).ThenInclude(s => s.User)
            .Include(b => b.ProcessedBy).ThenInclude(p => p.User)
            .Include(b => b.Invoices)
            .FirstOrDefaultAsync(b => b.Id == id);
    }

    public async Task<List<BookingRequest>> GetAllForManagerAsync(string? status)
    {
        await FUD.Services.Payments.PendingBookingPaymentCleaner.PurgeExpiredPendingBookingsAsync(
            _context, DateTime.Now, DateTime.UtcNow.AddHours(7));

        var query = _context.BookingRequests
            .AsNoTracking()
            .Include(b => b.Bed).ThenInclude(b => b.Room).ThenInclude(r => r.Block).ThenInclude(blk => blk.Dorm)
            .Include(b => b.Term)
            .Include(b => b.Student).ThenInclude(s => s.User)
            .Include(b => b.ProcessedBy).ThenInclude(p => p.User)
            .AsQueryable();

        if (!string.IsNullOrWhiteSpace(status) && status != "All")
        {
            query = query.Where(b => b.Status == status);
        }

        return await query.OrderByDescending(b => b.CreatedTime).ToListAsync();
    }

    public async Task ApproveBookingAsync(int bookingId, int managerId)
    {
        var booking = await _context.BookingRequests
            .Include(b => b.Bed)
            .Include(b => b.Term)
            .FirstOrDefaultAsync(b => b.Id == bookingId);

        if (booking == null)
            throw new KeyNotFoundException("Không tìm thấy đơn đặt phòng.");

        if (booking.Status != "Pending")
            throw new InvalidOperationException($"Đơn đặt phòng đang ở trạng thái '{booking.Status}', không thể phê duyệt.");

        // Check if bed is still free (exclude this booking itself from collision check)
        var isFree = await IsBedAvailableForTermAsync(booking.BedId, booking.TermId, bookingId);
        if (!isFree)
            throw new InvalidOperationException("Giường này hiện không còn trống cho học kỳ này.");

        // Ensure manager record exists in Managers table to avoid FK error
        var managerExists = await _context.Managers.AnyAsync(m => m.UserId == managerId);
        if (!managerExists)
        {
            _context.Managers.Add(new Manager { UserId = managerId });
            await _context.SaveChangesAsync();
        }

        booking.Status = "Approved";
        booking.ProcessedById = managerId;
        booking.ProcessedTime = DateTime.UtcNow.AddHours(7);

        // Update Bed status to Holding
        booking.Bed.Status = "Holding";

        // Create Residency
        var residency = new Residency
        {
            StudentId = booking.StudentId,
            BedId = booking.BedId,
            TermId = booking.TermId,
            SourceBookingId = booking.Id,
            RegistrationType = "Booking",
            Status = "Reserved",
            CheckInDate = null,
            PlannedCheckOutDate = booking.Term.EndDate
        };
        _context.Residencies.Add(residency);

        await _context.SaveChangesAsync();
    }

    public async Task RejectBookingAsync(int bookingId, int managerId, string reason)
    {
        var booking = await _context.BookingRequests.FirstOrDefaultAsync(b => b.Id == bookingId);

        if (booking == null)
            throw new KeyNotFoundException("Không tìm thấy đơn đặt phòng.");

        if (booking.Status != "Pending")
            throw new InvalidOperationException($"Đơn đặt phòng đang ở trạng thái '{booking.Status}', không thể từ chối.");

        // Ensure manager record exists in Managers table
        var managerExists = await _context.Managers.AnyAsync(m => m.UserId == managerId);
        if (!managerExists)
        {
            _context.Managers.Add(new Manager { UserId = managerId });
            await _context.SaveChangesAsync();
        }

        booking.Status = "Rejected";
        booking.RejectReason = reason;
        booking.ProcessedById = managerId;
        booking.ProcessedTime = DateTime.UtcNow.AddHours(7);

        await _context.SaveChangesAsync();
    }

    private async Task<List<int>> GetUnavailableBedIdsAsync(int termId)
    {
        await FUD.Services.Payments.PendingBookingPaymentCleaner.PurgeExpiredPendingBookingsAsync(
            _context, DateTime.Now, DateTime.UtcNow.AddHours(7));

        var residencyBeds = await _context.Residencies
            .AsNoTracking()
            .Where(r => r.TermId == termId && (r.Status == "Active" || r.Status == "Reserved"))
            .Select(r => r.BedId)
            .ToListAsync();

        var bookingBeds = await _context.BookingRequests
            .AsNoTracking()
            .Where(b => b.TermId == termId && (b.Status == "Pending Payment" || b.Status == "Pending" || b.Status == "Approved" || b.Status == "Completed"))
            .Select(b => b.BedId)
            .ToListAsync();

        var transferBeds = await _context.BedTransferRequests
            .AsNoTracking()
            .Where(bt => bt.Request.TermId == termId && (bt.Request.Status == "Pending" || bt.Request.Status == "Approved"))
            .Select(bt => bt.ToBedId)
            .ToListAsync();

        return residencyBeds.Concat(bookingBeds).Concat(transferBeds).Distinct().ToList();
    }
}

