using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using FUD.Models;

namespace FUD.Services.Interfaces;

public interface INotificationRealtimeDispatcher
{
    Task PushNotificationsAsync(
        IEnumerable<Notification> notifications,
        CancellationToken cancellationToken = default);

    Task PushUnreadCountAsync(
        int userId,
        int unreadCount,
        CancellationToken cancellationToken = default);
}
