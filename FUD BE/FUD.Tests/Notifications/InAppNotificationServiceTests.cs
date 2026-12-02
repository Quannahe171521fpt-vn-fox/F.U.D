using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using FluentAssertions;
using FUD.Infrastructure.Email;
using FUD.Models;
using FUD.Repositories.Interfaces;
using FUD.Services;
using FUD.Services.Interfaces;
using Microsoft.Extensions.Logging;
using Moq;
using Xunit;

namespace FUD.Tests.Notifications;

public class InAppNotificationServiceTests
{
    private readonly Mock<INotificationRepository> _repoMock = new();
    private readonly Mock<INotificationService> _emailServiceMock = new();
    private readonly Mock<ILogger<InAppNotificationService>> _loggerMock = new();
    private readonly Mock<INotificationRealtimeDispatcher> _realtimeMock = new();

    private InAppNotificationService CreateSut() =>
        new(_repoMock.Object, _emailServiceMock.Object, _loggerMock.Object, _realtimeMock.Object);

    [Fact]
    public async Task GetMyNotificationsAsync_NormalizesInvalidPageAndClampsPageSize()
    {
        _repoMock.Setup(r => r.GetUserNotificationsAsync(10, true, 1, 50, "unread", null, null))
            .ReturnsAsync((new List<Notification>(), 0, 0));

        var sut = CreateSut();
        var result = await sut.GetMyNotificationsAsync(10, unreadOnly: true, page: 0, pageSize: 200);

        result.Page.Should().Be(1);
        result.PageSize.Should().Be(50);
        _repoMock.Verify(r => r.GetUserNotificationsAsync(10, true, 1, 50, "unread", null, null), Times.Once);
    }

    [Fact]
    public async Task GetMyNotificationsAsync_NormalizesReadStatusReferenceTypeAndSearch()
    {
        _repoMock.Setup(r => r.GetUserNotificationsAsync(
                10, It.IsAny<bool>(), 1, 20, It.IsAny<string?>(), It.IsAny<string?>(), It.IsAny<string?>()))
            .ReturnsAsync((new List<Notification>(), 0, 0));

        var sut = CreateSut();
        var overlongSearch = "  " + new string('x', 240) + "  ";

        await sut.GetMyNotificationsAsync(
            10,
            unreadOnly: true,
            page: 1,
            pageSize: 20,
            readStatus: " READ ",
            referenceType: " booking ",
            search: overlongSearch);

        _repoMock.Verify(r => r.GetUserNotificationsAsync(
            10,
            true,
            1,
            20,
            "read",
            "Booking",
            It.Is<string>(s => s.Length == 200)), Times.Once);

        await sut.GetMyNotificationsAsync(
            10,
            unreadOnly: false,
            page: 1,
            pageSize: 20,
            readStatus: "invalid",
            referenceType: " ALL ",
            search: "   ");

        _repoMock.Verify(r => r.GetUserNotificationsAsync(
            10,
            false,
            1,
            20,
            "all",
            null,
            null), Times.Once);
    }

    [Fact]
    public async Task MarkAsReadAsync_WhenNotFoundOrNotOwned_ThrowsKeyNotFoundException()
    {
        _repoMock.Setup(r => r.MarkAsReadAsync(99, 10, It.IsAny<DateTime>()))
            .ReturnsAsync(((Notification?)null, 0));

        var sut = CreateSut();

        var act = async () => await sut.MarkAsReadAsync(10, 99);
        await act.Should().ThrowAsync<KeyNotFoundException>();
    }

    [Fact]
    public async Task MarkAsReadAsync_WhenValid_ReturnsDtoWithUpdatedUnreadCount()
    {
        var readTime = DateTime.UtcNow;
        var entity = new Notification
        {
            Id = 5,
            UserId = 10,
            Channel = "InApp",
            Title = "Test",
            ReadFlag = true,
            ReadTime = readTime,
            SentTime = readTime.AddMinutes(-10)
        };
        _repoMock.Setup(r => r.MarkAsReadAsync(5, 10, It.IsAny<DateTime>()))
            .ReturnsAsync((entity, 3));

        var sut = CreateSut();
        var result = await sut.MarkAsReadAsync(10, 5);

        result.Id.Should().Be(5);
        result.ReadFlag.Should().BeTrue();
        result.UnreadCount.Should().Be(3);
    }

    [Fact]
    public async Task MarkAllAsReadAsync_ReturnsMarkedCountAndZeroUnread()
    {
        _repoMock.Setup(r => r.MarkAllAsReadAsync(10, It.IsAny<DateTime>()))
            .ReturnsAsync(4);

        var sut = CreateSut();
        var result = await sut.MarkAllAsReadAsync(10);

        result.MarkedCount.Should().Be(4);
        result.UnreadCount.Should().Be(0);
    }

    [Fact]
    public async Task NotifyUserAsync_TruncatesLongTitleAndUsesInAppUtcNow()
    {
        List<Notification>? captured = null;
        _repoMock.Setup(r => r.AddRangeAsync(It.IsAny<IEnumerable<Notification>>()))
            .Callback<IEnumerable<Notification>>(items => captured = items.ToList())
            .Returns(Task.CompletedTask);

        var longTitle = new string('A', 240);
        var sut = CreateSut();

        await sut.NotifyUserAsync(15, longTitle, "Noi dung", "Booking", "123");

        captured.Should().NotBeNull();
        captured!.Should().ContainSingle();
        captured[0].UserId.Should().Be(15);
        captured[0].Channel.Should().Be("InApp");
        captured[0].Title.Should().HaveLength(200);
        captured[0].ReadFlag.Should().BeFalse();
        captured[0].ReferenceType.Should().Be("Booking");
        captured[0].ReferenceId.Should().Be("123");
    }

    [Fact]
    public async Task NotifyUserAsync_WhenRepositoryThrows_DoesNotPropagateException()
    {
        _repoMock.Setup(r => r.AddRangeAsync(It.IsAny<IEnumerable<Notification>>()))
            .ThrowsAsync(new InvalidOperationException("DB unavailable"));

        var sut = CreateSut();

        var act = async () => await sut.NotifyUserAsync(15, "Title", "Body");
        await act.Should().NotThrowAsync();
    }

    [Fact]
    public async Task NotifyRolesAsync_DeduplicatesUsersAndIgnoresEmptyRoles()
    {
        List<Notification>? captured = null;
        _repoMock.Setup(r => r.GetActiveUserIdsByRolesAsync(It.IsAny<IEnumerable<string>>()))
            .ReturnsAsync(new List<int> { 2, 2, 5, -1, 0 });
        _repoMock.Setup(r => r.AddRangeAsync(It.IsAny<IEnumerable<Notification>>()))
            .Callback<IEnumerable<Notification>>(items => captured = items.ToList())
            .Returns(Task.CompletedTask);

        var sut = CreateSut();

        await sut.NotifyRolesAsync(Array.Empty<string>(), "Skip", "Skip");
        _repoMock.Verify(r => r.GetActiveUserIdsByRolesAsync(It.IsAny<IEnumerable<string>>()), Times.Never);

        await sut.NotifyRolesAsync(new[] { "Manager", "Manager" }, "Title", "Body");
        captured.Should().NotBeNull();
        captured!.Select(n => n.UserId).Should().Equal(2, 5);
    }

    [Theory]
    [InlineData("Invoice")]
    [InlineData("Violation")]
    [InlineData("Account")]
    [InlineData("Request")]
    [InlineData("Booking")]
    public async Task NotifyUserAsync_WhenReferenceTypeIsEmailEnabled_SendsEmail(string referenceType)
    {
        _repoMock.Setup(r => r.AddRangeAsync(It.IsAny<IEnumerable<Notification>>()))
            .Returns(Task.CompletedTask);
        _repoMock.Setup(r => r.GetEmailsByUserIdsAsync(It.IsAny<IEnumerable<int>>()))
            .ReturnsAsync(new Dictionary<int, string> { { 15, "sv15@fpt.edu.vn" } });
        _emailServiceMock.Setup(e => e.SendEmailAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>()))
            .ReturnsAsync(true);

        var sut = CreateSut();

        await sut.NotifyUserAsync(15, "Tiêu đề <test>", "Nội dung & chi tiết", referenceType, "123");

        _emailServiceMock.Verify(e => e.SendEmailAsync(
            "sv15@fpt.edu.vn",
            "[KTX] Tiêu đề <test>",
            It.Is<string>(html =>
                html.Contains("Ti&#xEA;u &#x111;&#x1EC1; &lt;test&gt;", StringComparison.Ordinal) ||
                html.Contains("&lt;test&gt;", StringComparison.Ordinal) && html.Contains("&amp;", StringComparison.Ordinal))),
            Times.Once);
    }

    [Theory]
    [InlineData("News")]
    [InlineData("Utility")]
    [InlineData(null)]
    public async Task NotifyUserAsync_WhenReferenceTypeIsNotEmailEnabled_DoesNotSendEmail(string? referenceType)
    {
        _repoMock.Setup(r => r.AddRangeAsync(It.IsAny<IEnumerable<Notification>>()))
            .Returns(Task.CompletedTask);

        var sut = CreateSut();

        await sut.NotifyUserAsync(15, "Thông báo chung", "Nội dung", referenceType, "1");

        _repoMock.Verify(r => r.GetEmailsByUserIdsAsync(It.IsAny<IEnumerable<int>>()), Times.Never);
        _emailServiceMock.Verify(e => e.SendEmailAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>()), Times.Never);
    }

    [Fact]
    public async Task NotifyUserAsync_WhenSkipEmailIsTrue_DoesNotSendEmail()
    {
        _repoMock.Setup(r => r.AddRangeAsync(It.IsAny<IEnumerable<Notification>>()))
            .Returns(Task.CompletedTask);

        var sut = CreateSut();

        await sut.NotifyUserAsync(15, "Khôi phục", "Nội dung", "Account", "15", skipEmail: true);

        _repoMock.Verify(r => r.GetEmailsByUserIdsAsync(It.IsAny<IEnumerable<int>>()), Times.Never);
        _emailServiceMock.Verify(e => e.SendEmailAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>()), Times.Never);
    }

    [Fact]
    public async Task NotifyUserAsync_WhenEmailServiceThrows_DoesNotPropagateException()
    {
        _repoMock.Setup(r => r.AddRangeAsync(It.IsAny<IEnumerable<Notification>>()))
            .Returns(Task.CompletedTask);
        _repoMock.Setup(r => r.GetEmailsByUserIdsAsync(It.IsAny<IEnumerable<int>>()))
            .ReturnsAsync(new Dictionary<int, string> { { 15, "sv15@fpt.edu.vn" } });
        _emailServiceMock.Setup(e => e.SendEmailAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>()))
            .ThrowsAsync(new InvalidOperationException("SMTP down"));

        var sut = CreateSut();

        var act = async () => await sut.NotifyUserAsync(15, "Hóa đơn mới", "Chi tiết", "Invoice", "99");
        await act.Should().NotThrowAsync();
    }

    [Fact]
    public async Task NotifyUserAsync_AfterSavingToRepository_PushesRealtimeNotification()
    {
        _repoMock.Setup(r => r.AddRangeAsync(It.IsAny<IEnumerable<Notification>>()))
            .Returns(Task.CompletedTask);

        var sut = CreateSut();
        await sut.NotifyUserAsync(15, "Đặt phòng thành công", "Chi tiết", "Booking", "42", skipEmail: true);

        _realtimeMock.Verify(d => d.PushNotificationsAsync(
            It.Is<IEnumerable<Notification>>(items =>
                items.Count() == 1 &&
                items.First().UserId == 15 &&
                items.First().Title == "Đặt phòng thành công"),
            default), Times.Once);
    }

    [Fact]
    public async Task NotifyUserAsync_WhenRepositoryThrows_DoesNotPushRealtime()
    {
        _repoMock.Setup(r => r.AddRangeAsync(It.IsAny<IEnumerable<Notification>>()))
            .ThrowsAsync(new InvalidOperationException("DB error"));

        var sut = CreateSut();
        await sut.NotifyUserAsync(15, "Title", "Body");

        _realtimeMock.Verify(
            d => d.PushNotificationsAsync(It.IsAny<IEnumerable<Notification>>(), default),
            Times.Never);
    }

    [Fact]
    public async Task NotifyUserAsync_WhenRealtimeDispatcherThrows_StillSendsEmailAndDoesNotThrow()
    {
        _repoMock.Setup(r => r.AddRangeAsync(It.IsAny<IEnumerable<Notification>>()))
            .Returns(Task.CompletedTask);
        _repoMock.Setup(r => r.GetEmailsByUserIdsAsync(It.IsAny<IEnumerable<int>>()))
            .ReturnsAsync(new Dictionary<int, string> { { 15, "sv15@fpt.edu.vn" } });
        _emailServiceMock.Setup(e => e.SendEmailAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>()))
            .ReturnsAsync(true);
        _realtimeMock.Setup(d => d.PushNotificationsAsync(It.IsAny<IEnumerable<Notification>>(), default))
            .ThrowsAsync(new InvalidOperationException("SignalR down"));

        var sut = CreateSut();
        var act = async () => await sut.NotifyUserAsync(15, "Hóa đơn mới", "Chi tiết", "Invoice", "99");

        await act.Should().NotThrowAsync();
        _emailServiceMock.Verify(
            e => e.SendEmailAsync("sv15@fpt.edu.vn", "[KTX] Hóa đơn mới", It.IsAny<string>()),
            Times.Once);
    }

    [Fact]
    public async Task MarkAsReadAndMarkAllAsRead_PushesUpdatedUnreadCountViaRealtime()
    {
        var entity = new Notification
        {
            Id = 5,
            UserId = 10,
            Channel = "InApp",
            Title = "Test",
            ReadFlag = true,
            ReadTime = DateTime.UtcNow,
            SentTime = DateTime.UtcNow.AddMinutes(-5)
        };
        _repoMock.Setup(r => r.MarkAsReadAsync(5, 10, It.IsAny<DateTime>()))
            .ReturnsAsync((entity, 2));
        _repoMock.Setup(r => r.MarkAllAsReadAsync(10, It.IsAny<DateTime>()))
            .ReturnsAsync(2);

        var sut = CreateSut();

        await sut.MarkAsReadAsync(10, 5);
        await sut.MarkAllAsReadAsync(10);

        _realtimeMock.Verify(d => d.PushUnreadCountAsync(10, 2, default), Times.Once);
        _realtimeMock.Verify(d => d.PushUnreadCountAsync(10, 0, default), Times.Once);
    }

    [Fact]
    public async Task NotifyRolesAsync_WhenSkipEmailIsTrue_DoesNotSendEmail()
    {
        _repoMock.Setup(r => r.GetActiveUserIdsByRolesAsync(It.IsAny<IEnumerable<string>>()))
            .ReturnsAsync(new List<int> { 2, 3 });
        _repoMock.Setup(r => r.AddRangeAsync(It.IsAny<IEnumerable<Notification>>()))
            .Returns(Task.CompletedTask);

        var sut = CreateSut();

        await sut.NotifyRolesAsync(
            new[] { "Manager" },
            "Biên bản vi phạm mới",
            "Chi tiết",
            "Violation",
            "10",
            skipEmail: true);

        _repoMock.Verify(r => r.GetEmailsByUserIdsAsync(It.IsAny<IEnumerable<int>>()), Times.Never);
        _emailServiceMock.Verify(
            e => e.SendEmailAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>()),
            Times.Never);
    }

    [Fact]
    public async Task GetMyNotificationsAsync_NormalizesKeepingReferenceType()
    {
        _repoMock.Setup(r => r.GetUserNotificationsAsync(
                10, false, 1, 20, "all", "Keeping", null))
            .ReturnsAsync((new List<Notification>(), 0, 0));

        var sut = CreateSut();

        await sut.GetMyNotificationsAsync(10, referenceType: " keeping ");

        _repoMock.Verify(r => r.GetUserNotificationsAsync(
            10, false, 1, 20, "all", "Keeping", null), Times.Once);
    }
}
