using FUD.Models;

namespace FUD.Services.Payments
{
    /// <summary>
    /// Hosted service chạy định kỳ mỗi 60 giây để tự động xóa các đơn Booking / Keeping
    /// đang ở trạng thái 'Pending Payment' đã quá hạn thanh toán QR và trả giường về trạng thái trống.
    /// </summary>
    public class PendingBookingCleanupHostedService : BackgroundService
    {
        private static readonly TimeSpan ScanInterval = TimeSpan.FromSeconds(60);

        private readonly IServiceScopeFactory _scopeFactory;
        private readonly ILogger<PendingBookingCleanupHostedService> _logger;

        public PendingBookingCleanupHostedService(
            IServiceScopeFactory scopeFactory,
            ILogger<PendingBookingCleanupHostedService> logger)
        {
            _scopeFactory = scopeFactory;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            _logger.LogInformation("PendingBookingCleanupHostedService đã khởi động.");

            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    using var scope = _scopeFactory.CreateScope();
                    var context = scope.ServiceProvider.GetRequiredService<FudContext>();

                    var purgedCount = await PendingBookingPaymentCleaner.PurgeExpiredPendingBookingsAsync(
                        context,
                        DateTime.Now,
                        DateTime.UtcNow.AddHours(7),
                        stoppingToken);

                    if (purgedCount > 0)
                    {
                        _logger.LogInformation(
                            "PendingBookingCleanupHostedService đã tự động xóa {Count} đơn đặt/giữ phòng quá hạn thanh toán.",
                            purgedCount);
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogError(ex, "PendingBookingCleanupHostedService gặp lỗi khi dọn đơn đặt/giữ phòng quá hạn.");
                }

                try
                {
                    await Task.Delay(ScanInterval, stoppingToken);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }

            _logger.LogInformation("PendingBookingCleanupHostedService đã dừng.");
        }
    }
}
