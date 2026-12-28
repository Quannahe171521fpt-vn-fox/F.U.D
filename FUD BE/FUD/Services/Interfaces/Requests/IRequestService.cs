using System.Collections.Generic;
using System.Threading.Tasks;
using FUD.DTOs.Requests;

namespace FUD.Services.Interfaces.Requests
{
    public interface IRequestService
    {
        Task<List<RequestItemDto>> GetAllRequestsAsync(string? requestType = null, string? status = null);
        Task<List<RequestItemDto>> GetStudentRequestsAsync(int studentId);
        Task<BedTransferContextDto> GetBedTransferContextAsync(int studentId);
        Task<RequestItemDto> CreateRequestAsync(int studentId, CreateRequestDto dto);
        Task<RequestItemDto> ProcessRequestAsync(int requestId, int managerId, ProcessRequestDto dto);
        Task<List<GuardLookupDto>> GetGuardsAsync(int? dormId = null);
        Task<List<TransferInspectionTaskDto>> GetGuardTransferInspectionsAsync(int guardUserId);
        Task<StudentInspectionConfirmationResponseDto> VerifyStudentInspectionConfirmationAsync(int requestId, int guardUserId, string password);
        Task<TransferInspectionTaskDto> SubmitTransferInspectionAsync(int requestId, int guardUserId, SubmitTransferInspectionDto dto);
        Task<CheckoutContextDto> GetCheckoutContextAsync(int studentId);
        Task<RequestItemDto> CancelCheckoutRequestAsync(int requestId, int studentId, string? cancelReason = null);
        Task<List<CheckoutInspectionTaskDto>> GetGuardCheckoutInspectionsAsync(int guardUserId);
        Task<CheckoutInspectionTaskDto> SubmitCheckoutInspectionAsync(int requestId, int guardUserId, SubmitCheckoutInspectionDto dto);
        Task<CheckoutSettlementDto> GetCheckoutSettlementAsync(int requestId, int callerUserId, bool isManagerOrAdmin, DateOnly? actualCheckOutDate = null);
        Task<string> UploadCheckoutDamagePhotoAsync(Microsoft.AspNetCore.Http.IFormFile photo);
        Task<List<ExpiredStayCheckoutItemDto>> GetExpiredStayCheckoutsAsync();
        Task<BulkCreateExpiredCheckoutResultDto> BulkCreateExpiredCheckoutsAsync(int managerId, BulkCreateExpiredCheckoutDto dto);
    }
}
