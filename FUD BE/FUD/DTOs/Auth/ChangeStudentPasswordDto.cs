using System.ComponentModel.DataAnnotations;

namespace FUD.DTOs.Auth;

public class ChangeStudentPasswordDto
{
    public string? CurrentPassword { get; set; }

    [Required(ErrorMessage = "Vui lòng nhập mã xác nhận mới.")]
    public string NewPassword { get; set; } = string.Empty;

    [Required(ErrorMessage = "Vui lòng nhập lại mã xác nhận mới.")]
    public string ConfirmPassword { get; set; } = string.Empty;
}

public class ChangeStudentPasswordResponseDto
{
    public bool HasPassword { get; set; } = true;
    public bool IsUsingDefaultSignature { get; set; }
}
