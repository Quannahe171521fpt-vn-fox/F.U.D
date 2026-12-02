using System.Collections.Generic;
using System.Threading.Tasks;
using FUD.DTOs.Booking;

namespace FUD.Services.Interfaces.Booking;

public interface IBookingService
{
    Task<BookingEligibilityResponseDto> CheckEligibilityAsync(int studentId);
    Task<List<BookingAvailableDormDto>> GetAvailableDormsAsync(int studentId);
    Task<List<BookingAvailableDormDto>> GetAvailableDormsAsync(int studentId, int roomTypeId);
    Task<List<BookingAvailableBlockDto>> GetAvailableBlocksAsync(int studentId, int dormId);
    Task<List<BookingAvailableBlockDto>> GetAvailableBlocksAsync(int studentId, int dormId, int roomTypeId);
    Task<List<BookingAvailableRoomDto>> GetAvailableRoomsAsync(int blockId);
    Task<List<BookingAvailableRoomDto>> GetAvailableRoomsAsync(int blockId, int roomTypeId);
    Task<List<BookingAvailableBedDto>> GetAvailableBedsAsync(int roomId);
    Task<List<BookingRoomTypePriceDto>> GetRoomTypePricesAsync();
    Task<List<BookingRoomTypePriceDto>> GetRoomTypePricesAsync(int studentId);
    Task<BookingRequestResponseDto> CreateBookingAsync(int studentId, CreateBookingRequestDto dto);
    Task<List<BookingRequestManagerDto>> GetAllForManagerAsync(string? status);
    Task<BookingRequestManagerDto> ApproveAsync(int bookingId, int managerId);
    Task<BookingRequestManagerDto> RejectAsync(int bookingId, int managerId, string reason);
}

