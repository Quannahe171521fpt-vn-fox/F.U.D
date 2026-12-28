using System.Collections.Generic;
using System.Threading.Tasks;
using FUD.DTOs.Checkin;

namespace FUD.Services.Interfaces.Checkin
{
    public interface ICheckinService
    {
        Task<List<PendingCheckinStudentDto>> GetPendingStudentsAsync(int? blockId = null, int? roomId = null, string? search = null, int? guardUserId = null);
        Task<List<RoomEquipmentCheckinDto>> GetRoomEquipmentsAsync(int roomId, int? bedId = null, int? guardUserId = null);
        Task<StudentCheckinConfirmationResponseDto> VerifyStudentCheckinConfirmationAsync(int guardUserId, VerifyStudentCheckinConfirmationDto dto);
        Task<CheckinHandoverResponseDto> CompleteCheckinAsync(int guardUserId, CreateCheckinHandoverDto dto);
        Task<CheckinHandoverResponseDto> TroubleshootByManagerAsync(int managerUserId, int handoverId, ManagerTroubleshootCheckinDto? dto = null);
        Task<CheckinHandoverResponseDto> GuardConfirmCheckinAsync(int guardUserId, int handoverId);
        Task<CheckinHandoverResponseDto> ManagerCheckRecordAsync(int managerUserId, int handoverId, ManagerCheckRecordDto? dto = null);
        Task<List<CheckinHandoverResponseDto>> GetCheckinHistoryAsync(int? blockId = null, int? roomId = null, string? search = null, int? guardUserId = null);
        Task<List<CheckinHandoverResponseDto>> GetStudentCheckinsAsync(int studentUserId);
        Task<CheckinHandoverResponseDto?> GetCheckinByIdAsync(int id, int? callerUserId = null, bool isManagerOrAdmin = true, bool isGuard = false);
    }
}
