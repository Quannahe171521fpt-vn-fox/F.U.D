using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace FUD.Hubs;

[Authorize(Roles = "Student,Manager,Guard")]
public class NotificationHub : Hub
{
}
