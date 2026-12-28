using System;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using FUD.DTOs.Requests;
using FUD.Services.Interfaces.Requests;

namespace FUD.Controllers.Requests
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class RequestsController : ControllerBase
    {
        private readonly IRequestService _requestService;

            public RequestsController(IRequestService requestService)
        {
            _requestService = requestService;
        }

        /// <summary>
        /// Lấy tất cả danh sách đơn yêu cầu (Manager/Admin)
        /// </summary>
        [HttpGet]
        [Authorize(Roles = "Manager,Admin")]
        public async Task<IActionResult> GetAll([FromQuery] string? requestType, [FromQuery] string? status)
        {
            var result = await _requestService.GetAllRequestsAsync(requestType, status);
            return Ok(result);
        }

        /// <summary>
        /// Sinh viên xem danh sách các đơn yêu cầu của chính mình
        /// </summary>
        [HttpGet("my-requests")]
        [Authorize(Roles = "Student")]
        public async Task<IActionResult> GetMyRequests()
        {
            var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirst("sub")?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !int.TryParse(userIdStr, out var studentId))
            {
                return Unauthorized(new { message = "Không xác định được danh tính người dùng." });
            }

            var result = await _requestService.GetStudentRequestsAsync(studentId);
            return Ok(result);
        }

        /// <summary>
        /// Lấy ngữ cảnh chuyển giường (chỗ ở hiện tại, điều kiện gửi đơn và danh sách giường trống phù hợp giới tính)
        /// </summary>
        [HttpGet("bed-transfer/context")]
        [Authorize(Roles = "Student")]
        public async Task<IActionResult> GetBedTransferContext()
        {
            var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirst("sub")?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !int.TryParse(userIdStr, out var studentId))
            {
                return Unauthorized(new { message = "Không xác định được danh tính người dùng." });
            }

            var result = await _requestService.GetBedTransferContextAsync(studentId);
            return Ok(result);
        }

        /// <summary>
        /// Lấy ngữ cảnh trả phòng (chỗ ở hiện tại, điều kiện gửi đơn và khoảng ngày dự kiến trả hợp lệ)
        /// </summary>
        [HttpGet("checkout/context")]
        [Authorize(Roles = "Student")]
        public async Task<IActionResult> GetCheckoutContext()
        {
            var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirst("sub")?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !int.TryParse(userIdStr, out var studentId))
            {
                return Unauthorized(new { message = "Không xác định được danh tính người dùng." });
            }

            var result = await _requestService.GetCheckoutContextAsync(studentId);
            return Ok(result);
        }

        /// <summary>
        /// Sinh viên gửi đơn yêu cầu (Booking, BedTransfer, Checkout, Complaint, Others)
        /// </summary>
        [HttpPost]
        [Authorize(Roles = "Student")]
        [RequestSizeLimit(30 * 1024 * 1024)]
        [RequestFormLimits(MultipartBodyLengthLimit = 30 * 1024 * 1024)]
        public async Task<IActionResult> Create([FromForm] CreateRequestDto dto)
        {
            var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirst("sub")?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !int.TryParse(userIdStr, out var studentId))
            {
                return Unauthorized(new { message = "Không xác định được danh tính người dùng." });
            }

            try
            {
                var result = await _requestService.CreateRequestAsync(studentId, dto);
                return Ok(result);
            }
            catch (UnauthorizedAccessException ex)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = ex.Message });
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or KeyNotFoundException)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception)
            {
                return StatusCode(StatusCodes.Status500InternalServerError, new { message = "Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau." });
            }
        }

        /// <summary>
        /// Danh sách Bảo vệ để Quản lý phân công kiểm tra phòng khi duyệt chuyển giường (Bước 1)
        /// </summary>
        [HttpGet("guards")]
        [Authorize(Roles = "Manager,Admin")]
        public async Task<IActionResult> GetGuards([FromQuery] int? dormId)
        {
            try
            {
                var result = await _requestService.GetGuardsAsync(dormId);
                return Ok(result);
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or KeyNotFoundException)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception)
            {
                return StatusCode(StatusCodes.Status500InternalServerError, new { message = "Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau." });
            }
        }

        /// <summary>
        /// Danh sách nhiệm vụ kiểm tra phòng cũ & chốt điện nước cho Bảo vệ được phân công
        /// </summary>
        [HttpGet("bed-transfer/guard-tasks")]
        [Authorize(Roles = "Guard")]
        public async Task<IActionResult> GetGuardTransferTasks()
        {
            var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirst("sub")?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !int.TryParse(userIdStr, out var guardUserId))
            {
                return Unauthorized(new { message = "Không xác định được danh tính người dùng." });
            }

            try
            {
                var result = await _requestService.GetGuardTransferInspectionsAsync(guardUserId);
                return Ok(result);
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or KeyNotFoundException)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception)
            {
                return StatusCode(StatusCodes.Status500InternalServerError, new { message = "Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau." });
            }
        }

        /// <summary>
        /// Bảo vệ gửi yêu cầu xác thực mật khẩu của sinh viên khi lập biên bản kiểm tra (Trả phòng / Chuyển giường)
        /// </summary>
        [HttpPost("{id}/verify-student-confirmation")]
        [Authorize(Roles = "Guard")]
        public async Task<IActionResult> VerifyStudentInspectionConfirmation(int id, [FromBody] VerifyStudentInspectionConfirmationDto dto)
        {
            var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirst("sub")?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !int.TryParse(userIdStr, out var guardUserId))
            {
                return Unauthorized(new { message = "Không xác định được danh tính người dùng." });
            }

            try
            {
                var result = await _requestService.VerifyStudentInspectionConfirmationAsync(id, guardUserId, dto?.Password ?? string.Empty);
                return Ok(result);
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception)
            {
                return StatusCode(StatusCodes.Status500InternalServerError, new { message = "Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau." });
            }
        }

        /// <summary>
        /// Bảo vệ gửi biên bản kiểm tra thiết bị phòng cũ & chỉ số điện nước cuối cho đơn chuyển giường
        /// </summary>
        [HttpPost("{id}/transfer-inspection")]
        [Authorize(Roles = "Guard")]
        public async Task<IActionResult> SubmitTransferInspection(int id, [FromBody] SubmitTransferInspectionDto dto)
        {
            var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirst("sub")?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !int.TryParse(userIdStr, out var guardUserId))
            {
                return Unauthorized(new { message = "Không xác định được danh tính người dùng." });
            }

            try
            {
                var result = await _requestService.SubmitTransferInspectionAsync(id, guardUserId, dto);
                return Ok(result);
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception)
            {
                return StatusCode(StatusCodes.Status500InternalServerError, new { message = "Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau." });
            }
        }

        /// <summary>
        /// Danh sách sinh viên đã hết hạn lưu trú trong kỳ (không có Keeping / cư trú kỳ kế tiếp) để Quản lý tạo đơn Checkout
        /// </summary>
        [HttpGet("checkout/expired-stays")]
        [Authorize(Roles = "Manager,Admin")]
        public async Task<IActionResult> GetExpiredStayCheckouts()
        {
            try
            {
                var result = await _requestService.GetExpiredStayCheckoutsAsync();
                return Ok(result);
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or KeyNotFoundException)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception)
            {
                return StatusCode(StatusCodes.Status500InternalServerError, new { message = "Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau." });
            }
        }

        /// <summary>
        /// Quản lý tạo đơn Checkout hàng loạt (hoặc theo danh sách chọn) cho sinh viên hết hạn lưu trú và chuyển Bảo vệ kiểm tra
        /// </summary>
        [HttpPost("checkout/expired-stays/bulk-create")]
        [Authorize(Roles = "Manager,Admin")]
        public async Task<IActionResult> BulkCreateExpiredCheckouts([FromBody] BulkCreateExpiredCheckoutDto? dto = null)
        {
            var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirst("sub")?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !int.TryParse(userIdStr, out var managerId))
            {
                return Unauthorized(new { message = "Không xác định được danh tính người dùng." });
            }

            try
            {
                var result = await _requestService.BulkCreateExpiredCheckoutsAsync(managerId, dto ?? new BulkCreateExpiredCheckoutDto());
                return Ok(result);
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or KeyNotFoundException)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception)
            {
                return StatusCode(StatusCodes.Status500InternalServerError, new { message = "Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau." });
            }
        }

        /// <summary>
        /// Danh sách nhiệm vụ kiểm tra trả phòng & chốt điện nước cho Bảo vệ được phân công
        /// </summary>
        [HttpGet("checkout/guard-tasks")]
        [Authorize(Roles = "Guard")]
        public async Task<IActionResult> GetGuardCheckoutTasks()
        {
            var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirst("sub")?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !int.TryParse(userIdStr, out var guardUserId))
            {
                return Unauthorized(new { message = "Không xác định được danh tính người dùng." });
            }

            try
            {
                var result = await _requestService.GetGuardCheckoutInspectionsAsync(guardUserId);
                return Ok(result);
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or KeyNotFoundException)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception)
            {
                return StatusCode(StatusCodes.Status500InternalServerError, new { message = "Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau." });
            }
        }

        /// <summary>
        /// Bảo vệ gửi biên bản kiểm tra trả phòng (xác nhận dọn sạch đồ cá nhân, thiết bị & chỉ số điện nước cuối)
        /// </summary>
        [HttpPost("{id}/checkout-inspection")]
        [Authorize(Roles = "Guard")]
        public async Task<IActionResult> SubmitCheckoutInspection(int id, [FromBody] SubmitCheckoutInspectionDto dto)
        {
            var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirst("sub")?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !int.TryParse(userIdStr, out var guardUserId))
            {
                return Unauthorized(new { message = "Không xác định được danh tính người dùng." });
            }

            try
            {
                var result = await _requestService.SubmitCheckoutInspectionAsync(id, guardUserId, dto);
                return Ok(result);
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception)
            {
                return StatusCode(StatusCodes.Status500InternalServerError, new { message = "Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau." });
            }
        }

        /// <summary>
        /// Sinh viên chủ động hủy đơn trả phòng khi Bảo vệ chưa lập biên bản kiểm tra
        /// </summary>
        [HttpPost("{id}/cancel")]
        [Authorize(Roles = "Student")]
        public async Task<IActionResult> CancelCheckout(int id, [FromBody] ProcessRequestDto? dto = null)
        {
            var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirst("sub")?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !int.TryParse(userIdStr, out var studentId))
            {
                return Unauthorized(new { message = "Không xác định được danh tính người dùng." });
            }

            try
            {
                var result = await _requestService.CancelCheckoutRequestAsync(id, studentId, dto?.Note);
                return Ok(result);
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (UnauthorizedAccessException ex)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return Conflict(new { message = ex.Message });
            }
            catch (Exception)
            {
                return StatusCode(StatusCodes.Status500InternalServerError, new { message = "Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau." });
            }
        }

        /// <summary>
        /// Lấy bảng quyết toán Check-out theo kỳ (Pooled + Prorate ngày lẻ + danh sách hư hỏng) — chỉ đọc, không đổi trạng thái Pending
        /// </summary>
        [HttpGet("{id}/checkout-settlement")]
        [Authorize(Roles = "Manager,Student")]
        public async Task<IActionResult> GetCheckoutSettlement(int id, [FromQuery] DateOnly? actualCheckOutDate = null)
        {
            var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirst("sub")?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !int.TryParse(userIdStr, out var userId))
            {
                return Unauthorized(new { message = "Không xác định được danh tính người dùng." });
            }

            var isManagerOrAdmin = User.IsInRole("Manager") || User.IsInRole("Admin");

            try
            {
                var result = await _requestService.GetCheckoutSettlementAsync(id, userId, isManagerOrAdmin, actualCheckOutDate);
                return Ok(result);
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (UnauthorizedAccessException ex)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = ex.Message });
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception)
            {
                return StatusCode(StatusCodes.Status500InternalServerError, new { message = "Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau." });
            }
        }

        /// <summary>
        /// Tải ảnh minh chứng hư hỏng thiết bị trên màn Quyết toán Check-out
        /// </summary>
        [HttpPost("checkout/damage-photo")]
        [Authorize(Roles = "Manager,Guard")]
        [RequestSizeLimit(10 * 1024 * 1024)]
        public async Task<IActionResult> UploadCheckoutDamagePhoto(Microsoft.AspNetCore.Http.IFormFile photo)
        {
            try
            {
                var url = await _requestService.UploadCheckoutDamagePhotoAsync(photo);
                return Ok(new { url });
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception)
            {
                return StatusCode(StatusCodes.Status500InternalServerError, new { message = "Không thể tải ảnh minh chứng lên hệ thống." });
            }
        }

        /// <summary>
        /// Quản lý (Manager) xử lý phê duyệt hoặc từ chối đơn yêu cầu
        /// </summary>
        [HttpPost("{id}/process")]
        [Authorize(Roles = "Manager")]
        public async Task<IActionResult> Process(int id, [FromBody] ProcessRequestDto dto)
        {
            var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirst("sub")?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !int.TryParse(userIdStr, out var managerId))
            {
                return Unauthorized(new { message = "Không xác định được danh tính người dùng." });
            }

            try
            {
                var result = await _requestService.ProcessRequestAsync(id, managerId, dto);
                return Ok(result);
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception)
            {
                return StatusCode(StatusCodes.Status500InternalServerError, new { message = "Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau." });
            }
        }
    }
}

