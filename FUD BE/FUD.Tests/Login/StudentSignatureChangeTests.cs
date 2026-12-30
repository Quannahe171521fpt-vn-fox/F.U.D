using System;
using System.Collections.Generic;
using System.Net;
using System.Security.Claims;
using System.Threading.Tasks;
using FluentAssertions;
using FUD.Common;
using FUD.Controllers;
using FUD.DTOs.Account;
using FUD.DTOs.Auth;
using FUD.Infrastructure.Auth;
using FUD.Models;
using FUD.Repositories.Interfaces;
using FUD.Services;
using FUD.Services.Interfaces;
using FUD.Settings.pattern;
using FUD.Validators.Account;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using Xunit;

namespace FUD.Tests.Login;

public class StudentSignatureChangeTests
{
    private readonly Mock<IUserRepository> _userRepoMock = new();
    private readonly Mock<IRefreshTokenRepository> _refreshRepoMock = new();
    private readonly Mock<IPasswordHasher> _hasherMock = new();
    private readonly Mock<IJwtTokenGenerator> _jwtGenMock = new();
    private readonly Mock<IConfiguration> _configMock = new();
    private readonly IMemoryCache _memoryCache = new MemoryCache(new MemoryCacheOptions());
    private readonly Mock<ILogger<AuthService>> _loggerMock = new();
    private readonly Mock<IInAppNotificationService> _inAppNotificationMock = new();

    private AuthService CreateService()
    {
        var jwtOptions = Options.Create(new JwtSettings
        {
            Key = "test_secret_key_that_is_at_least_32_bytes_long",
            Issuer = "FUD-API",
            Audience = "FUD-Client",
            AccessTokenExpirationMinutes = 15,
            IdleTimeoutMinutes = 30,
            AbsoluteSessionHours = 24
        });

        return new AuthService(
            _userRepoMock.Object,
            _refreshRepoMock.Object,
            _hasherMock.Object,
            _jwtGenMock.Object,
            _configMock.Object,
            _memoryCache,
            _loggerMock.Object,
            jwtOptions,
            _inAppNotificationMock.Object);
    }

    private static User CreateStudentUser(int id = 10, string? passwordHash = "default_hash", string roleName = "Student")
    {
        return new User
        {
            Id = id,
            Code = $"HE1800{id}",
            FullName = "Nguyen Van Sinh Vien",
            Email = $"sv{id}@fpt.edu.vn",
            Gender = "Male",
            PasswordHash = passwordHash,
            AccountStatus = AccountConstants.Statuses.Active,
            UserRoleUsers = new List<UserRole>
            {
                new()
                {
                    UserId = id,
                    RoleId = 1,
                    Role = new Role { Id = 1, RoleName = roleName }
                }
            }
        };
    }

    [Fact]
    public async Task ChangeStudentPassword_Controller_WhenImpersonating_Returns403Forbidden()
    {
        // Arrange
        var authServiceMock = new Mock<IAuthService>();
        var controller = new AuthController(authServiceMock.Object);
        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, "10"),
            new(ClaimTypes.Role, "Student"),
            new("imp", "true")
        };
        var httpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
        };
        httpContext.Connection.RemoteIpAddress = IPAddress.Parse("127.0.0.1");
        controller.ControllerContext = new ControllerContext { HttpContext = httpContext };

        var dto = new ChangeStudentPasswordDto
        {
            CurrentPassword = AccountConstants.DefaultStudentSignaturePassword,
            NewPassword = "MyNewSign123",
            ConfirmPassword = "MyNewSign123"
        };

        // Act
        var result = await controller.ChangeStudentPassword(dto);

        // Assert
        var objResult = result.Should().BeOfType<ObjectResult>().Subject;
        objResult.StatusCode.Should().Be(StatusCodes.Status403Forbidden);
        authServiceMock.Verify(
            s => s.ChangeStudentPasswordAsync(It.IsAny<int>(), It.IsAny<ChangeStudentPasswordDto>(), It.IsAny<string>()),
            Times.Never);
    }

    [Fact]
    public async Task ChangeStudentPasswordAsync_ValidCurrentPassword_UpdatesPasswordAndNotifiesUser()
    {
        // Arrange
        var user = CreateStudentUser(10, "default_hash");
        _userRepoMock.Setup(r => r.GetByIdAsync(10)).ReturnsAsync(user);
        _hasherMock.Setup(h => h.Verify(AccountConstants.DefaultStudentSignaturePassword, "default_hash")).Returns(true);
        _hasherMock.Setup(h => h.Verify("MyCustom99", "default_hash")).Returns(false);
        _hasherMock.Setup(h => h.Hash("MyCustom99")).Returns("new_hashed_value");

        var sut = CreateService();

        // Act
        var result = await sut.ChangeStudentPasswordAsync(
            10,
            new ChangeStudentPasswordDto
            {
                CurrentPassword = AccountConstants.DefaultStudentSignaturePassword,
                NewPassword = "MyCustom99",
                ConfirmPassword = "MyCustom99"
            },
            "127.0.0.1");

        // Assert
        result.HasPassword.Should().BeTrue();
        result.IsUsingDefaultSignature.Should().BeFalse();
        _userRepoMock.Verify(r => r.UpdatePasswordAsync(10, "new_hashed_value"), Times.Once);
        _inAppNotificationMock.Verify(
            n => n.NotifyUserAsync(10, It.IsAny<string>(), It.IsAny<string>(), "Account", "10", false),
            Times.Once);
    }

    [Fact]
    public async Task ChangeStudentPasswordAsync_WhenStudentHasNoPasswordYet_AllowsInitialSetupWithoutCurrentPassword()
    {
        // Arrange
        var user = CreateStudentUser(11, passwordHash: null);
        _userRepoMock.Setup(r => r.GetByIdAsync(11)).ReturnsAsync(user);
        _hasherMock.Setup(h => h.Hash("MyCustom99")).Returns("initial_hash");

        var sut = CreateService();

        // Act
        var result = await sut.ChangeStudentPasswordAsync(
            11,
            new ChangeStudentPasswordDto
            {
                CurrentPassword = null,
                NewPassword = "MyCustom99",
                ConfirmPassword = "MyCustom99"
            },
            "127.0.0.1");

        // Assert
        result.HasPassword.Should().BeTrue();
        result.IsUsingDefaultSignature.Should().BeFalse();
        _userRepoMock.Verify(r => r.UpdatePasswordAsync(11, "initial_hash"), Times.Once);
    }

    [Fact]
    public async Task ChangeStudentPasswordAsync_WrongCurrentPassword_ThrowsArgumentException()
    {
        // Arrange
        var user = CreateStudentUser(12, "default_hash");
        _userRepoMock.Setup(r => r.GetByIdAsync(12)).ReturnsAsync(user);
        _hasherMock.Setup(h => h.Verify("WrongPass1", "default_hash")).Returns(false);

        var sut = CreateService();

        // Act
        var act = () => sut.ChangeStudentPasswordAsync(
            12,
            new ChangeStudentPasswordDto
            {
                CurrentPassword = "WrongPass1",
                NewPassword = "MyCustom99",
                ConfirmPassword = "MyCustom99"
            },
            "127.0.0.1");

        // Assert
        await act.Should().ThrowAsync<ArgumentException>().WithMessage("*hiện tại không chính xác*");
        _userRepoMock.Verify(r => r.UpdatePasswordAsync(It.IsAny<int>(), It.IsAny<string>()), Times.Never);
    }

    [Fact]
    public async Task ChangeStudentPasswordAsync_Exceeds5WrongAttempts_ThrottlesWithInvalidOperationException()
    {
        // Arrange
        var user = CreateStudentUser(13, "default_hash");
        _userRepoMock.Setup(r => r.GetByIdAsync(13)).ReturnsAsync(user);
        _hasherMock.Setup(h => h.Verify("WrongPass1", "default_hash")).Returns(false);

        var sut = CreateService();
        var dto = new ChangeStudentPasswordDto
        {
            CurrentPassword = "WrongPass1",
            NewPassword = "MyCustom99",
            ConfirmPassword = "MyCustom99"
        };

        for (var i = 0; i < 5; i++)
        {
            await Assert.ThrowsAsync<ArgumentException>(() => sut.ChangeStudentPasswordAsync(13, dto, "127.0.0.1"));
        }

        // Act
        var act = () => sut.ChangeStudentPasswordAsync(13, dto, "127.0.0.1");

        // Assert
        await act.Should().ThrowAsync<InvalidOperationException>().WithMessage("*quá nhiều lần*");
    }

    [Fact]
    public async Task ChangeStudentPasswordAsync_NewPasswordEqualsCurrent_ThrowsArgumentException()
    {
        // Arrange
        var user = CreateStudentUser(14, "custom_hash");
        _userRepoMock.Setup(r => r.GetByIdAsync(14)).ReturnsAsync(user);
        _hasherMock.Setup(h => h.Verify("OldCustom99", "custom_hash")).Returns(true);

        var sut = CreateService();

        // Act
        var act = () => sut.ChangeStudentPasswordAsync(
            14,
            new ChangeStudentPasswordDto
            {
                CurrentPassword = "OldCustom99",
                NewPassword = "OldCustom99",
                ConfirmPassword = "OldCustom99"
            },
            "127.0.0.1");

        // Assert
        await act.Should().ThrowAsync<ArgumentException>().WithMessage("*khác mã xác nhận hiện tại*");
        _userRepoMock.Verify(r => r.UpdatePasswordAsync(It.IsAny<int>(), It.IsAny<string>()), Times.Never);
    }

    [Fact]
    public async Task ChangeStudentPasswordAsync_WeakNewPassword_ThrowsArgumentException()
    {
        // Arrange
        var user = CreateStudentUser(15, "default_hash");
        _userRepoMock.Setup(r => r.GetByIdAsync(15)).ReturnsAsync(user);
        _hasherMock.Setup(h => h.Verify(AccountConstants.DefaultStudentSignaturePassword, "default_hash")).Returns(true);

        var sut = CreateService();

        // Act
        var act = () => sut.ChangeStudentPasswordAsync(
            15,
            new ChangeStudentPasswordDto
            {
                CurrentPassword = AccountConstants.DefaultStudentSignaturePassword,
                NewPassword = "weak",
                ConfirmPassword = "weak"
            },
            "127.0.0.1");

        // Assert
        await act.Should().ThrowAsync<ArgumentException>().WithMessage("*5 đến 128 ký tự*");
    }

    [Fact]
    public async Task ChangeStudentPasswordAsync_FiveCharStrongPassword_Succeeds()
    {
        // Arrange
        var user = CreateStudentUser(18, "default_hash");
        _userRepoMock.Setup(r => r.GetByIdAsync(18)).ReturnsAsync(user);
        _hasherMock.Setup(h => h.Verify(AccountConstants.DefaultStudentSignaturePassword, "default_hash")).Returns(true);
        _hasherMock.Setup(h => h.Verify("Abc12", "default_hash")).Returns(false);
        _hasherMock.Setup(h => h.Hash("Abc12")).Returns("hash_5chars");

        var sut = CreateService();

        // Act
        var result = await sut.ChangeStudentPasswordAsync(
            18,
            new ChangeStudentPasswordDto
            {
                CurrentPassword = AccountConstants.DefaultStudentSignaturePassword,
                NewPassword = "Abc12",
                ConfirmPassword = "Abc12"
            },
            "127.0.0.1");

        // Assert
        result.HasPassword.Should().BeTrue();
        _userRepoMock.Verify(r => r.UpdatePasswordAsync(18, "hash_5chars"), Times.Once);
    }

    [Fact]
    public async Task ChangeStudentPasswordAsync_NonStudentUser_ThrowsForbiddenException()
    {
        // Arrange
        var guardUser = CreateStudentUser(16, "guard_hash", roleName: "Guard");
        _userRepoMock.Setup(r => r.GetByIdAsync(16)).ReturnsAsync(guardUser);

        var sut = CreateService();

        // Act
        var act = () => sut.ChangeStudentPasswordAsync(
            16,
            new ChangeStudentPasswordDto
            {
                CurrentPassword = "OldPassword1",
                NewPassword = "NewPassword1",
                ConfirmPassword = "NewPassword1"
            },
            "127.0.0.1");

        // Assert
        await act.Should().ThrowAsync<ForbiddenException>();
    }

    [Fact]
    public async Task GetCurrentUserAsync_WhenStudentUsesDefaultPassword_MarksIsUsingDefaultSignatureTrue()
    {
        // Arrange
        var user = CreateStudentUser(17, "default_hash");
        _userRepoMock.Setup(r => r.GetByIdAsync(17)).ReturnsAsync(user);
        _hasherMock.Setup(h => h.Verify(AccountConstants.DefaultStudentSignaturePassword, "default_hash")).Returns(true);

        var sut = CreateService();

        // Act
        var info = await sut.GetCurrentUserAsync(17);

        // Assert
        info.HasPassword.Should().BeTrue();
        info.IsUsingDefaultSignature.Should().BeTrue();
    }

    [Fact]
    public async Task CreateAccountValidator_AllowsEmptyPasswordForStudentOnly_RequiresStrongPasswordForStaff()
    {
        var validator = new CreateAccountValidator();

        var studentResult = await validator.ValidateAsync(new CreateAccountDto
        {
            Username = "he180001",
            FullName = "Student Test",
            Email = "sv@fpt.edu.vn",
            Password = "",
            Roles = new List<string> { "Student" }
        });

        var staffResult = await validator.ValidateAsync(new CreateAccountDto
        {
            Username = "mgr01",
            FullName = "Manager Test",
            Email = "mgr@fpt.edu.vn",
            Password = "",
            Roles = new List<string> { "Manager" }
        });

        studentResult.IsValid.Should().BeTrue();
        staffResult.IsValid.Should().BeFalse();
    }
}
