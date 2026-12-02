using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using FUD.DTOs.Notifications;
using FUD.Hubs;
using FUD.Infrastructure.Realtime;
using FUD.Models;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Logging;
using Moq;
using Xunit;

namespace FUD.Tests.Notifications;

public class SignalRNotificationDispatcherTests
{
    private readonly Mock<IHubContext<NotificationHub>> _hubContextMock = new();
    private readonly Mock<IHubClients> _hubClientsMock = new();
    private readonly Mock<IClientProxy> _clientProxyMock = new();
    private readonly Mock<ILogger<SignalRNotificationDispatcher>> _loggerMock = new();

    public SignalRNotificationDispatcherTests()
    {
        _hubContextMock.SetupGet(h => h.Clients).Returns(_hubClientsMock.Object);
        _hubClientsMock.Setup(c => c.User(It.IsAny<string>())).Returns(_clientProxyMock.Object);
        _hubClientsMock.Setup(c => c.Users(It.IsAny<IReadOnlyList<string>>())).Returns(_clientProxyMock.Object);
    }

    private SignalRNotificationDispatcher CreateSut() =>
        new(_hubContextMock.Object, _loggerMock.Object);

    [Fact]
    public async Task PushNotificationsAsync_WhenWithinThreshold_SendsReceiveNotificationPerUser()
    {
        var notifications = new List<Notification>
        {
            new()
            {
                Id = 101,
                UserId = 15,
                Channel = "InApp",
                Title = "Biên bản mới",
                Content = "Chi tiết",
                ReferenceType = "Violation",
                ReferenceId = "9",
                ReadFlag = false,
                SentTime = DateTime.UtcNow
            },
            new()
            {
                Id = 102,
                UserId = 20,
                Channel = "Email", // Ignored: not InApp
                Title = "Email only",
                SentTime = DateTime.UtcNow
            }
        };

        var sut = CreateSut();
        await sut.PushNotificationsAsync(notifications);

        _hubClientsMock.Verify(c => c.User("15"), Times.Once);
        _hubClientsMock.Verify(c => c.User("20"), Times.Never);
        _clientProxyMock.Verify(p => p.SendCoreAsync(
            SignalRNotificationDispatcher.ReceiveNotificationEvent,
            It.Is<object?[]>(args =>
                args.Length == 1 &&
                args[0] is NotificationItemDto &&
                ((NotificationItemDto)args[0]!).Id == 101 &&
                ((NotificationItemDto)args[0]!).Title == "Biên bản mới"),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task PushNotificationsAsync_WhenExceedsThreshold_SendsSingleBulkNotificationsChangedEvent()
    {
        var now = DateTime.UtcNow;
        var notifications = Enumerable.Range(1, 60).Select(i => new Notification
        {
            Id = i,
            UserId = i,
            Channel = "InApp",
            Title = "Bản tin mới: Thông báo nghỉ lễ",
            Content = "Nội dung tóm tắt",
            ReferenceType = "News",
            ReferenceId = "7",
            ReadFlag = false,
            SentTime = now
        }).ToList();

        var sut = CreateSut();
        await sut.PushNotificationsAsync(notifications);

        _hubClientsMock.Verify(c => c.User(It.IsAny<string>()), Times.Never);
        _hubClientsMock.Verify(
            c => c.Users(It.Is<IReadOnlyList<string>>(ids => ids.Count == 60)),
            Times.Once);
        _clientProxyMock.Verify(p => p.SendCoreAsync(
            SignalRNotificationDispatcher.NotificationsChangedEvent,
            It.Is<object?[]>(args =>
                args.Length == 1 &&
                args[0] is NotificationBroadcastDto &&
                ((NotificationBroadcastDto)args[0]!).ReferenceType == "News"),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task PushUnreadCountAsync_SendsUnreadCountUpdatedToUser()
    {
        var sut = CreateSut();
        await sut.PushUnreadCountAsync(42, 3);

        _hubClientsMock.Verify(c => c.User("42"), Times.Once);
        _clientProxyMock.Verify(p => p.SendCoreAsync(
            SignalRNotificationDispatcher.UnreadCountUpdatedEvent,
            It.Is<object?[]>(args =>
                args.Length == 1 &&
                args[0] is UnreadCountResponseDto &&
                ((UnreadCountResponseDto)args[0]!).UnreadCount == 3),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task PushNotificationsAsync_WhenHubThrows_SwallowsException()
    {
        _clientProxyMock.Setup(p => p.SendCoreAsync(
                It.IsAny<string>(),
                It.IsAny<object?[]>(),
                It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("Hub failure"));

        var sut = CreateSut();
        var act = async () => await sut.PushNotificationsAsync(new[]
        {
            new Notification { Id = 1, UserId = 15, Channel = "InApp", Title = "Test", SentTime = DateTime.UtcNow }
        });

        await act.Should().NotThrowAsync();
    }
}
