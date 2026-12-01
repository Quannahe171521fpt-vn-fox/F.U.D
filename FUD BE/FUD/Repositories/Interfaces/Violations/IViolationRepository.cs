using FUD.DTOs.Violations;
using FUD.Models;

namespace FUD.Repositories.Interfaces.Violations
{
    public interface IViolationRepository
    {
        Task<List<ViolationType>> GetViolationTypesAsync();
        Task<List<Residency>> GetActiveResidenciesByRoomIdAsync(int roomId);
        Task<Student?> GetStudentByCodeAsync(string studentCode);
        Task<Residency?> GetCurrentResidencyByStudentIdAsync(int studentId);
        Task<bool> RoomExistsAsync(int roomId);
        Task<string> GenerateViolationCodeAsync();
        Task AddViolationsAsync(IEnumerable<Violation> violations);
        Task<List<Violation>> GetViolationsAsync(int? roomId = null, int? studentId = null, string? status = null, int? dormId = null);
        Task<int?> GetGuardDormIdAsync(int guardUserId);
        Task<int?> GetRoomDormIdAsync(int roomId);
        Task<Violation?> GetViolationByIdAsync(int id);
        Task<Violation?> GetViolationByCodeAsync(string code);
        Task UpdateViolationAsync(Violation violation);
        Task BatchFinalizeViolationsAsync(IEnumerable<int> violationIds, string finalLevel, DateTime finalizedTime);
        Task<User?> GetUserByIdAsync(int userId);
        Task UpdateUserAsync(User user);
        Task<int> GetStudentPriorViolationsCountAsync(int studentId, int currentViolationId);
        Task<List<BlockForViolationDto>> GetBlocksByGuardDormAsync(int guardUserId);
        Task<List<string>> GetManagerEmailsAsync();
        Task<Dictionary<int, string>> GetStudentEmailsByIdsAsync(IEnumerable<int> studentIds);
    }
}
