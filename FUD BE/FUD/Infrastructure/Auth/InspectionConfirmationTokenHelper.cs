using System;
using System.Security.Cryptography;
using System.Text;
using FUD.Models;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;

namespace FUD.Infrastructure.Auth;

/// <summary>
/// Shared helper for verifying a student's password during guard handover inspections
/// (Checkout, BedTransfer, Checkin) and issuing/validating short-lived HMAC confirmation tokens.
/// </summary>
public static class InspectionConfirmationTokenHelper
{
    private static readonly byte[] FallbackConfirmationSecret = RandomNumberGenerator.GetBytes(32);
    public static readonly TimeSpan ConfirmationTokenLifetime = TimeSpan.FromMinutes(30);
    private const int MaxStudentConfirmAttempts = 5;
    private static readonly TimeSpan StudentConfirmCooldown = TimeSpan.FromMinutes(1);

    private static byte[] GetConfirmationSigningKey(IConfiguration? configuration)
    {
        var jwtKey = configuration?["Jwt:Key"];
        if (!string.IsNullOrWhiteSpace(jwtKey))
        {
            return SHA256.HashData(Encoding.UTF8.GetBytes("inspection-confirm:" + jwtKey));
        }

        return FallbackConfirmationSecret;
    }

    public static void VerifyStudentPasswordOrThrow(
        string password,
        User? studentUser,
        string throttleKey,
        IPasswordHasher passwordHasher,
        IMemoryCache? cache = null)
    {
        if (string.IsNullOrWhiteSpace(password))
            throw new ArgumentException("Vui lòng nhập mật khẩu của sinh viên để xác nhận.");

        if (cache != null && cache.TryGetValue<int>(throttleKey, out var failedCount) && failedCount >= MaxStudentConfirmAttempts)
        {
            throw new InvalidOperationException("Nhập sai mật khẩu sinh viên quá nhiều lần. Vui lòng đợi 1 phút rồi thử lại.");
        }

        if (studentUser == null)
            throw new InvalidOperationException("Không tìm thấy thông tin tài khoản sinh viên.");

        if (string.IsNullOrWhiteSpace(studentUser.PasswordHash))
            throw new InvalidOperationException("Tài khoản sinh viên chưa được thiết lập mật khẩu. Vui lòng liên hệ Admin để cấp hoặc đặt lại mật khẩu.");

        if (!passwordHasher.Verify(password, studentUser.PasswordHash))
        {
            if (cache != null)
            {
                var next = (cache.TryGetValue<int>(throttleKey, out var cur) ? cur : 0) + 1;
                cache.Set(throttleKey, next, StudentConfirmCooldown);
            }
            throw new InvalidOperationException("Mật khẩu sinh viên không chính xác. Vui lòng kiểm tra lại.");
        }

        cache?.Remove(throttleKey);
    }

    public static (string Token, DateTime ExpiresAtUtc) IssueToken(
        IConfiguration? configuration,
        string scope,
        int targetId,
        int studentId,
        int guardUserId)
    {
        var expiresAtUtc = DateTime.UtcNow.Add(ConfirmationTokenLifetime);
        var expiresUnix = new DateTimeOffset(expiresAtUtc).ToUnixTimeSeconds();
        var payload = $"{scope}:{targetId}:{studentId}:{guardUserId}:{expiresUnix}";
        var payloadBytes = Encoding.UTF8.GetBytes(payload);
        var sigBytes = HMACSHA256.HashData(GetConfirmationSigningKey(configuration), payloadBytes);
        var token = $"{WebEncoders.Base64UrlEncode(payloadBytes)}.{WebEncoders.Base64UrlEncode(sigBytes)}";
        return (token, expiresAtUtc);
    }

    public static bool ValidateToken(
        IConfiguration? configuration,
        string? token,
        string scope,
        int targetId,
        int studentId,
        int guardUserId)
    {
        if (string.IsNullOrWhiteSpace(token))
            return false;

        var parts = token.Trim().Split('.');
        if (parts.Length != 2)
            return false;

        try
        {
            var payloadBytes = WebEncoders.Base64UrlDecode(parts[0]);
            var providedSig = WebEncoders.Base64UrlDecode(parts[1]);
            var expectedSig = HMACSHA256.HashData(GetConfirmationSigningKey(configuration), payloadBytes);

            if (providedSig.Length != expectedSig.Length || !CryptographicOperations.FixedTimeEquals(providedSig, expectedSig))
                return false;

            var payload = Encoding.UTF8.GetString(payloadBytes);
            var fields = payload.Split(':');
            if (fields.Length != 5)
                return false;

            if (!string.Equals(fields[0], scope, StringComparison.Ordinal))
                return false;

            if (!int.TryParse(fields[1], out var tokenTargetId) ||
                !int.TryParse(fields[2], out var tokenStudentId) ||
                !int.TryParse(fields[3], out var tokenGuardId) ||
                !long.TryParse(fields[4], out var expiresUnix))
            {
                return false;
            }

            if (tokenTargetId != targetId || tokenStudentId != studentId || tokenGuardId != guardUserId)
                return false;

            return expiresUnix >= DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        }
        catch
        {
            return false;
        }
    }
}
