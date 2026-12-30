using System;
using System.Security.Claims;
using System.Threading.Tasks;
using FUD.Common;
using FUD.DTOs.Auth;
using FUD.Services.Interfaces;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Hosting;

namespace FUD.Controllers;

[Route("api/auth")]
[ApiController]
public class AuthController : ControllerBase
{
    private readonly IAuthService _authService;
    private readonly IWebHostEnvironment? _env;

    public AuthController(IAuthService authService, IWebHostEnvironment? env = null)
    {
        _authService = authService;
        _env = env;
    }

    [HttpPost("login")]
    [AllowAnonymous]
    [EnableRateLimiting("LoginPolicy")]
    public async Task<IActionResult> Login([FromBody] LoginRequestDto dto)
    {
        try
        {
            var clientIp = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";
            var result = await _authService.LoginWithCredentialsAsync(dto, clientIp);
            SetRefreshTokenCookie(result.RawRefreshToken, result.CookieExpiresAt);
            return Ok(ApiResponse<AuthResponseDto>.Ok(result.Response, "Đăng nhập thành công"));
        }
        catch (UnauthorizedAccessException ex)
        {
            return Unauthorized(ApiResponse.Fail(ex.Message));
        }
        catch (InvalidOperationException ex)
        {
            return StatusCode(StatusCodes.Status429TooManyRequests, ApiResponse.Fail(ex.Message));
        }
    }

    [HttpPost("google-login")]
    [AllowAnonymous]
    [EnableRateLimiting("LoginPolicy")]
    public async Task<IActionResult> GoogleLogin([FromBody] GoogleLoginRequestDto dto)
    {
        try
        {
            var clientIp = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";
            var result = await _authService.LoginWithGoogleAsync(dto, clientIp);
            SetRefreshTokenCookie(result.RawRefreshToken, result.CookieExpiresAt);
            return Ok(ApiResponse<AuthResponseDto>.Ok(result.Response, "Đăng nhập Google thành công"));
        }
        catch (UnauthorizedAccessException ex)
        {
            return Unauthorized(ApiResponse.Fail(ex.Message));
        }
    }

    [HttpPost("refresh")]
    [AllowAnonymous]
    [EnableRateLimiting("RefreshPolicy")]
    public async Task<IActionResult> Refresh()
    {
        if (!Request.Cookies.TryGetValue("fud_refresh_token", out var rawRefreshToken) || string.IsNullOrEmpty(rawRefreshToken))
            return Unauthorized(ApiResponse.Fail("Không tìm thấy refresh token trong cookie."));

        try
        {
            var clientIp = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";
            var result = await _authService.RotateRefreshTokenAsync(rawRefreshToken, clientIp);
            if (!string.IsNullOrEmpty(result.RawRefreshToken) && result.CookieExpiresAt.HasValue)
            {
                SetRefreshTokenCookie(result.RawRefreshToken, result.CookieExpiresAt.Value);
            }
            return Ok(ApiResponse<RefreshResponseDto>.Ok(result.Response));
        }
        catch (UnauthorizedAccessException ex)
        {
            Response.Cookies.Delete("fud_refresh_token", GetCookieOptions());
            return Unauthorized(ApiResponse.Fail(ex.Message));
        }
    }

    [HttpPost("logout")]
    [AllowAnonymous]
    public async Task<IActionResult> Logout()
    {
        var clientIp = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        if (Request.Cookies.TryGetValue("fud_refresh_token", out var rawRefreshToken) && !string.IsNullOrEmpty(rawRefreshToken))
        {
            await _authService.RevokeRefreshTokenAsync(rawRefreshToken, clientIp);
        }

        Response.Cookies.Delete("fud_refresh_token", GetCookieOptions());
        return Ok(ApiResponse.Ok("Đăng xuất thành công"));
    }

    [HttpGet("me")]
    [Authorize]
    public async Task<IActionResult> GetCurrentUser()
    {
        var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier) 
            ?? User.FindFirstValue("sub") 
            ?? User.FindFirstValue("nameid");
        if (!int.TryParse(userIdStr, out var userId))
            return Unauthorized(ApiResponse.Fail("Token không hợp lệ"));

        var userInfo = await _authService.GetCurrentUserAsync(userId);
        return Ok(ApiResponse<UserInfoDto>.Ok(userInfo));
    }

    [HttpPost("change-student-password")]
    [Authorize(Policy = "RequireStudent")]
    public async Task<IActionResult> ChangeStudentPassword([FromBody] ChangeStudentPasswordDto dto)
    {
        if (string.Equals(User.FindFirstValue("imp"), "true", StringComparison.OrdinalIgnoreCase))
        {
            return StatusCode(StatusCodes.Status403Forbidden,
                ApiResponse.Fail("Không thể đổi mã xác nhận khi đang trong phiên đăng nhập hộ sinh viên."));
        }

        var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub")
            ?? User.FindFirstValue("nameid");
        if (!int.TryParse(userIdStr, out var userId))
            return Unauthorized(ApiResponse.Fail("Token không hợp lệ"));

        try
        {
            var clientIp = HttpContext?.Connection?.RemoteIpAddress?.ToString() ?? "unknown";
            var result = await _authService.ChangeStudentPasswordAsync(userId, dto, clientIp);
            return Ok(ApiResponse<ChangeStudentPasswordResponseDto>.Ok(result, "Đổi mã xác nhận thành công."));
        }
        catch (ForbiddenException ex)
        {
            return StatusCode(StatusCodes.Status403Forbidden, ApiResponse.Fail(ex.Message));
        }
        catch (UnauthorizedAccessException ex)
        {
            return Unauthorized(ApiResponse.Fail(ex.Message));
        }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
        {
            return BadRequest(ApiResponse.Fail(ex.Message));
        }
    }

    private void SetRefreshTokenCookie(string rawRefreshToken, DateTime expiresAt)
    {
        Response.Cookies.Append("fud_refresh_token", rawRefreshToken, GetCookieOptions(expiresAt));
    }

    private CookieOptions GetCookieOptions(DateTime? expires = null) => new()
    {
        HttpOnly = true,
        Secure = (_env != null && !_env.IsDevelopment()) || HttpContext.Request.IsHttps,
        SameSite = SameSiteMode.Lax,
        Path = "/api/auth",
        Expires = expires.HasValue ? new DateTimeOffset(DateTime.SpecifyKind(expires.Value, DateTimeKind.Utc)) : null
    };
}
