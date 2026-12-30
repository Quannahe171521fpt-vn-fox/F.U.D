import React, { useCallback, useEffect, useState } from 'react';
import { requestApi, type RequestItemDto } from '../../services/api';
import { ImageLightboxModal } from '../../components/ImageLightboxModal';
import { formatDate, formatDateTime } from '../../utils/dateUtils';
import { useRealtimeRefresh } from '../../utils/useRealtimeRefresh';

interface BedTransferSettlementPageProps {
  requestId: number;
  initialRequest?: RequestItemDto;
  onBack: () => void;
  onCompleted: (successMessage: string) => void;
}

const formatVnd = (val?: number | null) => `${Math.round(val || 0).toLocaleString('vi-VN')} đ`;
const formatNum = (val?: number | null) =>
  val === undefined || val === null ? '—' : Number(val).toLocaleString('vi-VN', { maximumFractionDigits: 2 });

export const BedTransferSettlementPage: React.FC<BedTransferSettlementPageProps> = ({
  requestId,
  initialRequest,
  onBack,
  onCompleted,
}) => {
  const [request, setRequest] = useState<RequestItemDto | null>(initialRequest ?? null);
  const [loading, setLoading] = useState(!initialRequest);
  const [managerNote, setManagerNote] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [lightbox, setLightbox] = useState<{ url: string; title: string; subtitle?: string } | null>(null);

  const loadRequest = useCallback(
    async (showLoadingIndicator = true) => {
      if (showLoadingIndicator) {
        setLoading(true);
      }
      setErrorMsg('');
      try {
        const list = await requestApi.getAll({ requestType: 'BedTransfer' });
        const matched = list.find((item) => item.id === requestId) ?? null;
        setRequest(matched);
      } catch (err: any) {
        if (showLoadingIndicator) {
          setErrorMsg(err?.message || 'Không thể tải thông tin quyết toán chuyển giường.');
        }
      } finally {
        if (showLoadingIndicator) {
          setLoading(false);
        }
      }
    },
    [requestId]
  );

  useEffect(() => {
    void loadRequest(!initialRequest);
  }, [loadRequest, initialRequest]);

  useRealtimeRefresh(['Request', 'Invoice'], () => loadRequest(false), {
    fallbackPollingMs: 30000,
  });

  const bt = request?.bedTransfer;
  const handover = bt?.handover;
  const meterReadings = bt?.meterReadings ?? [];
  const handoverItems = handover?.items ?? [];
  const invoices = bt?.invoices ?? [];
  const isApproved = request?.status === 'Approved';
  const isCompleted = request?.status === 'Completed';
  const isRejected = request?.status === 'Rejected';
  const isReadOnly = !isApproved;

  const damagedCount = handoverItems.filter((item) => item.itemCondition !== 'Good').length;
  const proratePositive = Math.max(0, bt?.priceDifference ?? 0);
  const utilityShareAmount = bt?.utilityShareAmount ?? 0;
  const equipmentCompAmount = bt?.equipmentCompensationAmount ?? handover?.totalCompensation ?? 0;
  const totalOutstanding = bt?.totalOutstandingAmount ?? proratePositive + utilityShareAmount + equipmentCompAmount;

  const handleCompleteBedTransfer = async () => {
    if (!request || !bt || !handover || submitting || isReadOnly) return;

    setSubmitting(true);
    setErrorMsg('');
    try {
      const updated = await requestApi.process(request.id, {
        decision: 'Completed',
        note: managerNote.trim() || undefined,
      });

      const issuedCount = updated.bedTransfer?.invoices?.length ?? 0;
      const msg =
        issuedCount > 0
          ? `Đã phát hành ${issuedCount} hóa đơn và đẩy sang mục Thanh toán hóa đơn của sinh viên; hoàn tất chuyển giường cho đơn ${request.requestCode}.`
          : `Đã hoàn tất chuyển giường cho đơn ${request.requestCode} (không phát sinh hóa đơn công nợ).`;

      window.dispatchEvent(new Event('UDM:badges-updated'));
      onCompleted(msg);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Lỗi khi hoàn tất chuyển giường.');
    } finally {
      setSubmitting(false);
    }
  };

  const statusBadge = (() => {
    if (isCompleted) return { label: 'Đã hoàn tất chuyển giường', bg: '#DCFCE7', color: '#15803D' };
    if (isRejected) return { label: 'Đã từ chối', bg: '#FEE2E2', color: '#B91C1C' };
    if (isApproved && handover) return { label: 'Sẵn sàng phát hành HĐ & Chuyển giường', bg: '#D1FAE5', color: '#047857' };
    if (isApproved) return { label: 'Đang chờ Bảo vệ kiểm tra', bg: '#FEF3C7', color: '#92400E' };
    return { label: 'Đang chờ duyệt Bước 1', bg: '#EFF6FF', color: '#1D4ED8' };
  })();

  return (
    <div style={{ padding: '24px 32px', maxWidth: 1200, margin: '0 auto' }}>
      {/* Top Navigation Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18, flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            type="button"
            onClick={onBack}
            style={{
              padding: '8px 14px',
              backgroundColor: '#FFFFFF',
              border: '1px solid #CBD5E1',
              borderRadius: 8,
              fontSize: 13,
              fontWeight: 600,
              color: '#334155',
              cursor: 'pointer',
            }}
          >
            ← Quay lại danh sách đơn
          </button>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#1DA1F2', textTransform: 'uppercase', letterSpacing: 0.5 }}>
              Quyết toán chuyển giường / đổi phòng (Bed Transfer)
            </div>
            <h1 style={{ margin: '2px 0 0', fontSize: 22, fontWeight: 700, color: '#0F172A' }}>
              {request ? `${request.requestCode} — ${request.studentName} (${request.studentCode})` : `Đơn #${requestId}`}
            </h1>
          </div>
        </div>

        {request && (
          <span
            style={{
              padding: '6px 14px',
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              backgroundColor: statusBadge.bg,
              color: statusBadge.color,
            }}
          >
            {statusBadge.label}
          </span>
        )}
      </div>

      {errorMsg && (
        <div
          style={{
            marginBottom: 16,
            padding: '12px 16px',
            borderRadius: 8,
            backgroundColor: '#FEF2F2',
            border: '1px solid #FCA5A5',
            color: '#991B1B',
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div
          style={{
            padding: 48,
            textAlign: 'center',
            backgroundColor: '#FFFFFF',
            borderRadius: 12,
            border: '1px solid #E2E8F0',
            color: '#64748B',
            fontSize: 14,
          }}
        >
          Đang tải thông tin quyết toán chuyển giường &amp; biên bản kiểm tra phòng...
        </div>
      ) : !request || !bt ? (
        <div
          style={{
            padding: 36,
            textAlign: 'center',
            backgroundColor: '#FFFFFF',
            borderRadius: 12,
            border: '1px solid #E2E8F0',
            color: '#B91C1C',
          }}
        >
          Không tìm thấy thông tin quyết toán cho đơn chuyển giường này.
        </div>
      ) : (
        <>
          {isApproved && !handover && (
            <div
              style={{
                marginBottom: 18,
                padding: '14px 16px',
                borderRadius: 10,
                backgroundColor: '#FFFBEB',
                border: '1px solid #FDE68A',
                color: '#92400E',
                fontSize: 13,
                lineHeight: 1.6,
              }}
            >
              <strong>Lưu ý:</strong> Đơn đã qua Bước 1 và đang chờ Bảo vệ{' '}
              <strong>{bt.assignedGuardName || 'được phân công'}</strong> kiểm tra thiết bị phòng cũ và chốt chỉ số điện nước.
              Nút phát hành hóa đơn &amp; hoàn tất chuyển giường chỉ bật sau khi Bảo vệ gửi biên bản.
            </div>
          )}

          {/* Header Card: Sinh viên, Từ giường -> Chuyển đến, Ngày chuyển & Bảo vệ */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: 12,
              padding: '18px 20px',
              marginBottom: 18,
              boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
            }}
          >
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                gap: 16,
              }}
            >
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>Sinh viên</div>
                <div style={{ fontSize: 15, fontWeight: 700, color: '#0F172A', marginTop: 4 }}>{request.studentName}</div>
                <div style={{ fontSize: 12.5, color: '#475569', marginTop: 2 }}>
                  MSSV: <strong>{request.studentCode}</strong>
                </div>
                <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
                  Gửi đơn lúc: {formatDateTime(request.createdTime)}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>Từ giường hiện tại</div>
                <div style={{ fontSize: 15, fontWeight: 700, color: '#0F172A', marginTop: 4 }}>
                  P.{bt.fromRoomNumber} — Giường {bt.fromBedCode}
                </div>
                <div style={{ fontSize: 12.5, color: '#475569', marginTop: 2 }}>
                  {bt.fromDormName} · {bt.fromBlockName}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#1D4ED8', textTransform: 'uppercase' }}>Chuyển đến giường mới</div>
                <div style={{ fontSize: 15, fontWeight: 700, color: '#1D4ED8', marginTop: 4 }}>
                  P.{bt.toRoomNumber} — Giường {bt.toBedCode}
                </div>
                <div style={{ fontSize: 12.5, color: '#475569', marginTop: 2 }}>
                  {bt.toDormName} · {bt.toBlockName}
                </div>
                <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>{bt.toRoomTypeName}</div>
              </div>

              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>Lịch chuyển &amp; Phụ trách</div>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#0F172A', marginTop: 4 }}>
                  Ngày chuyển: {bt.transferDate ? formatDate(bt.transferDate) : '—'}
                </div>
                {bt.assignedGuardName && (
                  <div style={{ fontSize: 12.5, color: '#475569', marginTop: 2 }}>
                    Bảo vệ: <strong>{bt.assignedGuardName}</strong> ({bt.assignedGuardCode || 'Guard'})
                  </div>
                )}
                {request.processedByName && (
                  <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
                    Người xử lý: <strong>{request.processedByName}</strong>
                  </div>
                )}
              </div>
            </div>

            {request.reason && (
              <div
                style={{
                  marginTop: 14,
                  paddingTop: 12,
                  borderTop: '1px dashed #E2E8F0',
                  fontSize: 13,
                  color: '#334155',
                }}
              >
                <strong style={{ color: '#475569' }}>Lý do sinh viên trình bày:</strong>{' '}
                <span style={{ whiteSpace: 'pre-line' }}>{request.reason}</span>
              </div>
            )}
          </div>

          {/* 1. Bảng tính phí Prorate chuyển giường */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: 12,
              padding: '18px 20px',
              marginBottom: 18,
              boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#1D4ED8' }}>
                  1. Chi tiết tính phí Prorate chuyển giường
                </h3>
                <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
                  Đối chiếu chi phí theo số ngày lưu trú thực tế tại giường cũ và số ngày còn lại tại giường mới.
                </div>
              </div>
              {bt.priceDifference != null && (
                <span
                  style={{
                    padding: '4px 10px',
                    borderRadius: 999,
                    fontSize: 12,
                    fontWeight: 700,
                    backgroundColor: bt.priceDifference > 0 ? '#FEF2F2' : '#ECFDF5',
                    color: bt.priceDifference > 0 ? '#B91C1C' : '#047857',
                    border: `1px solid ${bt.priceDifference > 0 ? '#FECACA' : '#A7F3D0'}`,
                  }}
                >
                  Chênh lệch Prorate: {formatVnd(bt.priceDifference)}
                </span>
              )}
            </div>

            {bt.daysStayed != null || bt.daysRemaining != null ? (
              <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: 8 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ backgroundColor: '#F8FAFC', color: '#334155', textAlign: 'left' }}>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>Hạng mục</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>Phòng / Giường</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right' }}>Số ngày</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right' }}>Đơn giá / ngày</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right' }}>Thành tiền</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ borderBottom: '1px solid #F1F5F9' }}>
                      <td style={{ padding: '10px 12px', fontWeight: 600, color: '#0F172A' }}>Giường cũ (đã ở)</td>
                      <td style={{ padding: '10px 12px', color: '#475569' }}>
                        P.{bt.fromRoomNumber} — Giường {bt.fromBedCode}
                      </td>
                      <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600 }}>{bt.daysStayed ?? 0} ngày</td>
                      <td style={{ padding: '10px 12px', textAlign: 'right', color: '#475569' }}>
                        {formatVnd(bt.oldBedDailyRate)}
                      </td>
                      <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: '#0F172A' }}>
                        {formatVnd(bt.oldBedAmount)}
                      </td>
                    </tr>
                    <tr style={{ borderBottom: '1px solid #F1F5F9', backgroundColor: '#EFF6FF' }}>
                      <td style={{ padding: '10px 12px', fontWeight: 600, color: '#1D4ED8' }}>Giường mới (còn lại)</td>
                      <td style={{ padding: '10px 12px', color: '#1E40AF' }}>
                        P.{bt.toRoomNumber} — Giường {bt.toBedCode} ({bt.toRoomTypeName})
                      </td>
                      <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600 }}>{bt.daysRemaining ?? 0} ngày</td>
                      <td style={{ padding: '10px 12px', textAlign: 'right', color: '#1E40AF' }}>
                        {formatVnd(bt.newBedDailyRate)}
                      </td>
                      <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: '#1D4ED8' }}>
                        {formatVnd(bt.newBedAmount)}
                      </td>
                    </tr>
                    <tr style={{ borderBottom: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
                      <td colSpan={4} style={{ padding: '10px 12px', fontWeight: 600, color: '#475569' }}>
                        Số tiền phòng sinh viên đã thanh toán trước đó
                      </td>
                      <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: '#047857' }}>
                        − {formatVnd(bt.amountAlreadyPaid)}
                      </td>
                    </tr>
                    <tr style={{ backgroundColor: '#F8FAFC', borderTop: '2px solid #CBD5E1', fontWeight: 700 }}>
                      <td colSpan={4} style={{ padding: '11px 12px', color: '#0F172A' }}>
                        Chênh lệch Prorate (Tiền giường cũ + Tiền giường mới − Đã thanh toán)
                      </td>
                      <td
                        style={{
                          padding: '11px 12px',
                          textAlign: 'right',
                          fontSize: 15,
                          color: (bt.priceDifference ?? 0) > 0 ? '#B91C1C' : '#047857',
                        }}
                      >
                        {formatVnd(bt.priceDifference)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ fontSize: 13, color: '#475569' }}>
                Chênh lệch chi phí (Prorate):{' '}
                <strong style={{ color: (bt.priceDifference ?? 0) > 0 ? '#B91C1C' : '#047857' }}>
                  {formatVnd(bt.priceDifference)}
                </strong>
              </div>
            )}
          </div>

          {/* 2. Chỉ số Điện & Nước chốt phòng cũ */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: 12,
              padding: '18px 20px',
              marginBottom: 18,
              boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#0284C7' }}>
                  2. Chỉ số Điện &amp; Nước chốt phòng cũ (P.{bt.fromRoomNumber})
                </h3>
                <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
                  Số công tơ do Bảo vệ ghi nhận tại thời điểm kiểm tra bàn giao giường cũ.
                </div>
              </div>
              <span
                style={{
                  padding: '4px 10px',
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 700,
                  backgroundColor: utilityShareAmount > 0 ? '#F0F9FF' : '#ECFDF5',
                  color: utilityShareAmount > 0 ? '#0284C7' : '#047857',
                  border: `1px solid ${utilityShareAmount > 0 ? '#FED7AA' : '#A7F3D0'}`,
                }}
              >
                Phí Điện/Nước chia SV: {formatVnd(utilityShareAmount)}
              </span>
            </div>

            {meterReadings.length === 0 ? (
              <div
                style={{
                  padding: '18px 16px',
                  borderRadius: 8,
                  backgroundColor: '#F8FAFC',
                  border: '1px dashed #CBD5E1',
                  color: '#64748B',
                  fontSize: 13,
                }}
              >
                Chưa có chỉ số Điện/Nước chốt phòng cũ (đang chờ Bảo vệ kiểm tra và gửi biên bản).
              </div>
            ) : (
              <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: 8 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ backgroundColor: '#F8FAFC', color: '#334155', textAlign: 'left' }}>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>Loại công tơ</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right' }}>Chỉ số cũ</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right' }}>Chỉ số chốt</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right' }}>Tiêu thụ</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right' }}>Số SV chia</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right' }}>Định mức/SV</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right' }}>Tính tiền/SV</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right' }}>Phí chia SV</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'center' }}>Minh chứng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {meterReadings.map((mr) => {
                      const isElec = mr.meterType === 'Electricity';
                      const unit = isElec ? 'kWh' : 'm³';
                      return (
                        <tr
                          key={mr.id}
                          style={{
                            borderBottom: '1px solid #F1F5F9',
                            backgroundColor: isElec ? '#F0F9FF' : '#EFF6FF',
                          }}
                        >
                          <td style={{ padding: '10px 12px', fontWeight: 700, color: isElec ? '#0284C7' : '#1D4ED8' }}>
                            {isElec ? 'Điện (kWh)' : 'Nước (m³)'}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', color: '#475569' }}>
                            {formatNum(mr.previousValue)}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: '#0F172A' }}>
                            {formatNum(mr.currentValue)}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: isElec ? '#0284C7' : '#1D4ED8' }}>
                            {formatNum(mr.consumption)} {unit}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', color: '#334155' }}>
                            {mr.residentCount} SV
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', color: '#047857', fontWeight: 600 }}>
                            {formatNum(mr.freeQuota ?? 0)} {unit}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', color: '#334155', fontWeight: 600 }}>
                            {formatNum(mr.billableConsumption ?? mr.consumption / Math.max(1, mr.residentCount))} {unit}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: '#0369A1' }}>
                            {formatVnd(mr.studentShareCost)}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                            {mr.evidenceImageUrl ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setLightbox({
                                    url: mr.evidenceImageUrl!,
                                    title: `Ảnh công tơ ${isElec ? 'Điện' : 'Nước'} — P.${bt.fromRoomNumber}`,
                                    subtitle: `Chỉ số: ${mr.previousValue} → ${mr.currentValue} (${mr.consumption} ${unit})`,
                                  })
                                }
                                style={{
                                  padding: '4px 10px',
                                  borderRadius: 6,
                                  border: '1px solid #BFDBFE',
                                  backgroundColor: '#FFFFFF',
                                  color: '#1D4ED8',
                                  fontSize: 11.5,
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                }}
                              >
                                Xem ảnh công tơ
                              </button>
                            ) : (
                              <span style={{ color: '#94A3B8', fontSize: 12 }}>—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    <tr style={{ backgroundColor: '#F8FAFC', borderTop: '2px solid #CBD5E1', fontWeight: 700 }}>
                      <td colSpan={5} style={{ padding: '11px 12px', color: '#0F172A' }}>
                        Tổng tiền Điện/Nước chốt phòng cũ
                      </td>
                      <td style={{ padding: '11px 12px', textAlign: 'right', fontSize: 14, color: '#0369A1' }}>
                        {formatVnd(utilityShareAmount)}
                      </td>
                      <td />
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 3. Biên bản Kiểm tra thiết bị phòng cũ */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: 12,
              padding: '18px 20px',
              marginBottom: 18,
              boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#0F172A' }}>
                  3. Biên bản Kiểm tra thiết bị phòng cũ{handover ? ` (${handover.handoverCode})` : ''}
                </h3>
                {handover ? (
                  <div style={{ fontSize: 12, color: '#64748B', marginTop: 3 }}>
                    Bảo vệ kiểm tra: <strong>{handover.inspectorName}</strong> · Thời gian:{' '}
                    <strong>{handover.completedTime ? formatDateTime(handover.completedTime) : '—'}</strong> ·{' '}
                    Tổng kiểm tra: <strong>{handoverItems.length} thiết bị</strong>
                    {damagedCount > 0 ? ` (${damagedCount} hư hỏng/thiếu)` : ' (tất cả bình thường)'}
                  </div>
                ) : (
                  <div style={{ fontSize: 12, color: '#64748B', marginTop: 3 }}>
                    Danh sách thiết bị phòng cũ được nạp tự động sau khi Bảo vệ hoàn tất kiểm tra.
                  </div>
                )}
              </div>

              {handover && (
                <span
                  style={{
                    padding: '4px 10px',
                    borderRadius: 999,
                    fontSize: 12,
                    fontWeight: 700,
                    backgroundColor: handover.studentAcceptedFlag ? '#ECFDF5' : '#FEF3C7',
                    color: handover.studentAcceptedFlag ? '#047857' : '#92400E',
                    border: `1px solid ${handover.studentAcceptedFlag ? '#A7F3D0' : '#FDE68A'}`,
                  }}
                >
                  Chứng kiến 3 bên: {handover.studentAcceptedFlag ? 'Đã đồng thuận' : 'Chờ xác nhận'}
                </span>
              )}
            </div>

            {handover?.inspectionNote && (
              <div
                style={{
                  marginBottom: 12,
                  padding: '10px 12px',
                  borderRadius: 8,
                  backgroundColor: '#F8FAFC',
                  border: '1px solid #E2E8F0',
                  fontSize: 12.5,
                  color: '#334155',
                }}
              >
                <strong>Ghi chú bàn giao của Bảo vệ:</strong> {handover.inspectionNote}
              </div>
            )}

            {!handover ? (
              <div
                style={{
                  padding: '18px 16px',
                  borderRadius: 8,
                  backgroundColor: '#F8FAFC',
                  border: '1px dashed #CBD5E1',
                  color: '#64748B',
                  fontSize: 13,
                }}
              >
                Chưa có biên bản kiểm tra thiết bị phòng cũ.
              </div>
            ) : handoverItems.length === 0 ? (
              <div
                style={{
                  padding: '18px 16px',
                  borderRadius: 8,
                  backgroundColor: '#F8FAFC',
                  border: '1px dashed #CBD5E1',
                  color: '#047857',
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                Không có hạng mục thiết bị nào trong biên bản kiểm tra (0 đ).
              </div>
            ) : (
              <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: 8 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ backgroundColor: '#F8FAFC', color: '#334155', textAlign: 'left' }}>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', width: '6%' }}>#</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', width: '20%' }}>Mã thiết bị</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', width: '26%' }}>Tên thiết bị</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', width: '14%' }}>Hiện trạng</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', width: '20%' }}>Mô tả</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', width: '14%', textAlign: 'right' }}>
                        Bồi thường (VNĐ)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {handoverItems.map((item, idx) => {
                      const isGood = item.itemCondition === 'Good';
                      return (
                        <tr
                          key={item.id}
                          style={{
                            borderBottom: '1px solid #F1F5F9',
                            backgroundColor: !isGood ? '#FEF2F2' : idx % 2 === 0 ? '#FFFFFF' : '#FCFDFE',
                          }}
                        >
                          <td style={{ padding: '9px 12px', color: '#64748B' }}>{idx + 1}</td>
                          <td style={{ padding: '9px 12px', fontWeight: 700, color: '#0F172A' }}>{item.equipmentCode}</td>
                          <td style={{ padding: '9px 12px', color: '#334155' }}>
                            <div>{item.equipmentName}</div>
                            {item.category && <div style={{ fontSize: 11, color: '#64748B' }}>{item.category}</div>}
                          </td>
                          <td style={{ padding: '9px 12px' }}>
                            <span
                              style={{
                                display: 'inline-block',
                                padding: '2px 8px',
                                borderRadius: 999,
                                fontSize: 11.5,
                                fontWeight: 700,
                                backgroundColor: isGood ? '#ECFDF5' : '#FEE2E2',
                                color: isGood ? '#047857' : '#DC2626',
                              }}
                            >
                              {isGood ? 'Bình thường' : item.itemCondition === 'Damaged' ? 'Hư hỏng' : 'Thiếu / Mất'}
                            </span>
                          </td>
                          <td style={{ padding: '9px 12px', color: '#475569', fontSize: 12.5 }}>{item.description || '—'}</td>
                          <td
                            style={{
                              padding: '9px 12px',
                              textAlign: 'right',
                              fontWeight: 700,
                              color: item.compensationAmount > 0 ? '#DC2626' : '#64748B',
                            }}
                          >
                            {formatVnd(item.compensationAmount)}
                          </td>
                        </tr>
                      );
                    })}
                    <tr style={{ backgroundColor: '#F8FAFC', borderTop: '2px solid #CBD5E1', fontWeight: 700 }}>
                      <td colSpan={5} style={{ padding: '11px 12px', color: '#0F172A' }}>
                        Tổng bồi thường hư hỏng thiết bị ({handoverItems.length} mục)
                      </td>
                      <td
                        style={{
                          padding: '11px 12px',
                          textAlign: 'right',
                          fontSize: 14,
                          color: equipmentCompAmount > 0 ? '#B91C1C' : '#047857',
                        }}
                      >
                        {formatVnd(equipmentCompAmount)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 4. Tổng kết quyết toán & Nút Phát hành hóa đơn / Hoàn tất chuyển giường */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '2px solid #CBD5E1',
              borderRadius: 12,
              padding: '20px 24px',
              boxShadow: '0 4px 12px rgba(15, 23, 42, 0.05)',
            }}
          >
            <h3 style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 700, color: '#0F172A' }}>
              4. Tổng kết quyết toán Chuyển giường
            </h3>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20 }}>
              <div style={{ fontSize: 13.5, lineHeight: 2 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#475569' }}>Chênh lệch phòng (Prorate dương):</span>
                  <strong>{formatVnd(proratePositive)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#475569' }}>Tiền Điện/Nước chốt phòng cũ:</span>
                  <strong style={{ color: '#0369A1' }}>{formatVnd(utilityShareAmount)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#475569' }}>Tổng bồi thường thiết bị:</span>
                  <strong style={{ color: '#B45309' }}>{formatVnd(equipmentCompAmount)}</strong>
                </div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    borderTop: '2px solid #0F172A',
                    marginTop: 6,
                    paddingTop: 8,
                    fontSize: 16,
                    fontWeight: 800,
                    color: '#B91C1C',
                  }}
                >
                  <span>Tổng công nợ cần phát hành hóa đơn:</span>
                  <span>{formatVnd(totalOutstanding)}</span>
                </div>
                {bt.refundDueAmount != null && bt.refundDueAmount > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#047857', fontWeight: 600, marginTop: 4 }}>
                    <span>Chênh lệch giảm phí phòng (hoàn/cấn trừ):</span>
                    <strong>{formatVnd(bt.refundDueAmount)}</strong>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}>
                {invoices.length > 0 && (
                  <div style={{ backgroundColor: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: 8, padding: '10px 12px', fontSize: 12.5 }}>
                    <strong style={{ display: 'block', marginBottom: 4, color: '#0F172A' }}>
                      Hóa đơn đã phát hành ({invoices.length}):
                    </strong>
                    {invoices.map((inv) => (
                      <div key={inv.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', gap: 8 }}>
                        <span>
                          <strong>{inv.invoiceNumber}</strong> ({inv.invoiceType}) — Hạn: {inv.dueDate || '—'}
                        </span>
                        <span>
                          <strong>{formatVnd(inv.totalAmount)}</strong> ({inv.status})
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {isReadOnly ? (
                  <div>
                    {request.rejectReason && (
                      <div
                        style={{
                          marginBottom: 12,
                          padding: '10px 12px',
                          borderRadius: 8,
                          backgroundColor: isCompleted ? '#ECFDF5' : '#FEF2F2',
                          border: `1px solid ${isCompleted ? '#A7F3D0' : '#FECACA'}`,
                          fontSize: 13,
                          color: isCompleted ? '#065F46' : '#991B1B',
                        }}
                      >
                        <strong>Ghi chú / Phản hồi của Ban Quản lý:</strong>
                        <div style={{ marginTop: 4, whiteSpace: 'pre-line' }}>{request.rejectReason}</div>
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        onClick={onBack}
                        style={{
                          padding: '10px 18px',
                          borderRadius: 8,
                          border: '1px solid #CBD5E1',
                          backgroundColor: '#F8FAFC',
                          color: '#334155',
                          fontSize: 13.5,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        ← Quay lại danh sách đơn
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div>
                      <label style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: '#334155', marginBottom: 6 }}>
                        Ghi chú hoàn tất chuyển giường &amp; phát hành hóa đơn (tùy chọn)
                      </label>
                      <textarea
                        rows={3}
                        value={managerNote}
                        onChange={(e) => setManagerNote(e.target.value)}
                        placeholder="Ghi chú hướng dẫn nhận giường mới hoặc thanh toán hóa đơn công nợ..."
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          borderRadius: 8,
                          border: '1px solid #CBD5E1',
                          fontSize: 13,
                          boxSizing: 'border-box',
                          backgroundColor: '#FFFFFF',
                        }}
                      />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={onBack}
                        disabled={submitting}
                        style={{
                          padding: '10px 18px',
                          borderRadius: 8,
                          border: '1px solid #CBD5E1',
                          backgroundColor: '#F8FAFC',
                          color: '#334155',
                          fontSize: 13.5,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Quay lại
                      </button>
                      <button
                        type="button"
                        onClick={handleCompleteBedTransfer}
                        disabled={submitting || !handover}
                        style={{
                          padding: '10px 22px',
                          borderRadius: 8,
                          border: 'none',
                          backgroundColor: submitting || !handover ? '#94A3B8' : '#047857',
                          color: '#FFFFFF',
                          fontSize: 14,
                          fontWeight: 700,
                          cursor: submitting || !handover ? 'not-allowed' : 'pointer',
                        }}
                      >
                        {submitting
                          ? 'Đang phát hành & chuyển giường...'
                          : 'Phát hành Hóa đơn & Xác nhận chuyển giường (Complete)'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      <ImageLightboxModal
        imageUrl={lightbox?.url ?? null}
        title={lightbox?.title}
        subtitle={lightbox?.subtitle}
        onClose={() => setLightbox(null)}
      />
    </div>
  );
};
