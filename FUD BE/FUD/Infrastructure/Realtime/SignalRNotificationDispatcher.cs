using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FUD.DTOs.Notifications;
using FUD.Hubs;
using FUD.Models;
using FUD.Services.Interfaces;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Logging;

namespace FUD.Infrastructure.Realtime;

public class SignalRNotificationDispatcher : INotificationRealtimeDispatcher
{
    public const string ReceiveNotificationEvent = "ReceiveNotification";
    public const string NotificationsChangedEvent = "NotificationsChanged";
    public const string UnreadCountUpdatedEvent = "UnreadCountUpdated";
    public const int BulkBroadcastThreshold = 50;

    private const string InAppChannel = "InApp";

    private readonly IHubContext<NotificationHub> _hubContext;
    private readonly ILogger<SignalRNotificationDispatcher> _logger;

    public SignalRNotificationDispatcher(
        IHubContext<NotificationHub> hubContext,
        ILogger<SignalRNotificationDispatcher> logger)
    {
        _hubContext = hubContext;
        _logger = logger;
    }

    public async Task PushNotificationsAsync(
        IEnumerable<Notification> notifications,
        CancellationToken cancellationToken = default)
    {
        if (notifications == null)
        {
            return;
        }

        var targets = notifications
            .Where(n => n != null
                        && n.UserId > 0
                        && string.Equals(n.Channel, InAppChannel, StringComparison.OrdinalIgnoreCase))
            .ToList();

        if (targets.Count == 0)
        {
            return;
        }

        try
        {
            if (targets.Count <= BulkBroadcastThreshold)
            {
                var sendTasks = targets.Select(n =>
                    _hubContext.Clients
                        .User(n.UserId.ToString())
                        .SendAsync(ReceiveNotificationEvent, MapToDto(n), cancellationToken));

                await Task.WhenAll(sendTasks);
                return;
            }

            var userIds = targets
                .Select(n => n.UserId.ToString())
                .Distinct()
                .ToList();

            var sample = targets[0];
            var summary = new NotificationBroadcastDto
            {
                Title = sample.Title,
                Content = sample.Content,
                ReferenceType = sample.ReferenceType,
                ReferenceId = sample.ReferenceId,
                SentTime = sample.SentTime
            };

            await _hubContext.Clients
                .Users(userIds)
                .SendAsync(NotificationsChangedEvent, summary, cancellationToken);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(
                ex,
                "Không thể đẩy {Count} thông báo realtime qua SignalR",
                targets.Count);
        }
    }

    public async Task PushUnreadCountAsync(
        int userId,
        int unreadCount,
        CancellationToken cancellationToken = default)
    {
        if (userId <= 0)
        {
            return;
        }

        try
        {
            var payload = new UnreadCountResponseDto
            {
                UnreadCount = Math.Max(0, unreadCount)
            };

            await _hubContext.Clients
                .User(userId.ToString())
                .SendAsync(UnreadCountUpdatedEvent, payload, cancellationToken);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(
                ex,
                "Không thể đồng bộ unreadCount={UnreadCount} qua SignalR cho UserId={UserId}",
                unreadCount,
                userId);
        }
    }

    private static NotificationItemDto MapToDto(Notification n)
    {
        return new NotificationItemDto
        {
            Id = n.Id,
            Title = n.Title,
            Content = n.Content,
            ReferenceType = n.ReferenceType,
            ReferenceId = n.ReferenceId,
            Channel = n.Channel,
            ReadFlag = n.ReadFlag,
            ReadTime = n.ReadTime,
            SentTime = n.SentTime
        };
    }
}
