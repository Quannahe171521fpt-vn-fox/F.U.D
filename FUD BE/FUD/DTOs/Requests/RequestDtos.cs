using System;
using System.Collections.Generic;
using Microsoft.AspNetCore.Http;

namespace FUD.DTOs.Requests
{
    public class CreateRequestDto
    {
        public string RequestType { get; set; } = null!; // BedTransfer, Checkout, Others
        public int? TermId { get; set; }
        public string? Reason { get; set; }

        // Dành cho chuyển giường (BedTransfer)
        public int? ToBedId { get; set; }
        public DateOnly? TransferDate { get; set; }

        // Dành cho trả phòng (Checkout)
        public DateOnly? ExpectedCheckOutDate { get; set; }
        public bool IsExceptionalCase { get; set; }
        public string? ExceptionNote { get; set; }

        // Dành cho khiếu nại Complaint
        public string? TargetType { get; set; } // Violation, Handover, Invoice
        public int? TargetViolationId { get; set; }
        public string? Content { get; set; }
        public List<IFormFile>? Evidences { get; set; }
    }

    public class ProcessRequestDto
    {
        public string Decision { get; set; } = null!; // Approved, Rejected, Completed
        public string? Note { get; set; }
        public string? AdjustedLevel { get; set; } // Mức phạt điều chỉnh nếu duyệt khiếu nại vi phạm (Nhắc nhở, Khiển trách, Cảnh cáo...)
        public int? AssignedGuardId { get; set; } // Bảo vệ được phân công kiểm tra phòng khi duyệt chuyển giường / trả phòng (Bước 1)
        public DateOnly? TransferDate { get; set; } // Ngày chuyển dự kiến xác nhận khi duyệt
        public DateOnly? ExpectedCheckOutDate { get; set; } // Ngày trả phòng dự kiến xác nhận khi duyệt
        public DateOnly? ActualCheckOutDate { get; set; } // Ngày trả phòng thực tế chốt khi quyết toán Check-out
        public bool ReplaceDamageItems { get; set; } // true khi gửi từ màn Quyết toán Full-page (cho phép thêm/sửa/xóa dòng hư hỏng)
        public List<CheckoutItemCompensationInputDto>? ItemCompensations { get; set; }
    }

    public class CheckoutItemCompensationInputDto
    {
        public int? HandoverItemId { get; set; }
        public int? EquipmentId { get; set; }
        public string? ItemCondition { get; set; } // Damaged, Missing
        public string? Description { get; set; }
        public decimal CompensationAmount { get; set; }
        public List<string>? PhotoUrls { get; set; }
    }

    public class RequestItemDto
    {
        public int Id { get; set; }
        public string RequestCode { get; set; } = string.Empty;
        public int StudentId { get; set; }
        public string StudentName { get; set; } = string.Empty;
        public string StudentCode { get; set; } = string.Empty;
        public string RoomInfo { get; set; } = string.Empty;
        public string RequestType { get; set; } = string.Empty;
        public string Status { get; set; } = string.Empty;
        public string? Reason { get; set; }
        public string? RejectReason { get; set; }
        public DateTime CreatedTime { get; set; }
        public DateTime? ProcessedTime { get; set; }
        public string? ProcessedByName { get; set; }

        // Thông tin BedTransfer nếu có
        public BedTransferDetailDto? BedTransfer { get; set; }

        // Thông tin Checkout nếu có
        public CheckoutDetailDto? Checkout { get; set; }

        // Trạng thái tài khoản của sinh viên
        public string? StudentAccountStatus { get; set; }
        public string? SuspensionReason { get; set; }
    }

    public class BedTransferDetailDto
    {
        public int FromResidencyId { get; set; }
        public int FromBedId { get; set; }
        public int FromRoomId { get; set; }
        public int FromDormId { get; set; }
        public string FromBedCode { get; set; } = string.Empty;
        public string FromRoomNumber { get; set; } = string.Empty;
        public string FromBlockCode { get; set; } = string.Empty;
        public string FromBlockName { get; set; } = string.Empty;
        public string FromDormName { get; set; } = string.Empty;
        public int ToBedId { get; set; }
        public string ToBedCode { get; set; } = string.Empty;
        public string ToRoomNumber { get; set; } = string.Empty;
        public string ToBlockCode { get; set; } = string.Empty;
        public string ToBlockName { get; set; } = string.Empty;
        public string ToDormName { get; set; } = string.Empty;
        public string ToRoomTypeName { get; set; } = string.Empty;
        public string TransferReason { get; set; } = string.Empty;
        public DateOnly? TransferDate { get; set; }
        public decimal? OldBedDailyRate { get; set; }
        public decimal? NewBedDailyRate { get; set; }
        public int? DaysStayed { get; set; }
        public int? DaysRemaining { get; set; }
        public decimal? OldBedAmount { get; set; }
        public decimal? NewBedAmount { get; set; }
        public decimal? AmountAlreadyPaid { get; set; }
        public decimal? TotalAmount { get; set; }
        public decimal? PriceDifference { get; set; }
        public int? AssignedGuardId { get; set; }
        public string? AssignedGuardName { get; set; }
        public string? AssignedGuardCode { get; set; }
        public int? ReviewedById { get; set; }
        public DateTime? ReviewedTime { get; set; }
        public int? NewResidencyId { get; set; }
        public BedTransferHandoverInfoDto? Handover { get; set; }
        public List<BedTransferMeterReadingDto> MeterReadings { get; set; } = new();
        public decimal? UtilityShareAmount { get; set; }
        public decimal? EquipmentCompensationAmount { get; set; }
        public decimal? TotalOutstandingAmount { get; set; }
        public decimal? RefundDueAmount { get; set; }
        public List<BedTransferInvoiceSummaryDto> Invoices { get; set; } = new();
    }

    public class BedTransferHandoverInfoDto
    {
        public int Id { get; set; }
        public string HandoverCode { get; set; } = string.Empty;
        public string Status { get; set; } = string.Empty;
        public string InspectorName { get; set; } = string.Empty;
        public string? InspectionNote { get; set; }
        public decimal TotalCompensation { get; set; }
        public bool StudentAcceptedFlag { get; set; }
        public DateTime? StudentAcceptedTime { get; set; }
        public DateTime? CompletedTime { get; set; }
        public List<BedTransferHandoverItemDto> Items { get; set; } = new();
    }

    public class BedTransferHandoverItemDto
    {
        public int Id { get; set; }
        public int EquipmentId { get; set; }
        public string EquipmentCode { get; set; } = string.Empty;
        public string EquipmentName { get; set; } = string.Empty;
        public string Category { get; set; } = string.Empty;
        public string ItemCondition { get; set; } = string.Empty;
        public string? Description { get; set; }
        public decimal CompensationAmount { get; set; }
        public List<string> PhotoUrls { get; set; } = new();
    }

    public class BedTransferMeterReadingDto
    {
        public int Id { get; set; }
        public string MeterType { get; set; } = string.Empty; // Electricity, Water
        public decimal PreviousValue { get; set; }
        public decimal CurrentValue { get; set; }
        public decimal Consumption { get; set; }
        public decimal FreeQuota { get; set; }
        public decimal BillableConsumption { get; set; }
        public decimal UnitPrice { get; set; }
        public decimal TotalCost { get; set; }
        public decimal StudentShareCost { get; set; }
        public int ResidentCount { get; set; }
        public DateTime RecordedTime { get; set; }
        public string? Note { get; set; }
        public string? EvidenceImageUrl { get; set; }
    }

    public class BedTransferInvoiceSummaryDto
    {
        public int Id { get; set; }
        public string InvoiceNumber { get; set; } = string.Empty;
        public string InvoiceType { get; set; } = string.Empty;
        public string Status { get; set; } = string.Empty;
        public decimal TotalAmount { get; set; }
        public DateOnly IssueDate { get; set; }
        public DateOnly? DueDate { get; set; }
        public string? Description { get; set; }
    }

    public class GuardLookupDto
    {
        public int UserId { get; set; }
        public string FullName { get; set; } = string.Empty;
        public string GuardCode { get; set; } = string.Empty;
        public string? PhoneNumber { get; set; }
        public int AssignedDormId { get; set; }
        public string AssignedDormName { get; set; } = string.Empty;
    }

    public class TransferInspectionTaskDto
    {
        public int RequestId { get; set; }
        public string RequestCode { get; set; } = string.Empty;
        public string Status { get; set; } = string.Empty;
        public int StudentId { get; set; }
        public string StudentName { get; set; } = string.Empty;
        public string StudentCode { get; set; } = string.Empty;
        public string? StudentPhone { get; set; }
        public int FromResidencyId { get; set; }
        public string FromDormName { get; set; } = string.Empty;
        public string FromBlockName { get; set; } = string.Empty;
        public int FromRoomId { get; set; }
        public string FromRoomNumber { get; set; } = string.Empty;
        public int FromBedId { get; set; }
        public string FromBedCode { get; set; } = string.Empty;
        public string ToDormName { get; set; } = string.Empty;
        public string ToBlockName { get; set; } = string.Empty;
        public string ToRoomNumber { get; set; } = string.Empty;
        public string ToBedCode { get; set; } = string.Empty;
        public DateOnly? TransferDate { get; set; }
        public string TransferReason { get; set; } = string.Empty;
        public int? AssignedGuardId { get; set; }
        public string? AssignedGuardName { get; set; }
        public decimal PreviousElectricityReading { get; set; }
        public decimal PreviousWaterReading { get; set; }
        public decimal ElectricityUnitPrice { get; set; }
        public decimal WaterUnitPrice { get; set; }
        public decimal ElectricityFreeQuota { get; set; }
        public decimal WaterFreeQuota { get; set; }
        public int ActiveResidentCount { get; set; }
        public bool HandoverCompleted { get; set; }
        public BedTransferHandoverInfoDto? Handover { get; set; }
        public List<BedTransferMeterReadingDto> MeterReadings { get; set; } = new();
    }

    public class VerifyStudentInspectionConfirmationDto
    {
        public string Password { get; set; } = string.Empty;
    }

    public class StudentInspectionConfirmationResponseDto
    {
        public bool Verified { get; set; }
        public string ConfirmationToken { get; set; } = string.Empty;
        public DateTime ExpiresAtUtc { get; set; }
        public string StudentName { get; set; } = string.Empty;
        public string StudentCode { get; set; } = string.Empty;
    }

    public class SubmitTransferInspectionDto
    {
        public bool GuardConfirmed { get; set; }
        public string? StudentConfirmationToken { get; set; }
        public decimal CurrentElectricityReading { get; set; }
        public decimal CurrentWaterReading { get; set; }
        public string? ElectricityEvidenceImageUrl { get; set; }
        public string? WaterEvidenceImageUrl { get; set; }
        public string? Note { get; set; }
        public List<TransferInspectionItemInputDto> Items { get; set; } = new();
    }

    public class TransferInspectionItemInputDto
    {
        public int EquipmentId { get; set; }
        public string ItemCondition { get; set; } = "Good"; // Good, Damaged, Missing
        public string? Description { get; set; }
        public decimal CompensationAmount { get; set; }
    }

    public class BedTransferContextDto
    {
        public bool Eligible { get; set; }
        public string? IneligibleReason { get; set; }
        public CurrentResidencyTransferDto? CurrentResidency { get; set; }
        public List<AvailableTransferBedDto> AvailableBeds { get; set; } = new();
    }

    public class CurrentResidencyTransferDto
    {
        public int ResidencyId { get; set; }
        public int TermId { get; set; }
        public string TermName { get; set; } = string.Empty;
        public string AcademicYear { get; set; } = string.Empty;
        public DateOnly TermStartDate { get; set; }
        public DateOnly TermEndDate { get; set; }
        public string DormName { get; set; } = string.Empty;
        public string BlockCode { get; set; } = string.Empty;
        public string BlockName { get; set; } = string.Empty;
        public int RoomId { get; set; }
        public string RoomNumber { get; set; } = string.Empty;
        public string RoomTypeName { get; set; } = string.Empty;
        public int BedId { get; set; }
        public string BedCode { get; set; } = string.Empty;
        public string? PositionInRoom { get; set; }
        public DateOnly? CheckInDate { get; set; }
        public decimal? CurrentTermPrice { get; set; }
    }

    public class AvailableTransferBedDto
    {
        public int BedId { get; set; }
        public string BedCode { get; set; } = string.Empty;
        public string? PositionInRoom { get; set; }
        public int RoomId { get; set; }
        public string RoomNumber { get; set; } = string.Empty;
        public int? FloorLevel { get; set; }
        public int RoomTypeId { get; set; }
        public string RoomTypeName { get; set; } = string.Empty;
        public int BedCapacity { get; set; }
        public int BlockId { get; set; }
        public string BlockCode { get; set; } = string.Empty;
        public string BlockName { get; set; } = string.Empty;
        public int DormId { get; set; }
        public string DormCode { get; set; } = string.Empty;
        public string DormName { get; set; } = string.Empty;
        public decimal? TermPrice { get; set; }
    }

    public class ComplaintDetailDto
    {
        public string TargetType { get; set; } = string.Empty;
        public int? ViolationId { get; set; }
        public string? ViolationCode { get; set; }
        public string? ViolationTypeName { get; set; }
        public string? InitialLevel { get; set; }
        public string? FinalLevel { get; set; }
        public string? ViolationStatus { get; set; }
        public string Content { get; set; } = string.Empty;
        public string? ResolutionNote { get; set; }
        public List<string> Evidences { get; set; } = new List<string>();
    }

    public class CheckoutContextDto
    {
        public bool Eligible { get; set; }
        public string? IneligibleReason { get; set; }
        public bool HasOverdueInvoices { get; set; }
        public CurrentResidencyTransferDto? CurrentResidency { get; set; }
    }

    public class CheckoutDetailDto
    {
        public int ResidencyId { get; set; }
        public int BedId { get; set; }
        public int RoomId { get; set; }
        public int DormId { get; set; }
        public string BedCode { get; set; } = string.Empty;
        public string RoomNumber { get; set; } = string.Empty;
        public string BlockCode { get; set; } = string.Empty;
        public string BlockName { get; set; } = string.Empty;
        public string DormName { get; set; } = string.Empty;
        public DateOnly ExpectedCheckOutDate { get; set; }
        public DateOnly? ActualCheckOutDate { get; set; }
        public bool IsExceptionalCase { get; set; }
        public string? ExceptionNote { get; set; }
        public bool IsExpiredStayCheckout { get; set; }
        public int? AssignedGuardId { get; set; }
        public string? AssignedGuardName { get; set; }
        public string? AssignedGuardCode { get; set; }
        public int? ReviewedById { get; set; }
        public DateTime? ReviewedTime { get; set; }
        public BedTransferHandoverInfoDto? Handover { get; set; }
        public List<BedTransferMeterReadingDto> MeterReadings { get; set; } = new();
        public decimal? UtilityShareAmount { get; set; }
        public decimal? EquipmentCompensationAmount { get; set; }
        public decimal? TotalOutstandingAmount { get; set; }
        public List<BedTransferInvoiceSummaryDto> Invoices { get; set; } = new();
    }

    public class CheckoutInspectionTaskDto
    {
        public int RequestId { get; set; }
        public string RequestCode { get; set; } = string.Empty;
        public string Status { get; set; } = string.Empty;
        public int StudentId { get; set; }
        public string StudentName { get; set; } = string.Empty;
        public string StudentCode { get; set; } = string.Empty;
        public string? StudentPhone { get; set; }
        public int ResidencyId { get; set; }
        public string DormName { get; set; } = string.Empty;
        public string BlockName { get; set; } = string.Empty;
        public int RoomId { get; set; }
        public string RoomNumber { get; set; } = string.Empty;
        public int BedId { get; set; }
        public string BedCode { get; set; } = string.Empty;
        public DateOnly ExpectedCheckOutDate { get; set; }
        public string Reason { get; set; } = string.Empty;
        public bool IsExpiredStayCheckout { get; set; }
        public int? AssignedGuardId { get; set; }
        public string? AssignedGuardName { get; set; }
        public decimal PreviousElectricityReading { get; set; }
        public decimal PreviousWaterReading { get; set; }
        public decimal ElectricityUnitPrice { get; set; }
        public decimal WaterUnitPrice { get; set; }
        public int ActiveResidentCount { get; set; }
        public bool HandoverCompleted { get; set; }
        public BedTransferHandoverInfoDto? Handover { get; set; }
        public List<BedTransferMeterReadingDto> MeterReadings { get; set; } = new();
    }

    public class SubmitCheckoutInspectionDto
    {
        public bool BelongingsCleared { get; set; }
        public bool GuardConfirmed { get; set; }
        public string? StudentConfirmationToken { get; set; }
        public bool WitnessConfirmed { get; set; } = true;
        public decimal CurrentElectricityReading { get; set; }
        public decimal CurrentWaterReading { get; set; }
        public string? ElectricityEvidenceImageUrl { get; set; }
        public string? WaterEvidenceImageUrl { get; set; }
        public string? Note { get; set; }
        public List<TransferInspectionItemInputDto> Items { get; set; } = new();
    }

    // ==================== QUYẾT TOÁN CHECK-OUT FULL-PAGE (POOLED + PRORATE) ====================

    public class CheckoutSettlementDto
    {
        public int RequestId { get; set; }
        public string RequestCode { get; set; } = string.Empty;
        public string Status { get; set; } = string.Empty;
        public string? Reason { get; set; }
        public string? RejectReason { get; set; }
        public string? ManagerNote { get; set; }

        public int StudentId { get; set; }
        public string StudentName { get; set; } = string.Empty;
        public string StudentCode { get; set; } = string.Empty;
        public string? StudentEmail { get; set; }
        public string? StudentPhone { get; set; }

        public int ResidencyId { get; set; }
        public int DormId { get; set; }
        public string DormName { get; set; } = string.Empty;
        public string BlockCode { get; set; } = string.Empty;
        public string BlockName { get; set; } = string.Empty;
        public int RoomId { get; set; }
        public string RoomNumber { get; set; } = string.Empty;
        public int BedId { get; set; }
        public string BedCode { get; set; } = string.Empty;

        public int TermId { get; set; }
        public string TermName { get; set; } = string.Empty;
        public string AcademicYear { get; set; } = string.Empty;
        public DateOnly TermStartDate { get; set; }
        public DateOnly TermEndDate { get; set; }

        public DateOnly CheckInDate { get; set; }
        public DateOnly ExpectedCheckOutDate { get; set; }
        public DateOnly ActualCheckOutDate { get; set; }

        public bool HandoverCompleted { get; set; }
        public int? HandoverId { get; set; }
        public string? HandoverCode { get; set; }
        public string? InspectorName { get; set; }
        public DateTime? InspectionCompletedTime { get; set; }
        public string? InspectionNote { get; set; }

        public CheckoutUtilitySummaryDto Electricity { get; set; } = new();
        public CheckoutUtilitySummaryDto Water { get; set; } = new();

        public decimal GrossUtilitySurcharge { get; set; }
        public decimal AlreadyBilledUtilityAmount { get; set; }
        public decimal PayableElectricityAmount { get; set; }
        public decimal PayableWaterAmount { get; set; }
        public decimal PayableUtilityAmount { get; set; }

        public List<CheckoutEquipmentOptionDto> RoomEquipments { get; set; } = new();
        public List<CheckoutDamageItemDto> DamageItems { get; set; } = new();
        public decimal TotalCompensationAmount { get; set; }
        public decimal FinalTotalAmount { get; set; }

        public List<BedTransferInvoiceSummaryDto> Invoices { get; set; } = new();
    }

    public class CheckoutUtilitySummaryDto
    {
        public string MeterType { get; set; } = string.Empty; // Electricity | Water
        public string Unit { get; set; } = string.Empty;      // kWh | m³
        public decimal MonthlyBaseQuota { get; set; }         // 50 | 3
        public decimal UnitPrice { get; set; }
        public List<CheckoutUtilityMonthRowDto> Rows { get; set; } = new();

        // Dòng Tổng cả kỳ (Pooled): Vượt định mức chỉ tính trên tổng cả kỳ, âm gán bằng 0
        public decimal TotalConsumption { get; set; }
        public decimal TotalQuota { get; set; }
        public decimal ExcessConsumption { get; set; }
        public decimal TermSurchargeAmount { get; set; }
    }

    public class CheckoutUtilityMonthRowDto
    {
        public string PeriodLabel { get; set; } = string.Empty; // VD: "T9/2026" hoặc "T11 (01/11 – 15/11)"
        public int TargetMonth { get; set; }
        public int TargetYear { get; set; }
        public DateOnly StartDate { get; set; }
        public DateOnly EndDate { get; set; }
        public int StayedDays { get; set; }
        public int DaysInMonth { get; set; }
        public decimal? StartReading { get; set; }
        public decimal? EndReading { get; set; }
        public decimal RoomConsumption { get; set; }
        public decimal StudentConsumption { get; set; }
        public decimal AppliedQuota { get; set; }
        public int SharedResidentCount { get; set; }
        public bool IsCheckoutCutoff { get; set; }
        public string? Note { get; set; }
        public string? EvidenceImageUrl { get; set; }
    }

    public class CheckoutEquipmentOptionDto
    {
        public int EquipmentId { get; set; }
        public string AssetCode { get; set; } = string.Empty;
        public string EquipmentName { get; set; } = string.Empty;
        public string Category { get; set; } = string.Empty;
        public bool IsBedEquipment { get; set; }
        public string CurrentCondition { get; set; } = string.Empty;
    }

    public class CheckoutDamageItemDto
    {
        public int? HandoverItemId { get; set; }
        public int EquipmentId { get; set; }
        public string EquipmentCode { get; set; } = string.Empty;
        public string EquipmentName { get; set; } = string.Empty;
        public string Category { get; set; } = string.Empty;
        public string ItemCondition { get; set; } = "Damaged"; // Damaged | Missing
        public string? Description { get; set; }
        public decimal CompensationAmount { get; set; }
        public List<string> PhotoUrls { get; set; } = new();
    }

    // ==================== QUẢN LÝ CHECKOUT HẾT HẠN LƯU TRÚ ====================

    public class ExpiredStayCheckoutItemDto
    {
        public int ResidencyId { get; set; }
        public string ResidencyCode { get; set; } = string.Empty;
        public string ResidencyStatus { get; set; } = string.Empty;
        public int StudentId { get; set; }
        public string StudentCode { get; set; } = string.Empty;
        public string StudentName { get; set; } = string.Empty;
        public string StudentGender { get; set; } = string.Empty;
        public string? StudentPhone { get; set; }
        public string? StudentEmail { get; set; }
        public string? StudentAccountStatus { get; set; }

        public int DormId { get; set; }
        public string DormName { get; set; } = string.Empty;
        public int BlockId { get; set; }
        public string BlockCode { get; set; } = string.Empty;
        public string BlockName { get; set; } = string.Empty;
        public int RoomId { get; set; }
        public string RoomNumber { get; set; } = string.Empty;
        public int BedId { get; set; }
        public string BedCode { get; set; } = string.Empty;

        public int TermId { get; set; }
        public string TermName { get; set; } = string.Empty;
        public string AcademicYear { get; set; } = string.Empty;
        public DateOnly TermStartDate { get; set; }
        public DateOnly TermEndDate { get; set; }
        public DateOnly? CheckInDate { get; set; }
        public DateOnly? PlannedCheckOutDate { get; set; }
        public DateOnly? ActualCheckOutDate { get; set; }
        public int OverdueDays { get; set; }

        // Trạng thái trên màn Quản lý Checkout: "ExpiredStay" (Hết hạn lưu trú) | "Processed" (Đã xử lý)
        public string CheckoutState { get; set; } = "ExpiredStay";
        public int? CheckoutRequestId { get; set; }
        public string? CheckoutRequestCode { get; set; }
        public string? CheckoutRequestStatus { get; set; }
        public int? AssignedGuardId { get; set; }
        public string? AssignedGuardName { get; set; }
        public bool HandoverCompleted { get; set; }
        public DateTime? CreatedCheckoutTime { get; set; }
    }

    public class BulkCreateExpiredCheckoutDto
    {
        public List<int>? ResidencyIds { get; set; }
        public string? Note { get; set; }
    }

    public class BulkCreateExpiredCheckoutResultDto
    {
        public int CreatedCount { get; set; }
        public int SkippedCount { get; set; }
        public List<int> CreatedRequestIds { get; set; } = new();
        public string Message { get; set; } = string.Empty;
    }
}

