using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Threading.RateLimiting;
using FUD.Common;
using FUD.Infrastructure.Auth;
using FUD.Infrastructure.Email;
using FUD.Models;
using FUD.Repositories;
using FUD.Repositories.Facilities;
using FUD.Repositories.Interfaces;
using FUD.Repositories.Interfaces.Facilities;
using FUD.Services;
using FUD.Services.Admin;
using FUD.Services.Facilities;
using FUD.Services.Interfaces;
using FUD.Services.Interfaces.Facilities;
using FUD.Settings.pattern;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.IdentityModel.Tokens;

// 0. Load biến môi trường từ file .env trước khi khởi tạo WebApplicationBuilder
var aspnetEnv = Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT")
                ?? Environment.GetEnvironmentVariable("DOTNET_ENVIRONMENT")
                ?? "Production";
var currentDirEnv = Path.Combine(Directory.GetCurrentDirectory(), ".env");
if (File.Exists(currentDirEnv))
{
    DotNetEnv.Env.Load(currentDirEnv);
}
else if (string.Equals(aspnetEnv, "Development", StringComparison.OrdinalIgnoreCase))
{
    DotNetEnv.Env.TraversePath().Load();
}

var builder = WebApplication.CreateBuilder(args);

// Đảm bảo các biến môi trường từ .env được nạp và ghi đè cấu hình trong appsettings.json
builder.Configuration.AddEnvironmentVariables();

// 1. CSDL
builder.Services.AddDbContext<FudContext>(options =>
    options.UseSqlServer(builder.Configuration.GetConnectionString("DefaultConnection")));

// 2. In-Memory Cache (Đệm OnTokenValidated, tránh nghẽn DB)
builder.Services.AddMemoryCache();

// 3. Validate Cấu hình bảo mật khi Startup (Fail Fast)
var jwtKeyStr = builder.Configuration["Jwt:Key"];
if (string.IsNullOrWhiteSpace(jwtKeyStr))
    throw new InvalidOperationException("Cấu hình 'Jwt:Key' không được để trống!");

byte[] jwtKeyBytes;
try
{
    jwtKeyBytes = Convert.FromBase64String(jwtKeyStr);
}
catch (FormatException)
{
    jwtKeyBytes = Encoding.UTF8.GetBytes(jwtKeyStr);
}

if (jwtKeyBytes.Length < 32)
    throw new InvalidOperationException($"'Jwt:Key' phải có độ dài tối thiểu 256 bits (32 bytes). Hiện tại: {jwtKeyBytes.Length} bytes.");

var googleClientId = builder.Configuration["Google:ClientId"];
if (string.IsNullOrWhiteSpace(googleClientId))
{
    throw new InvalidOperationException("Cấu hình 'Google:ClientId' không được để trống!");
}
if (!builder.Environment.IsDevelopment() && googleClientId.StartsWith("mock-", StringComparison.OrdinalIgnoreCase))
{
    throw new InvalidOperationException("Google:ClientId chưa được cấu hình hợp lệ trên Production!");
}

// 4. Rate Limiter Phân Vùng Theo UserId / IP
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.OnRejected = async (context, cancellationToken) =>
    {
        context.HttpContext.Response.StatusCode = StatusCodes.Status429TooManyRequests;
        context.HttpContext.Response.ContentType = "application/json; charset=utf-8";
        var payload = System.Text.Json.JsonSerializer.Serialize(
            ApiResponse.Fail("Bạn thao tác quá nhanh. Vui lòng thử lại sau giây lát."),
            new System.Text.Json.JsonSerializerOptions
            {
                PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase
            });
        await context.HttpContext.Response.WriteAsync(payload, cancellationToken);
    };

    options.AddPolicy("LoginPolicy", httpContext =>
    {
        var clientIp = httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        return RateLimitPartition.GetFixedWindowLimiter(clientIp, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = 5,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0
        });
    });

    options.AddPolicy("RefreshPolicy", httpContext =>
    {
        var clientIp = httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        return RateLimitPartition.GetFixedWindowLimiter(clientIp, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = 20,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0
        });
    });

    options.AddPolicy("MeterOcrPolicy", httpContext =>
    {
        var userId = httpContext.User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? httpContext.User.FindFirstValue("sub")
            ?? httpContext.User.FindFirstValue("nameid");

        var partitionKey = !string.IsNullOrWhiteSpace(userId)
            ? $"user:{userId}"
            : $"ip:{httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown"}";

        return RateLimitPartition.GetFixedWindowLimiter(partitionKey, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = 30,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0
        });
    });

    options.AddPolicy("SePayWebhookPolicy", httpContext =>
    {
        var clientIp = httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        return RateLimitPartition.GetFixedWindowLimiter(clientIp, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = 60,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0
        });
    });
});

// 5. CORS (Hỗ trợ cấu hình mảng trong appsettings hoặc chuỗi trong .env)
var corsOriginsConfig = builder.Configuration["Cors:AllowedOrigins"];
string[] allowedOrigins;
if (!string.IsNullOrWhiteSpace(corsOriginsConfig))
{
    allowedOrigins = corsOriginsConfig.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
}
else
{
    allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>()
                     ?? new[] { "http://localhost:5173" };
}


// ── Facilities: UC28 Equipment & UC29 News ─────────────────
builder.Services.AddScoped<IEquipmentRepository, EquipmentRepository>();
builder.Services.AddScoped<IEquipmentService, EquipmentService>();
builder.Services.AddScoped<INewsRepository, NewsRepository>();
builder.Services.AddScoped<INewsService, NewsService>();
// UC12: Pricing Settings
builder.Services.AddScoped<IPricingRepository, PricingRepository>();
builder.Services.AddScoped<IPricingService, PricingService>();
// UC: Term & Registration Config
builder.Services.AddScoped<ITermRepository, TermRepository>();
builder.Services.AddScoped<ITermService, TermService>();
// Email Sender
builder.Services.AddScoped<FUD.Infrastructure.Email.IEmailSender, FUD.Infrastructure.Email.GmailSmtpSender>();

builder.Services.AddCors(options =>
{
    options.AddPolicy("FrontendOnly", policy =>
    {
        policy.WithOrigins(allowedOrigins)
              .AllowAnyHeader()
              .AllowAnyMethod()
              .AllowCredentials();
    });
});

// Add services to the container.
builder.Services.AddControllers()
    .AddJsonOptions(opts =>
    {
        opts.JsonSerializerOptions.PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase;
        opts.JsonSerializerOptions.DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull;
        opts.JsonSerializerOptions.Converters.Add(new FUD.Common.FlexibleStringConverter());
    });
builder.Services.AddSignalR()
    .AddJsonProtocol(opts =>
    {
        opts.PayloadSerializerOptions.PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase;
    });
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();


// 6. Authentication & JWT Bearer
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.RequireHttpsMetadata = !builder.Environment.IsDevelopment();
        options.SaveToken = false;
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer = builder.Configuration["Jwt:Issuer"] ?? "FUD-API",
            ValidAudience = builder.Configuration["Jwt:Audience"] ?? "FUD-Client",
            IssuerSigningKey = new SymmetricSecurityKey(jwtKeyBytes),
            ClockSkew = TimeSpan.FromSeconds(30),
            RoleClaimType = ClaimTypes.Role,
            NameClaimType = "user_code"
        };

        // Kiểm tra trạng thái Active + đồng bộ role từ DB (đệm 60s để bảo vệ DB)
        options.Events = new JwtBearerEvents
        {
            OnMessageReceived = context =>
            {
                var accessToken = context.Request.Query["access_token"];
                var path = context.HttpContext.Request.Path;
                if (!string.IsNullOrEmpty(accessToken) && path.StartsWithSegments("/hubs/notifications"))
                {
                    context.Token = accessToken;
                }
                return Task.CompletedTask;
            },
            OnTokenValidated = async context =>
            {
                if (context.Principal?.Identity is System.Security.Claims.ClaimsIdentity identity)
                {
                    var roles = identity.FindAll("role").Concat(identity.FindAll(System.Security.Claims.ClaimTypes.Role)).Select(c => c.Value).Distinct().ToList();
                    foreach (var r in roles)
                    {
                        if (!identity.HasClaim(System.Security.Claims.ClaimTypes.Role, r))
                            identity.AddClaim(new System.Security.Claims.Claim(System.Security.Claims.ClaimTypes.Role, r));
                        if (!identity.HasClaim("role", r))
                            identity.AddClaim(new System.Security.Claims.Claim("role", r));
                    }
                    var sub = identity.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? identity.FindFirst("sub")?.Value ?? identity.FindFirst("nameid")?.Value;
                    if (sub != null)
                    {
                        if (!identity.HasClaim(System.Security.Claims.ClaimTypes.NameIdentifier, sub))
                            identity.AddClaim(new System.Security.Claims.Claim(System.Security.Claims.ClaimTypes.NameIdentifier, sub));
                        if (!identity.HasClaim("sub", sub))
                            identity.AddClaim(new System.Security.Claims.Claim("sub", sub));
                        if (!identity.HasClaim("nameid", sub))
                            identity.AddClaim(new System.Security.Claims.Claim("nameid", sub));
                    }
                }

                var cache = context.HttpContext.RequestServices.GetRequiredService<IMemoryCache>();
                var dbContext = context.HttpContext.RequestServices.GetRequiredService<FudContext>();
                var userIdStr = context.Principal?.FindFirstValue(ClaimTypes.NameIdentifier)
                    ?? context.Principal?.FindFirstValue("sub")
                    ?? context.Principal?.FindFirstValue("nameid");

                if (int.TryParse(userIdStr, out var userId))
                {
                    var cacheKey = $"user_status_{userId}";
                    if (!cache.TryGetValue<string>(cacheKey, out var accountStatus))
                    {
                        var user = await dbContext.Users.AsNoTracking()
                            .Where(u => u.Id == userId && u.DeletedAt == null)
                            .Select(u => new { u.AccountStatus })
                            .FirstOrDefaultAsync();

                        accountStatus = user?.AccountStatus ?? "NotFound";
                        cache.Set(cacheKey, accountStatus, TimeSpan.FromSeconds(60));
                    }

                    if (!string.Equals(accountStatus, AccountConstants.Statuses.Active, StringComparison.OrdinalIgnoreCase)
                        && !string.Equals(accountStatus, AccountConstants.Statuses.Suspended, StringComparison.OrdinalIgnoreCase))
                    {
                        context.Fail("Tài khoản của bạn chưa được kích hoạt, đã bị tạm ngưng hoặc không tồn tại.");
                        return;
                    }

                    // Đồng bộ role hiệu lực từ DB: đảm bảo quyền cấp/thu hồi có hiệu lực thật
                    var rolesCacheKey = $"user_roles_{userId}";
                    if (!cache.TryGetValue<string[]>(rolesCacheKey, out var cachedRoles) || cachedRoles == null)
                    {
                        cachedRoles = (await dbContext.UserRoles.AsNoTracking()
                            .Where(ur => ur.UserId == userId)
                            .Select(ur => ur.Role.RoleName)
                            .ToListAsync()).ToArray();

                        cache.Set(rolesCacheKey, cachedRoles, TimeSpan.FromSeconds(60));
                    }

                    var dbRoles = cachedRoles;
                    var isImpersonation = string.Equals(
                        context.Principal?.FindFirstValue("imp"),
                        "true",
                        StringComparison.OrdinalIgnoreCase);

                    if (isImpersonation)
                    {
                        var managerIdStr = context.Principal?.FindFirstValue("impersonated_by");
                        if (!int.TryParse(managerIdStr, out var managerId) || managerId <= 0)
                        {
                            context.Fail("Phiên đăng nhập hộ không hợp lệ.");
                            return;
                        }

                        var managerStatusKey = $"user_status_{managerId}";
                        if (!cache.TryGetValue<string>(managerStatusKey, out var managerStatus))
                        {
                            var managerUser = await dbContext.Users.AsNoTracking()
                                .Where(u => u.Id == managerId && u.DeletedAt == null)
                                .Select(u => new { u.AccountStatus })
                                .FirstOrDefaultAsync();

                            managerStatus = managerUser?.AccountStatus ?? "NotFound";
                            cache.Set(managerStatusKey, managerStatus, TimeSpan.FromSeconds(60));
                        }

                        var managerRolesKey = $"user_roles_{managerId}";
                        if (!cache.TryGetValue<string[]>(managerRolesKey, out var managerRoles) || managerRoles == null)
                        {
                            managerRoles = (await dbContext.UserRoles.AsNoTracking()
                                .Where(ur => ur.UserId == managerId)
                                .Select(ur => ur.Role.RoleName)
                                .ToListAsync()).ToArray();

                            cache.Set(managerRolesKey, managerRoles, TimeSpan.FromSeconds(60));
                        }

                        if (!string.Equals(managerStatus, AccountConstants.Statuses.Active, StringComparison.OrdinalIgnoreCase)
                            || !managerRoles.Contains("Manager"))
                        {
                            context.Fail("Tài khoản quản lý tạo phiên đăng nhập hộ không còn hiệu lực.");
                            return;
                        }

                        if (!dbRoles.Contains("Student")
                            || dbRoles.Any(r => r is "Admin" or "Manager" or "Guard"))
                        {
                            context.Fail("Tài khoản mục tiêu không hợp lệ cho phiên đăng nhập hộ.");
                            return;
                        }

                        dbRoles = new[] { "Student" };
                    }

                    var dbIdentity = context.Principal?.Identity as System.Security.Claims.ClaimsIdentity;
                    if (dbIdentity != null)
                    {
                        // Gỡ toàn bộ role claim cũ trong token (cả 2 tên claim: ClaimTypes.Role và "role")
                        foreach (var claim in dbIdentity.FindAll(ClaimTypes.Role)
                                     .Concat(dbIdentity.FindAll("role"))
                                     .ToList())
                            dbIdentity.RemoveClaim(claim);

                        // Gắn lại role theo DB (nguồn sự thật), đồng bộ cả 2 tên claim
                        foreach (var role in dbRoles)
                        {
                            dbIdentity.AddClaim(new Claim(ClaimTypes.Role, role));
                            dbIdentity.AddClaim(new Claim("role", role));
                        }
                    }
                }
            }
        };
    });


// 7. Authorization Policies
builder.Services.AddAuthorization(options =>
{
    options.AddPolicy("RequireAdmin", policy => policy.RequireRole("Admin"));
    options.AddPolicy("RequireManager", policy => policy.RequireRole("Manager"));
    options.AddPolicy("RequireGuard", policy => policy.RequireRole("Guard"));
    options.AddPolicy("RequireStudent", policy => policy.RequireRole("Student"));

    options.FallbackPolicy = new AuthorizationPolicyBuilder()
        .RequireAuthenticatedUser()
        .Build();
});


// 8. Dependency Injection
builder.Services.Configure<FUD.Settings.pattern.JwtSettings>(builder.Configuration.GetSection("Jwt"));
builder.Services.AddScoped<IPasswordHasher, PasswordHasher>();
builder.Services.AddScoped<IJwtTokenGenerator, JwtTokenGenerator>();
builder.Services.AddScoped<IUserRepository, UserRepository>();
builder.Services.AddScoped<IRefreshTokenRepository, RefreshTokenRepository>();
builder.Services.AddScoped<IAuthService, AuthService>();
builder.Services.AddScoped<IManagerImpersonateRepository, ManagerImpersonateRepository>();
builder.Services.AddScoped<IManagerImpersonateService, ManagerImpersonateService>();

//9. Utilites
builder.Services.AddScoped<FUD.Repositories.Interfaces.Utilities.IEwRepository, FUD.Repositories.Utilities.EwRepository>();
builder.Services.AddScoped<FUD.Services.Interfaces.Utilities.IEwService, FUD.Services.Utilities.EwService>();

// ── Account Management DI (UC: Create Account / Assign Roles / Suspend / Restore) ──
builder.Services.Configure<EmailSettings>(builder.Configuration.GetSection("Email"));

builder.Services.AddScoped<INotificationService, GmailNotificationService>();
builder.Services.AddScoped<INotificationRepository, NotificationRepository>();
builder.Services.AddScoped<INotificationRealtimeDispatcher, FUD.Infrastructure.Realtime.SignalRNotificationDispatcher>();
builder.Services.AddScoped<IInAppNotificationService, InAppNotificationService>();
builder.Services.AddScoped<IAccountRepository, AccountRepository>();
builder.Services.AddScoped<IAccountHistoryRepository, AccountHistoryRepository>();
builder.Services.AddScoped<IAccountService, AccountService>();
builder.Services.AddScoped<IAuditLogRepository, AuditLogRepository>();
builder.Services.AddScoped<IAuditLogService, AuditLogService>();
builder.Services.AddAccountValidators();

// Facilities DI
builder.Services.AddScoped<IBlockRepository, BlockRepository>();
builder.Services.AddScoped<IRoomRepository, RoomRepository>();
builder.Services.AddScoped<IBedRepository, BedRepository>();
builder.Services.AddScoped<IBlockService, BlockService>();
builder.Services.AddScoped<IRoomService, RoomService>();
builder.Services.AddScoped<IBedService, BedService>();
// UC-Dorm: Dorm Management
builder.Services.AddScoped<FUD.Repositories.Interfaces.Facilities.IDormRepository, FUD.Repositories.Facilities.DormRepository>();
builder.Services.AddScoped<FUD.Services.Interfaces.Facilities.IDormService, FUD.Services.Facilities.DormService>();

// Storage & Cloudinary
builder.Services.Configure<FUD.Settings.pattern.CloudinarySettings>(builder.Configuration.GetSection("Cloudinary"));
builder.Services.AddScoped<FUD.Infrastructure.Storage.IFileStorage, FUD.Infrastructure.Storage.CloudinaryStorage>();

// AI Vision OCR (Gemini)
builder.Services.Configure<FUD.Settings.pattern.GeminiSettings>(builder.Configuration.GetSection("Gemini"));
builder.Services.AddHttpClient<FUD.Infrastructure.AI.IMeterOcrService, FUD.Infrastructure.AI.GeminiMeterOcrService>((sp, client) =>
{
    var settings = sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<FUD.Settings.pattern.GeminiSettings>>().Value;
    var timeoutSec = settings.TimeoutSeconds > 0 ? settings.TimeoutSeconds : 25;
    client.Timeout = TimeSpan.FromSeconds(timeoutSec);
});

// UC22: Violations DI
builder.Services.AddScoped<FUD.Repositories.Interfaces.Violations.IViolationRepository, FUD.Repositories.Violations.ViolationRepository>();
builder.Services.AddScoped<FUD.Services.Interfaces.Violations.IViolationService, FUD.Services.Violations.ViolationService>();

// ── UC02: Keeping Room DI ──
builder.Services.AddScoped<FUD.Repositories.Interfaces.Keeping.IKeepingRepository, FUD.Repositories.Keeping.KeepingRepository>();
builder.Services.AddScoped<FUD.Services.Interfaces.Keeping.IKeepingEligibilityService, FUD.Services.Keeping.KeepingEligibilityService>();
builder.Services.AddScoped<FUD.Services.Interfaces.Keeping.IKeepingService, FUD.Services.Keeping.KeepingService>();
builder.Services.AddScoped<FUD.Services.Keeping.KeepingPeriodCloseJob>();
// Job đóng kỳ giữ phòng: tự động trả giường về pool booking sau khi kỳ Keeping kết thúc.
builder.Services.AddHostedService<FUD.Services.Keeping.KeepingPeriodCloseHostedService>();

// UC-Payment: Thanh toán VietQR của sinh viên
builder.Services.AddScoped<FUD.Services.Interfaces.Payments.IPaymentTransactionFactory, FUD.Services.Payments.PaymentTransactionFactory>();
builder.Services.AddScoped<FUD.Services.Interfaces.Payments.IRoomFeeInvoiceService, FUD.Services.Payments.RoomFeeInvoiceService>();
builder.Services.AddScoped<FUD.Services.Interfaces.Payments.IStudentPaymentService, FUD.Services.Payments.StudentPaymentService>();
// Job quét định kỳ hóa đơn sắp đến hạn (trong vòng 3 ngày) để gửi email + thông báo nhắc nhở sinh viên
builder.Services.AddHostedService<FUD.Services.Payments.InvoiceDueReminderHostedService>();
// Job quét định kỳ các đơn Booking / Keeping 'Pending Payment' quá hạn QR để xóa và trả phòng về trống
builder.Services.AddHostedService<FUD.Services.Payments.PendingBookingCleanupHostedService>();

// ── Booking Room DI ──
builder.Services.AddScoped<FUD.Repositories.Interfaces.Booking.IBookingRepository, FUD.Repositories.Booking.BookingRepository>();
builder.Services.AddScoped<FUD.Services.Interfaces.Booking.IBookingService, FUD.Services.Booking.BookingService>();
// Requests DI
builder.Services.AddScoped<FUD.Repositories.Interfaces.Requests.IRequestRepository, FUD.Repositories.Requests.RequestRepository>();
builder.Services.AddScoped<FUD.Services.Interfaces.Requests.IRequestService, FUD.Services.Requests.RequestService>();
builder.Services.AddScoped<FUD.Services.Interfaces.Checkin.ICheckinService, FUD.Services.Checkin.CheckinService>();
builder.Services.AddScoped<IResidencyService, ResidencyService>();

var app = builder.Build();



// Bước 1: Forwarded Headers
var forwardedOptions = new ForwardedHeadersOptions
{
    ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto,
    ForwardLimit = 1
};
var knownProxies = builder.Configuration.GetSection("ForwardedHeaders:KnownProxies").Get<string[]>() ?? Array.Empty<string>();
foreach (var proxy in knownProxies)
{
    if (System.Net.IPAddress.TryParse(proxy?.Trim(), out var ip))
    {
        forwardedOptions.KnownProxies.Add(ip);
    }
}
var knownNetworks = builder.Configuration.GetSection("ForwardedHeaders:KnownNetworks").Get<string[]>() ?? Array.Empty<string>();
foreach (var cidr in knownNetworks)
{
    var parts = (cidr ?? string.Empty).Split('/', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
    if (parts.Length == 2
        && System.Net.IPAddress.TryParse(parts[0], out var prefixIp)
        && int.TryParse(parts[1], out var prefixLen))
    {
        forwardedOptions.KnownNetworks.Add(new Microsoft.AspNetCore.HttpOverrides.IPNetwork(prefixIp, prefixLen));
    }
}
app.UseForwardedHeaders(forwardedOptions);

app.UseExceptionHandler(errorApp =>
{
    errorApp.Run(async context =>
    {
        var feature = context.Features.Get<Microsoft.AspNetCore.Diagnostics.IExceptionHandlerFeature>();
        var logger = context.RequestServices.GetRequiredService<ILogger<Program>>();
        if (feature?.Error != null)
        {
            logger.LogError(feature.Error, "Unhandled exception (TraceId: {TraceId})", context.TraceIdentifier);
        }

        context.Response.StatusCode = StatusCodes.Status500InternalServerError;
        context.Response.ContentType = "application/json; charset=utf-8";
        var msg = app.Environment.IsDevelopment() && feature?.Error != null
            ? $"Lỗi hệ thống (Dev): {feature.Error.Message}"
            : $"Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau (Mã tra cứu: {context.TraceIdentifier}).";
        var json = System.Text.Json.JsonSerializer.Serialize(
            ApiResponse.Fail(msg),
            new System.Text.Json.JsonSerializerOptions { PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase });
        await context.Response.WriteAsync(json);
    });
});

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}
else
{
    app.UseHsts();
    if (builder.Configuration.GetValue<bool>("Https:EnableRedirection"))
    {
        app.UseHttpsRedirection();
    }
}

// Bước 2: Routing
app.UseRouting();

// Bước 3: CORS (Đứng trước RateLimiter để mã 429 vẫn có đủ header CORS)
app.UseCors("FrontendOnly");

// Bước 4: Security Headers
app.Use(async (context, next) =>
{
    context.Response.Headers.Append("X-Content-Type-Options", "nosniff");
    context.Response.Headers.Append("X-Frame-Options", "DENY");
    context.Response.Headers.Append("Referrer-Policy", "strict-origin-when-cross-origin");
    context.Response.Headers.Append("X-XSS-Protection", "0");
    await next();
});

// Bước 5: Authentication -> Rate Limiter (có UserId) -> Authorization
app.UseAuthentication();
app.UseRateLimiter();
app.UseAuthorization();

app.MapControllers();
app.MapHub<FUD.Hubs.NotificationHub>("/hubs/notifications")
   .RequireCors("FrontendOnly");

app.Run();
