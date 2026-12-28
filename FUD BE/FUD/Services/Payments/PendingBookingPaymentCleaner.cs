using FUD.DTOs.Booking;
using FUD.DTOs.Payments;
using FUD.Models;
using Microsoft.EntityFrameworkCore;

namespace FUD.Services.Payments
{
    /// <summary>
    /// Helper dùng chung để xóa triệt để đơn đặt/giữ phòng chưa thanh toán (Pending Payment)
    /// cùng hóa đơn RoomFee, phiên QR liên quan và trả giường về trạng thái trống (Free)
    /// khi sinh viên hủy tại màn hình QR hoặc khi hết thời gian thanh toán.
    /// </summary>
    public static class PendingBookingPaymentCleaner
    {
        /// <summary>
        /// Tìm và xóa các đơn Booking / Keeping ở trạng thái 'Pending Payment' đã quá hạn thanh toán
        /// (quá PaymentDeadline hoặc phiên VietQR đang chạy đã quá ExpiryTime).
        /// </summary>
        public static async Task<int> PurgeExpiredPendingBookingsAsync(
            FudContext context,
            DateTime serverNow,
            DateTime vnNow,
            CancellationToken ct = default)
        {
            var expiredByDeadline = await context.BookingRequests
                .AsNoTracking()
                .Where(b => b.Status == BookingStatusConstants.PendingPayment
                            && b.PaymentDeadline <= vnNow)
                .Select(b => b.Id)
                .ToListAsync(ct);

            var candidateBookingIdsByQr = await context.BookingRequests
                .AsNoTracking()
                .Where(b => b.Status == BookingStatusConstants.PendingPayment)
                .Select(b => b.Id)
                .ToListAsync(ct);

            var expiredByQr = new List<int>();
            if (candidateBookingIdsByQr.Count > 0)
            {
                var candidateSet = candidateBookingIdsByQr.ToHashSet();
                var pendingInvoices = await context.Invoices
                    .AsNoTracking()
                    .Where(i => i.BookingRequestId != null
                                && candidateSet.Contains(i.BookingRequestId.Value)
                                && i.DeletedAt == null
                                && i.Status != InvoiceStatuses.Paid)
                    .Select(i => new { i.Id, BookingId = i.BookingRequestId!.Value })
                    .ToListAsync(ct);

                if (pendingInvoices.Count > 0)
                {
                    var invoiceIds = pendingInvoices.Select(x => x.Id).ToList();
                    var txLinks = await context.TransactionInvoices
                        .AsNoTracking()
                        .Include(ti => ti.Transaction)
                        .Where(ti => invoiceIds.Contains(ti.InvoiceId)
                                     && ti.Transaction.DeletedAt == null)
                        .Select(ti => new
                        {
                            ti.InvoiceId,
                            ti.Transaction.Status,
                            ti.Transaction.ExpiryTime
                        })
                        .ToListAsync(ct);

                    foreach (var group in pendingInvoices.GroupBy(x => x.BookingId))
                    {
                        var invIds = group.Select(g => g.Id).ToHashSet();
                        var relatedTxs = txLinks.Where(t => invIds.Contains(t.InvoiceId)).ToList();
                        if (relatedTxs.Count == 0)
                        {
                            continue;
                        }

                        var hasLiveProcessingQr = relatedTxs.Any(t =>
                            t.Status == PaymentTransactionStatuses.Processing
                            && t.ExpiryTime > serverNow);

                        var hasExpiredProcessingQr = relatedTxs.Any(t =>
                            t.Status == PaymentTransactionStatuses.Processing
                            && t.ExpiryTime <= serverNow);

                        if (!hasLiveProcessingQr && hasExpiredProcessingQr)
                        {
                            expiredByQr.Add(group.Key);
                        }
                    }
                }
            }

            var targetIds = expiredByDeadline
                .Concat(expiredByQr)
                .Distinct()
                .ToList();

            if (targetIds.Count == 0)
            {
                return 0;
            }

            var (purgedIds, _) = await PurgeBookingRequestsAsync(
                context,
                targetIds,
                "Hệ thống tự động hủy đơn đặt/giữ phòng do hết thời gian thanh toán.",
                ct);

            return purgedIds.Count;
        }

        /// <summary>
        /// Xóa các đơn Booking / Keeping ở trạng thái 'Pending Payment' theo danh sách ID,
        /// xóa toàn bộ Invoice_Items / Transaction_Invoices / Payment_Transactions (orphan) / Invoices,
        /// và trả trạng thái giường 'Holding' về 'Free' nếu giường không còn đơn hay cư trú khác chiếm chỗ.
        /// </summary>
        public static async Task<(List<int> PurgedBookingIds, string? CancelledBookingKind)> PurgeBookingRequestsAsync(
            FudContext context,
            IReadOnlyCollection<int> bookingRequestIds,
            string reason,
            CancellationToken ct = default)
        {
            if (bookingRequestIds == null || bookingRequestIds.Count == 0)
            {
                return (new List<int>(), null);
            }

            var idList = bookingRequestIds.Distinct().ToList();

            var ownTransaction = context.Database.IsRelational() && context.Database.CurrentTransaction == null
                ? await context.Database.BeginTransactionAsync(ct)
                : null;

            try
            {
                var targetBookings = await context.BookingRequests
                    .Where(b => idList.Contains(b.Id)
                                && b.Status == BookingStatusConstants.PendingPayment)
                    .ToListAsync(ct);

                if (targetBookings.Count == 0)
                {
                    if (ownTransaction != null)
                    {
                        await ownTransaction.CommitAsync(ct);
                    }
                    return (new List<int>(), null);
                }

                var purgedIds = targetBookings.Select(b => b.Id).ToList();
                var purgedIdSet = purgedIds.ToHashSet();
                var cancelledKind = targetBookings.First().BookingKind;
                var affectedBedIds = targetBookings.Select(b => b.BedId).Distinct().ToList();

                var targetInvoices = await context.Invoices
                    .Where(i => i.BookingRequestId != null
                                && purgedIdSet.Contains(i.BookingRequestId.Value)
                                && i.Status != InvoiceStatuses.Paid)
                    .ToListAsync(ct);

                var invoiceIds = targetInvoices.Select(i => i.Id).ToList();
                var invoiceIdSet = invoiceIds.ToHashSet();

                // Kiểm tra các bảng khác có khóa ngoại trỏ vào Invoice / BookingRequest không.
                var hasComplaintRef = invoiceIds.Count > 0 && await context.ComplaintRequests
                    .AsNoTracking()
                    .AnyAsync(c => c.InvoiceId != null && invoiceIdSet.Contains(c.InvoiceId.Value), ct);

                var hasResidencyRef = await context.Residencies
                    .AsNoTracking()
                    .AnyAsync(r => r.SourceBookingId != null && purgedIdSet.Contains(r.SourceBookingId.Value), ct);

                var hasRefundRef = invoiceIds.Count > 0 && await context.Refunds
                    .AsNoTracking()
                    .AnyAsync(rf => rf.RelatedInvoiceId != null && invoiceIdSet.Contains(rf.RelatedInvoiceId.Value), ct);

                if (hasComplaintRef || hasResidencyRef || hasRefundRef)
                {
                    // Fallback an toàn nếu đã có bản ghi liên quan tham chiếu khóa ngoại.
                    var now = DateTime.Now;
                    foreach (var inv in targetInvoices)
                    {
                        inv.Status = InvoiceStatuses.Cancelled;
                        inv.CancelReason = reason;
                        inv.DeletedAt = now;
                    }

                    foreach (var booking in targetBookings)
                    {
                        booking.Status = BookingStatusConstants.Cancelled;
                        booking.CancelReason = reason;
                        booking.CancelledBySystem = true;
                    }

                    await context.SaveChangesAsync(ct);
                    await ReleaseUnoccupiedHoldingBedsAsync(context, affectedBedIds, ct);

                    if (ownTransaction != null)
                    {
                        await ownTransaction.CommitAsync(ct);
                    }

                    return (purgedIds, cancelledKind);
                }

                // ── Trình tự xóa an toàn theo Trigger SQL Server & Foreign Keys ──
                // 1. Trigger trg_InvoiceItems_LockedAfterUnpaid chỉ cho phép xóa Invoice_Items
                //    khi Invoice đang có Status = 'Unpaid'.
                if (targetInvoices.Count > 0)
                {
                    var needUnlockToUnpaid = false;
                    foreach (var inv in targetInvoices)
                    {
                        if (inv.Status != InvoiceStatuses.Unpaid)
                        {
                            inv.Status = InvoiceStatuses.Unpaid;
                            needUnlockToUnpaid = true;
                        }
                    }

                    if (needUnlockToUnpaid)
                    {
                        await context.SaveChangesAsync(ct);
                    }

                    // 2. Xóa toàn bộ Invoice_Items của các hóa đơn cần xóa.
                    var invoiceItems = await context.InvoiceItems
                        .Where(it => invoiceIdSet.Contains(it.InvoiceId))
                        .ToListAsync(ct);

                    if (invoiceItems.Count > 0)
                    {
                        context.InvoiceItems.RemoveRange(invoiceItems);
                        await context.SaveChangesAsync(ct);
                    }

                    // 3. Xóa Transaction_Invoices và Payment_Transactions mồ côi (chỉ gắn với hóa đơn bị xóa).
                    var txLinks = await context.TransactionInvoices
                        .Where(ti => invoiceIdSet.Contains(ti.InvoiceId))
                        .ToListAsync(ct);

                    if (txLinks.Count > 0)
                    {
                        var candidateTxIds = txLinks.Select(ti => ti.TransactionId).Distinct().ToList();
                        var candidateTxs = await context.PaymentTransactions
                            .Include(t => t.TransactionInvoices)
                            .Include(t => t.Refunds)
                            .Where(t => candidateTxIds.Contains(t.Id))
                            .ToListAsync(ct);

                        context.TransactionInvoices.RemoveRange(txLinks);

                        foreach (var tx in candidateTxs)
                        {
                            if (tx.Status != PaymentTransactionStatuses.Success
                                && tx.Refunds.Count == 0
                                && tx.TransactionInvoices.All(ti => invoiceIdSet.Contains(ti.InvoiceId)))
                            {
                                context.PaymentTransactions.Remove(tx);
                            }
                        }

                        await context.SaveChangesAsync(ct);
                    }

                    // 4. Xóa Invoices của đơn đặt/giữ phòng.
                    context.Invoices.RemoveRange(targetInvoices);
                    await context.SaveChangesAsync(ct);
                }

                // Xóa các thông báo nhắc thanh toán chưa đọc trỏ tới đơn vừa bị xóa.
                var purgedIdStrings = purgedIds.Select(id => id.ToString()).ToList();
                var staleNotifications = await context.Notifications
                    .Where(n => !n.ReadFlag
                                && n.ReferenceId != null
                                && purgedIdStrings.Contains(n.ReferenceId)
                                && (n.ReferenceType == "Booking" || n.ReferenceType == "Keeping"))
                    .ToListAsync(ct);

                if (staleNotifications.Count > 0)
                {
                    context.Notifications.RemoveRange(staleNotifications);
                }

                // 5. Xóa Booking_Requests và trả giường 'Holding' về 'Free' nếu không còn ai giữ/ở.
                context.BookingRequests.RemoveRange(targetBookings);
                await context.SaveChangesAsync(ct);

                await ReleaseUnoccupiedHoldingBedsAsync(context, affectedBedIds, ct);

                if (ownTransaction != null)
                {
                    await ownTransaction.CommitAsync(ct);
                }

                return (purgedIds, cancelledKind);
            }
            catch
            {
                if (ownTransaction != null)
                {
                    await ownTransaction.RollbackAsync(ct);
                }
                throw;
            }
            finally
            {
                if (ownTransaction != null)
                {
                    await ownTransaction.DisposeAsync();
                }
            }
        }

        private static async Task ReleaseUnoccupiedHoldingBedsAsync(
            FudContext context,
            IReadOnlyCollection<int> bedIds,
            CancellationToken ct)
        {
            if (bedIds.Count == 0)
            {
                return;
            }

            var beds = await context.Beds
                .Where(b => bedIds.Contains(b.Id) && b.Status == "Holding")
                .ToListAsync(ct);

            if (beds.Count == 0)
            {
                return;
            }

            var changed = false;
            foreach (var bed in beds)
            {
                var hasResidency = await context.Residencies
                    .AsNoTracking()
                    .AnyAsync(r => r.BedId == bed.Id
                                   && (r.Status == "Active" || r.Status == "Reserved"), ct);

                if (hasResidency)
                {
                    continue;
                }

                var hasBooking = await context.BookingRequests
                    .AsNoTracking()
                    .AnyAsync(b => b.BedId == bed.Id
                                   && (b.Status == BookingStatusConstants.PendingPayment
                                       || b.Status == BookingStatusConstants.Pending
                                       || b.Status == BookingStatusConstants.Approved), ct);

                if (!hasBooking)
                {
                    bed.Status = "Free";
                    changed = true;
                }
            }

            if (changed)
            {
                await context.SaveChangesAsync(ct);
            }
        }
    }
}
