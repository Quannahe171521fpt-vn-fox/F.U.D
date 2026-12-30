using System.Collections.Generic;

namespace FUD.DTOs.Auth;

public class AuthResponseDto
{
    public string AccessToken { get; set; } = null!;
    public string TokenType { get; set; } = "Bearer";
    public int ExpiresIn { get; set; } = 900; // 15 phút (giây)
    public int IdleTimeoutMinutes { get; set; } = 30;
    public DateTime AbsoluteExpiresAt { get; set; }
    public UserInfoDto User { get; set; } = null!;
}

public class RefreshResponseDto
{
    public string AccessToken { get; set; } = null!;
    public int ExpiresIn { get; set; } = 900;
    public int IdleTimeoutMinutes { get; set; } = 30;
    public DateTime AbsoluteExpiresAt { get; set; }
}

public class UserInfoDto
{
    public int Id { get; set; }
    public string Code { get; set; } = null!;
    public string FullName { get; set; } = null!;
    public string Email { get; set; } = null!;
    public string? Gender { get; set; }
    public string PrimaryRole { get; set; } = null!;
    public List<string> Roles { get; set; } = new();
    public string AccountStatus { get; set; } = "Active";
    public string? SuspensionReason { get; set; }
    public int? DormId { get; set; }
    public string? DormName { get; set; }
    public bool HasPassword { get; set; }
    public bool IsUsingDefaultSignature { get; set; }
}
