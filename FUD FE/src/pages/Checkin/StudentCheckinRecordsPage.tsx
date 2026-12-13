import React, { useState, useEffect, useCallback } from 'react';
import {
  checkinApi,
  requestApi,
  navigateToStudentPayment,
  type CheckinHandoverDetail,
  type RequestItemDto,
  type CheckoutSettlementDto,
} from '../../services/api';
import { formatDate, formatDateTime } from '../../utils/dateUtils';
import { useRealtimeRefresh } from '../../utils/useRealtimeRefresh';
import { Pagination } from '../../components/Pagination';
import '../../styles/checkin.css';

const RECORDS_PAGE_SIZE = 5;

type RecordTab = 'checkin' | 'checkout';

const CONDITION_LABELS: Record<string, string> = {
  Good: 'Bình thường (Tốt)',
  Damaged: 'Bị hỏng hóc',
  Missing: 'Thiếu / Mất',
};

const CHECKOUT_STATUS_META: Record<string, { label: string; bg: string; color: string }> = {
  Pending: { label: 'Chờ Ban Quản lý duyệt', bg: '#FEF3C7', color: '#92400E' },
  'Pending Inspection': { label: 'Chờ bảo vệ kiểm tra phòng', bg: '#E0E7FF', color: '#3730A3' },
  'Pending Payment': { label: 'Chờ thanh toán quyết toán', bg: '#FFF7ED', color: '#C2410C' },
  Approved: { label: 'Đã duyệt trả phòng', bg: '#DBEAFE', color: '#1D4ED8' },
  Completed: { label: 'Đã hoàn tất trả phòng', bg: '#DCFCE7', color: '#15803D' },
  Rejected: { label: 'Đã từ chối', bg: '#FEE2E2', color: '#B91C1C' },
  Cancelled: { label: 'Đã hủy', bg: '#F1F5F9', color: '#475569' },
  Expired: { label: 'Đã hết hạn', bg: '#F1F5F9', color: '#475569' },
};

const INVOICE_STATUS_LABELS: Record<string, string> = {
  Paid: 'Đã thanh toán',
  Unpaid: 'Chưa thanh toán',
  Overdue: 'Quá hạn',
  Processing: 'Đang chờ quét QR',
  Cancelled: 'Đã hủy',
};

interface StudentCheckinRecordsPageProps {
  onBackToProfile?: () => void;
}

export const StudentCheckinRecordsPage: React.FC<StudentCheckinRecordsPageProps> = ({
  onBackToProfile,
}) => {
  const [activeTab, setActiveTab] = useState<RecordTab>('checkin');

  // State tab Nhận phòng (Check-in)
  const [handovers, setHandovers] = useState<CheckinHandoverDetail[]>([]);
  const [loadingCheckins, setLoadingCheckins] = useState<boolean>(true);
  const [checkinError, setCheckinError] = useState<string | null>(null);
  const [viewingHandover, setViewingHandover] = useState<CheckinHandoverDetail | null>(null);
  const [checkinPage, setCheckinPage] = useState<number>(1);

  // State tab Trả phòng (Check-out)
  const [checkoutRequests, setCheckoutRequests] = useState<RequestItemDto[]>([]);
  const [loadingCheckouts, setLoadingCheckouts] = useState<boolean>(true);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [viewingCheckoutReq, setViewingCheckoutReq] = useState<RequestItemDto | null>(null);
  const [checkoutSettlement, setCheckoutSettlement] = useState<CheckoutSettlementDto | null>(null);
  const [loadingSettlement, setLoadingSettlement] = useState<boolean>(false);
  const [checkoutPage, setCheckoutPage] = useState<number>(1);

  const fetchRecords = useCallback(async (showLoadingIndicator = true) => {
    if (showLoadingIndicator) {
      setLoadingCheckins(true);
      setLoadingCheckouts(true);
      setCheckinError(null);
      setCheckoutError(null);
    }

    const [checkinRes, requestsRes] = await Promise.allSettled([
      checkinApi.getMyCheckins(),
      requestApi.getMyRequests(),
    ]);

    if (checkinRes.status === 'fulfilled') {
      setHandovers(checkinRes.value);
    } else if (showLoadingIndicator) {
      const err = checkinRes.reason;
      setCheckinError(err instanceof Error ? err.message : 'Không thể tải biên bản nhận phòng.');
    }

    if (requestsRes.status === 'fulfilled') {
      const onlyCheckouts = (requestsRes.value || [])
        .filter((r) => r.requestType === 'Checkout')
        .sort((a, b) => new Date(b.createdTime).getTime() - new Date(a.createdTime).getTime());
      setCheckoutRequests(onlyCheckouts);
    } else if (showLoadingIndicator) {
      const err = requestsRes.reason;
      setCheckoutError(err instanceof Error ? err.message : 'Không thể tải đơn & biên bản trả phòng.');
    }

    if (showLoadingIndicator) {
      setLoadingCheckins(false);
      setLoadingCheckouts(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    checkinApi
      .getMyCheckins()
      .then((data) => {
        if (!cancelled) setHandovers(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setCheckinError(err instanceof Error ? err.message : 'Không thể tải biên bản nhận phòng.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingCheckins(false);
      });

    requestApi
      .getMyRequests()
      .then((list) => {
        if (cancelled) return;
        const onlyCheckouts = (list || [])
          .filter((r) => r.requestType === 'Checkout')
          .sort((a, b) => new Date(b.createdTime).getTime() - new Date(a.createdTime).getTime());
        setCheckoutRequests(onlyCheckouts);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setCheckoutError(
            err instanceof Error ? err.message : 'Không thể tải đơn & biên bản trả phòng.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingCheckouts(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useRealtimeRefresh(['Checkin', 'Request', 'Invoice'], () => {
    void fetchRecords(false);
  });

  const handleSelectTab = (tab: RecordTab) => {
    setActiveTab(tab);
    setViewingHandover(null);
    setViewingCheckoutReq(null);
    setCheckoutSettlement(null);
  };

  const handlePrintCheckin = (handover: CheckinHandoverDetail) => {
    setViewingHandover(handover);
    setTimeout(() => {
      window.print();
    }, 150);
  };

  const handleOpenCheckoutDetail = async (req: RequestItemDto, printAfter = false) => {
    setViewingCheckoutReq(req);
    setCheckoutSettlement(null);
    setLoadingSettlement(true);
    try {
      const detail = await requestApi.getCheckoutSettlement(req.id);
      setCheckoutSettlement(detail);
    } catch {
      // Fallback sang thông tin cơ bản trên req.checkout nếu chưa có bảng quyết toán chi tiết
      setCheckoutSettlement(null);
    } finally {
      setLoadingSettlement(false);
      if (printAfter) {
        setTimeout(() => {
          window.print();
        }, 180);
      }
    }
  };

  const renderCheckinPrintablePaper = (handover: CheckinHandoverDetail) => {
    const dt = new Date(handover.createdTime);
    const day = String(dt.getDate()).padStart(2, '0');
    const month = String(dt.getMonth() + 1).padStart(2, '0');
    const year = dt.getFullYear();

    return (
      <div className="UDM-handover-paper">
        <div className="UDM-paper-top">
          <div className="UDM-paper-top-left">
            <div className="UDM-logo-text">UDM Education</div>
            <div className="UDM-org-title">TỔ CHỨC GIÁO DỤC UDM</div>
          </div>
          <div className="UDM-paper-top-right">
            <div className="UDM-nation-title">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
            <div className="UDM-nation-sub">Độc lập - Tự do - Hạnh phúc</div>
          </div>
        </div>

        <div className="UDM-paper-banner">
          BIÊN BẢN BÀN GIAO TÀI SẢN BLOCK: {handover.blockCode || handover.blockName} — PHÒNG {handover.roomNumber} (GIƯỜNG {handover.bedCode})
        </div>

        <div className="UDM-paper-parties">
          <div className="UDM-party-heading">1 - Bên bàn giao:</div>
          <div>Ông/Bà: <strong>{handover.guardName}</strong> ({handover.guardCode})</div>
          <div>Bộ phận: An ninh - Phòng Quản lý ký túc xá.</div>

          <div className="UDM-party-heading" style={{ marginTop: 6 }}>2 – Bên nhận bàn giao:</div>
          <div>Anh/Chị: <strong>{handover.studentName}</strong></div>
          <div>MSSV(CBGV): <strong>{handover.studentCode}</strong></div>
          <div>Chức danh: <strong>{handover.studentTitle}</strong> (Phòng {handover.roomNumber} - Giường {handover.bedCode})</div>

          <div className="UDM-party-heading" style={{ marginTop: 6 }}>3 – Loại thiết bị bàn giao:</div>
        </div>

        <table className="UDM-equip-table">
          <thead>
            <tr>
              <th style={{ width: 44 }}>TT</th>
              <th>Loại thiết bị</th>
              <th style={{ width: 90 }}>Số lượng</th>
              <th style={{ width: 150 }}>Tình trạng</th>
              <th style={{ width: 200 }}>Ghi chú</th>
            </tr>
          </thead>
          <tbody>
            {handover.items.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ textAlign: 'center', fontStyle: 'italic', padding: '12px' }}>
                  Chưa có thiết bị nào được ghi nhận cho phòng {handover.roomNumber}
                </td>
              </tr>
            ) : (
              handover.items.map((item, idx) => {
                const condLabel = CONDITION_LABELS[item.itemCondition] || item.itemCondition;
                const defaultNotes = new Set([
                  'Bình thường',
                  'Hư hỏng',
                  'Thiếu',
                  'Thiếu / Mất',
                  'Bình thường / Tốt',
                  'Tốt / Bình thường',
                ]);
                const cleanNote =
                  item.note && !defaultNotes.has(item.note.trim()) ? item.note : '—';
                const isIssue = item.itemCondition !== 'Good';
                return (
                  <tr key={item.id} style={isIssue ? { backgroundColor: '#FEF2F2' } : undefined}>
                    <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                    <td>
                      <strong>{item.catalogName}</strong>{' '}
                      <span style={{ color: '#475569', fontSize: '12.5px' }}>
                        ({item.assetCode}
                        {item.bedCode ? ` · Giường ${item.bedCode}` : ''})
                      </span>
                    </td>
                    <td style={{ textAlign: 'center' }}>{item.quantity}</td>
                    <td
                      style={{
                        fontWeight: isIssue ? 700 : 500,
                        color: isIssue ? '#B91C1C' : '#0F172A',
                      }}
                    >
                      {condLabel}
                    </td>
                    <td style={{ color: '#334155', fontSize: '12.5px' }}>{cleanNote}</td>
                  </tr>
                );
              })
            )}

            <tr>
              <td style={{ textAlign: 'center' }}>{handover.items.length + 1}</td>
              <td colSpan={4}>
                <div>
                  <strong>Vật dụng khác:</strong> {handover.otherItems || 'Không'}
                </div>
              </td>
            </tr>
          </tbody>
        </table>

        <div className="UDM-paper-footer">
          <div className="UDM-date-line">
            Hòa Lạc, ngày {day} tháng {month} năm {year}
          </div>
          <div className="UDM-signatures-grid">
            <div>
              <div>Người nhận bàn giao</div>
              <div style={{ fontWeight: 400, fontSize: 12, fontStyle: 'italic' }}>(Ký và ghi rõ họ tên)</div>
              <div className="UDM-sig-name">{handover.studentName}</div>
            </div>
            <div>
              <div>Người bàn giao</div>
              <div style={{ fontWeight: 400, fontSize: 12, fontStyle: 'italic' }}>(Ký và ghi rõ họ tên)</div>
              <div className="UDM-sig-name">{handover.guardName}</div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderCheckoutPrintablePaper = (req: RequestItemDto, settlement: CheckoutSettlementDto | null) => {
    const co = req.checkout;
    const refDateStr =
      settlement?.inspectionCompletedTime ||
      settlement?.actualCheckOutDate ||
      co?.actualCheckOutDate ||
      req.processedTime ||
      req.createdTime;
    const dt = new Date(refDateStr);
    const day = String(dt.getDate()).padStart(2, '0');
    const month = String(dt.getMonth() + 1).padStart(2, '0');
    const year = dt.getFullYear();

    const blockCode = settlement?.blockCode || co?.blockCode || co?.blockName || '';
    const roomNumber = settlement?.roomNumber || co?.roomNumber || '—';
    const bedCode = settlement?.bedCode || co?.bedCode || '—';
    const dormName = settlement?.dormName || co?.dormName || '—';
    const studentName = settlement?.studentName || req.studentName;
    const studentCode = settlement?.studentCode || req.studentCode;
    const inspectorName =
      settlement?.inspectorName || co?.handover?.inspectorName || co?.assignedGuardName || 'Ban Quản lý KTX';
    const handoverCode = settlement?.handoverCode || co?.handover?.handoverCode;
    const statusLabel = CHECKOUT_STATUS_META[req.status]?.label || req.status;

    const damageMap = new Map<number, { condition: string; note?: string; compensation: number }>();
    if (settlement?.damageItems) {
      for (const dmg of settlement.damageItems) {
        damageMap.set(dmg.equipmentId, {
          condition: dmg.itemCondition,
          note: dmg.description,
          compensation: dmg.compensationAmount,
        });
      }
    }

    const equipments = settlement?.roomEquipments || [];
    const damageOnlyItems = settlement?.damageItems || [];
    const meterReadings = co?.meterReadings || [];

    return (
      <div className="fpt-handover-paper">
        <div className="fpt-paper-top">
          <div className="fpt-paper-top-left">
            <div className="fpt-logo-text">FPT Education</div>
            <div className="fpt-org-title">TỔ CHỨC GIÁO DỤC FPT</div>
          </div>
          <div className="fpt-paper-top-right">
            <div className="fpt-nation-title">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
            <div className="fpt-nation-sub">Độc lập - Tự do - Hạnh phúc</div>
          </div>
        </div>

        <div className="fpt-paper-banner">
          BIÊN BẢN BÀN GIAO &amp; QUYẾT TOÁN TRẢ PHÒNG · {blockCode} — PHÒNG {roomNumber} (GIƯỜNG{' '}
          {bedCode})
        </div>

        <div className="fpt-paper-parties">
          <div className="fpt-party-heading">1 - Thông tin đơn &amp; Thời gian trả phòng:</div>
          <div>
            Mã đơn trả phòng: <strong>#{req.requestCode}</strong>
            {handoverCode ? (
              <>
                {' '}
                · Mã biên bản kiểm tra: <strong>{handoverCode}</strong>
              </>
            ) : null}{' '}
            · Trạng thái: <strong>{statusLabel}</strong>
          </div>
          <div>
            Vị trí lưu trú: <strong>{dormName}</strong> · Phòng <strong>{roomNumber}</strong> · Giường{' '}
            <strong>{bedCode}</strong>
            {settlement?.termName ? ` · ${settlement.termName} (${settlement.academicYear})` : ''}
          </div>
          <div>
            Ngày dự kiến trả phòng:{' '}
            <strong>{formatDate(settlement?.expectedCheckOutDate || co?.expectedCheckOutDate)}</strong>
            {(settlement?.actualCheckOutDate || co?.actualCheckOutDate) && (
              <>
                {' '}
                · Ngày trả thực tế:{' '}
                <strong>{formatDate(settlement?.actualCheckOutDate || co?.actualCheckOutDate)}</strong>
              </>
            )}
          </div>
          {req.reason && (
            <div>
              Lý do trả phòng: <span>{req.reason}</span>
            </div>
          )}

          <div className="fpt-party-heading" style={{ marginTop: 8 }}>
            2 – Bên bàn giao trả phòng (Sinh viên):
          </div>
          <div>
            Họ và tên: <strong>{studentName}</strong> · MSSV: <strong>{studentCode}</strong>
          </div>

          <div className="fpt-party-heading" style={{ marginTop: 8 }}>
            3 – Bên kiểm tra &amp; tiếp nhận bàn giao:
          </div>
          <div>
            Cán bộ kiểm tra: <strong>{inspectorName}</strong>
            {settlement?.inspectionCompletedTime && (
              <> · Hoàn tất kiểm tra lúc: {formatDateTime(settlement.inspectionCompletedTime)}</>
            )}
          </div>
          {settlement?.inspectionNote && (
            <div>Ghi chú kiểm tra: {settlement.inspectionNote}</div>
          )}

          <div className="fpt-party-heading" style={{ marginTop: 8 }}>
            4 – Hiện trạng tài sản &amp; thiết bị khi trả phòng:
          </div>
        </div>

        <table className="fpt-equip-table">
          <thead>
            <tr>
              <th style={{ width: 44 }}>TT</th>
              <th>Loại thiết bị / Tài sản</th>
              <th style={{ width: 130 }}>Hiện trạng</th>
              <th style={{ width: 130, textAlign: 'right' }}>Bồi thường</th>
              <th style={{ width: 180 }}>Ghi chú</th>
            </tr>
          </thead>
          <tbody>
            {equipments.length > 0 ? (
              equipments.map((eq, idx) => {
                const dmg = damageMap.get(eq.equipmentId);
                const cond = dmg?.condition || eq.currentCondition || 'Good';
                const condLabel = CONDITION_LABELS[cond] || cond;
                const isIssue = cond !== 'Good';
                return (
                  <tr key={eq.equipmentId} style={isIssue ? { backgroundColor: '#FEF2F2' } : undefined}>
                    <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                    <td>
                      <strong>{eq.equipmentName}</strong>{' '}
                      <span style={{ color: '#475569', fontSize: '12px' }}>({eq.assetCode})</span>
                    </td>
                    <td style={{ fontWeight: isIssue ? 700 : 500, color: isIssue ? '#B91C1C' : '#0F172A' }}>
                      {condLabel}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: isIssue ? 700 : 400 }}>
                      {dmg && dmg.compensation > 0 ? `${dmg.compensation.toLocaleString('vi-VN')} đ` : '0 đ'}
                    </td>
                    <td style={{ color: '#334155', fontSize: '12px' }}>{dmg?.note || '—'}</td>
                  </tr>
                );
              })
            ) : damageOnlyItems.length > 0 ? (
              damageOnlyItems.map((dmg, idx) => (
                <tr key={`${dmg.equipmentId}-${idx}`} style={{ backgroundColor: '#FEF2F2' }}>
                  <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                  <td>
                    <strong>{dmg.equipmentName}</strong>{' '}
                    <span style={{ color: '#475569', fontSize: '12px' }}>({dmg.equipmentCode})</span>
                  </td>
                  <td style={{ fontWeight: 700, color: '#B91C1C' }}>
                    {CONDITION_LABELS[dmg.itemCondition] || dmg.itemCondition}
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>
                    {dmg.compensationAmount.toLocaleString('vi-VN')} đ
                  </td>
                  <td style={{ color: '#334155', fontSize: '12px' }}>{dmg.description || '—'}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={5} style={{ textAlign: 'center', fontStyle: 'italic', padding: '12px' }}>
                  {co?.handover
                    ? 'Không ghi nhận hư hỏng hoặc mất mát thiết bị khi kiểm tra trả phòng.'
                    : 'Chưa có biên bản kiểm tra thiết bị trả phòng.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {/* Quyết toán điện nước & chi phí phát sinh */}
        <div className="fpt-paper-parties" style={{ marginTop: 14 }}>
          <div className="fpt-party-heading">5 – Chốt chỉ số điện – nước &amp; Quyết toán chi phí:</div>
          {settlement ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
              <div>
                • Điện phụ trội phải đóng: <strong>{settlement.payableElectricityAmount.toLocaleString('vi-VN')} đ</strong>{' '}
                (Tiêu thụ: {settlement.electricity.totalConsumption} {settlement.electricity.unit} / Định mức:{' '}
                {settlement.electricity.totalQuota} {settlement.electricity.unit})
              </div>
              <div>
                • Nước phụ trội phải đóng: <strong>{settlement.payableWaterAmount.toLocaleString('vi-VN')} đ</strong>{' '}
                (Tiêu thụ: {settlement.water.totalConsumption} {settlement.water.unit} / Định mức:{' '}
                {settlement.water.totalQuota} {settlement.water.unit})
              </div>
              <div>
                • Bồi thường thiết bị: <strong>{settlement.totalCompensationAmount.toLocaleString('vi-VN')} đ</strong>
              </div>
              <div>
                • <strong>Tổng quyết toán trả phòng:</strong>{' '}
                <strong style={{ color: '#B91C1C' }}>
                  {settlement.finalTotalAmount.toLocaleString('vi-VN')} đ
                </strong>
              </div>
            </div>
          ) : meterReadings.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
              {meterReadings.map((mr) => (
                <div key={mr.id}>
                  • {mr.meterType === 'Electricity' ? 'Điện' : 'Nước'}: {mr.previousValue} →{' '}
                  <strong>{mr.currentValue}</strong> (Dùng {mr.consumption}, chia {mr.residentCount} SV:{' '}
                  <strong>{mr.studentShareCost.toLocaleString('vi-VN')} đ</strong>)
                </div>
              ))}
              <div>
                • Bồi thường thiết bị:{' '}
                <strong>
                  {(co?.equipmentCompensationAmount ?? co?.handover?.totalCompensation ?? 0).toLocaleString(
                    'vi-VN'
                  )}{' '}
                  đ
                </strong>
              </div>
            </div>
          ) : (
            <div style={{ fontStyle: 'italic', color: '#475569', marginTop: 4 }}>
              Chưa có số liệu chốt điện nước trả phòng.
            </div>
          )}

          {(settlement?.invoices || co?.invoices) && (settlement?.invoices || co?.invoices)!.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>Hóa đơn quyết toán liên quan:</div>
              {(settlement?.invoices || co?.invoices)!.map((inv) => (
                <div key={inv.id} style={{ fontSize: 12.5 }}>
                  • <strong>{inv.invoiceNumber}</strong> — {inv.totalAmount.toLocaleString('vi-VN')} đ (
                  {INVOICE_STATUS_LABELS[inv.status] || inv.status})
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="fpt-paper-footer">
          <div className="fpt-date-line">
            Hòa Lạc, ngày {day} tháng {month} năm {year}
          </div>
          <div className="fpt-signatures-grid">
            <div>
              <div>Người bàn giao trả phòng</div>
              <div style={{ fontWeight: 400, fontSize: 12, fontStyle: 'italic' }}>
                (Ký và ghi rõ họ tên)
              </div>
              <div className="fpt-sig-name">{studentName}</div>
            </div>
            <div>
              <div>Đại diện kiểm tra &amp; tiếp nhận</div>
              <div style={{ fontWeight: 400, fontSize: 12, fontStyle: 'italic' }}>
                (Ký và ghi rõ họ tên)
              </div>
              <div className="fpt-sig-name">{inspectorName}</div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const totalCheckinPages = Math.max(1, Math.ceil(handovers.length / RECORDS_PAGE_SIZE));
  const validCheckinPage = Math.min(checkinPage, totalCheckinPages);
  const paginatedHandovers = handovers.slice(
    (validCheckinPage - 1) * RECORDS_PAGE_SIZE,
    validCheckinPage * RECORDS_PAGE_SIZE
  );

  const totalCheckoutPages = Math.max(1, Math.ceil(checkoutRequests.length / RECORDS_PAGE_SIZE));
  const validCheckoutPage = Math.min(checkoutPage, totalCheckoutPages);
  const paginatedCheckouts = checkoutRequests.slice(
    (validCheckoutPage - 1) * RECORDS_PAGE_SIZE,
    validCheckoutPage * RECORDS_PAGE_SIZE
  );

  const isViewingDetail =
    (activeTab === 'checkin' && Boolean(viewingHandover)) ||
    (activeTab === 'checkout' && Boolean(viewingCheckoutReq));

  return (
    <div style={{ padding: '24px 32px', maxWidth: '1000px', margin: '0 auto' }}>
      {/* Header */}
      <div className="no-print" style={{ marginBottom: 20 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <h1 style={{ fontSize: '24px', fontWeight: 700, margin: '0 0 6px', color: '#0F172A' }}>
              Biên bản
            </h1>
            <p style={{ color: '#475569', fontSize: '14px', margin: 0 }}>
              Theo dõi biên bản bàn giao nhận phòng và đơn / biên bản kiểm tra trả phòng của bạn tại Ký túc xá.
            </p>
          </div>

          {onBackToProfile && (
            <button
              type="button"
              onClick={onBackToProfile}
              style={{
                padding: '8px 16px',
                borderRadius: '8px',
                border: '1px solid #CBD5E1',
                backgroundColor: '#FFFFFF',
                color: '#334155',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              ← Về tổng quan &amp; hồ sơ
            </button>
          )}
        </div>
      </div>

      {/* 2 Tabs: Nhận phòng | Trả phòng */}
      {!isViewingDetail && (
        <div
          className="no-print"
          role="tablist"
          aria-label="Phân loại biên bản"
          style={{
            display: 'flex',
            gap: '8px',
            marginBottom: '20px',
            backgroundColor: '#FFFFFF',
            padding: '8px',
            borderRadius: '12px',
            border: '1px solid #E2E8F0',
            width: 'fit-content',
            maxWidth: '100%',
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            role="tab"
            id="tab-records-checkin"
            aria-selected={activeTab === 'checkin'}
            aria-controls="panel-records-checkin"
            onClick={() => handleSelectTab('checkin')}
            style={{
              padding: '6px 14px',
              backgroundColor: '#DC2626',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: '6px',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Thử lại
          </button>
        </div>
      )}

      {!viewingHandover && !viewingCheckoutReq && (
        <div
          className="no-print"
          role="tablist"
          aria-label="Loại biên bản"
          style={{
            display: 'inline-flex',
            gap: 8,
            marginBottom: 20,
            padding: 4,
            backgroundColor: '#F1F5F9',
            borderRadius: '10px',
          }}
        >
          <button
            type="button"
            role="tab"
            id="tab-records-checkin"
            aria-selected={activeTab === 'checkin'}
            aria-controls="panel-records-checkin"
            onClick={() => handleSelectTab('checkin')}
            style={{
              padding: '9px 18px',
              borderRadius: '8px',
              border: activeTab === 'checkin' ? '1px solid #C2410C' : '1px solid transparent',
              backgroundColor: activeTab === 'checkin' ? '#C2410C' : 'transparent',
              color: activeTab === 'checkin' ? '#FFFFFF' : '#334155',
              fontSize: '13.5px',
              fontWeight: 600,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <span>Nhận phòng</span>
            <span
              style={{
                padding: '1px 8px',
                borderRadius: '9999px',
                fontSize: '11px',
                fontWeight: 700,
                backgroundColor: activeTab === 'checkin' ? 'rgba(255,255,255,0.22)' : '#F1F5F9',
                color: activeTab === 'checkin' ? '#FFFFFF' : '#475569',
              }}
            >
              {handovers.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            id="tab-records-checkout"
            aria-selected={activeTab === 'checkout'}
            aria-controls="panel-records-checkout"
            onClick={() => handleSelectTab('checkout')}
            style={{
              padding: '9px 18px',
              borderRadius: '8px',
              border: activeTab === 'checkout' ? '1px solid #C2410C' : '1px solid transparent',
              backgroundColor: activeTab === 'checkout' ? '#C2410C' : 'transparent',
              color: activeTab === 'checkout' ? '#FFFFFF' : '#334155',
              fontSize: '13.5px',
              fontWeight: 600,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <span>Trả phòng</span>
            <span
              style={{
                padding: '1px 8px',
                borderRadius: '9999px',
                fontSize: '11px',
                fontWeight: 700,
                backgroundColor: activeTab === 'checkout' ? 'rgba(255,255,255,0.22)' : '#F1F5F9',
                color: activeTab === 'checkout' ? '#FFFFFF' : '#475569',
              }}
            >
              {checkoutRequests.length}
            </span>
          </button>
        </div>
      )}

      {/* ========================================================
          TAB 1: NHẬN PHÒNG (CHECK-IN)
         ======================================================== */}
      {activeTab === 'checkin' && (
        <div role="tabpanel" id="panel-records-checkin" aria-labelledby="tab-records-checkin">
          {loadingCheckins && (
            <div
              className="no-print"
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: '12px',
                border: '1px solid #E2E8F0',
                padding: '48px 24px',
                textAlign: 'center',
                color: '#475569',
              }}
            >
              <p style={{ margin: 0, fontSize: '15px', fontWeight: 500 }}>
                Đang tải danh sách biên bản nhận phòng của bạn...
              </p>
            </div>
          )}

          {!loadingCheckins && checkinError && (
            <div
              className="no-print"
              style={{
                backgroundColor: '#FEF2F2',
                border: '1px solid #FCA5A5',
                borderRadius: '12px',
                padding: '20px 24px',
                color: '#991B1B',
                marginBottom: 20,
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: 6 }}>Không thể tải biên bản nhận phòng</div>
              <div style={{ fontSize: '13px', marginBottom: 12 }}>{checkinError}</div>
              <button
                type="button"
                onClick={() => void fetchRecords(true)}
                style={{
                  padding: '6px 14px',
                  backgroundColor: '#B91C1C',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Thử lại
              </button>
            </div>
          )}

          {!loadingCheckins && !checkinError && handovers.length === 0 && (
            <div
              className="no-print"
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: '12px',
                border: '1px solid #E2E8F0',
                padding: '48px 24px',
                textAlign: 'center',
              }}
            >
              <div
                style={{
                  width: '56px',
                  height: '56px',
                  borderRadius: '50%',
                  backgroundColor: '#F1F5F9',
                  color: '#475569',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 14px',
                }}
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                  <polyline points="9 15 11 17 15 13" />
                </svg>
              </div>
              <h3 style={{ fontSize: '18px', fontWeight: 700, color: '#0F172A', margin: '0 0 8px' }}>
                Chưa có biên bản nhận phòng nào
              </h3>
              <p style={{ color: '#475569', fontSize: '14px', maxWidth: '520px', margin: '0 auto 20px', lineHeight: 1.6 }}>
                Sau khi cán bộ bảo vệ hoàn tất thủ tục bàn giao tài sản phòng ở tại KTX và lập biên bản nhận phòng,
                toàn bộ nội dung biên bản sẽ được hiển thị tại đây để bạn đối soát và lưu trữ.
              </p>
              <button
                type="button"
                onClick={() => void fetchRecords(true)}
                style={{
                  padding: '8px 18px',
                  backgroundColor: '#C2410C',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Làm mới dữ liệu
              </button>
            </div>
          )}

          {viewingHandover && (
            <div>
              <div
                className="no-print"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 16,
                  backgroundColor: '#FFFFFF',
                  padding: '12px 18px',
                  borderRadius: '10px',
                  border: '1px solid #E2E8F0',
                  flexWrap: 'wrap',
                  gap: 10,
                }}
              >
                <button
                  type="button"
                  onClick={() => setViewingHandover(null)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '6px 14px',
                    borderRadius: '6px',
                    border: '1px solid #CBD5E1',
                    backgroundColor: '#F8FAFC',
                    color: '#334155',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  ← Trở về danh sách biên bản
                </button>

                <button
                  type="button"
                  onClick={() => window.print()}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '8px 18px',
                    borderRadius: '6px',
                    border: 'none',
                    backgroundColor: '#0369A1',
                    color: '#FFFFFF',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  In / Tải PDF
                </button>
              </div>

              <div
                className="no-print"
                style={{
                  marginBottom: 16,
                  padding: '12px 16px',
                  backgroundColor: '#F0FDF4',
                  border: '1px solid #86EFAC',
                  borderRadius: '8px',
                  color: '#166534',
                  fontSize: '13.5px',
                  lineHeight: 1.5,
                }}
              >
                Biên bản này là căn cứ bàn giao tài sản phòng ở đã được hoàn tất bởi bảo vệ{' '}
                <strong>{viewingHandover.guardName}</strong>. Bạn có thể in ra hoặc lưu lại để đối chiếu khi hoàn tất thủ tục trả phòng sau này.
              </div>

              {renderCheckinPrintablePaper(viewingHandover)}
            </div>
          )}

          {!loadingCheckins && !checkinError && handovers.length > 0 && !viewingHandover && (
            <>
              <div className="no-print" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {paginatedHandovers.map((h) => {
                const dt = new Date(h.createdTime);
                const dateStr = dt.toLocaleDateString('vi-VN', {
                  hour: '2-digit',
                  minute: '2-digit',
                  day: '2-digit',
                  month: '2-digit',
                  year: 'numeric',
                });

                return (
                  <div
                    key={h.id}
                    style={{
                      backgroundColor: '#FFFFFF',
                      borderRadius: '12px',
                      border: '1px solid #E2E8F0',
                      padding: '20px 24px',
                      boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginBottom: 14,
                        flexWrap: 'wrap',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        {h.workflowStage === 'PendingManagerTroubleshooting' || h.status === 'Draft' ? (
                          <span
                            style={{
                              padding: '4px 10px',
                              borderRadius: '9999px',
                              backgroundColor: '#FEF3C7',
                              color: '#92400E',
                              fontSize: '12px',
                              fontWeight: 700,
                            }}
                          >
                            Chờ Quản lý xử lý thiết bị
                          </span>
                        ) : h.workflowStage === 'PendingGuardConfirm' || h.status === 'Pending Acceptance' ? (
                          <span
                            style={{
                              padding: '4px 10px',
                              borderRadius: '9999px',
                              backgroundColor: '#E0E7FF',
                              color: '#3730A3',
                              fontSize: '12px',
                              fontWeight: 700,
                            }}
                          >
                            Chờ bảo vệ xác nhận nhận phòng
                          </span>
                        ) : h.workflowStage === 'PendingManagerCheckRecord' ? (
                          <span
                            style={{
                              padding: '4px 10px',
                              borderRadius: '9999px',
                              backgroundColor: '#DCFCE7',
                              color: '#15803D',
                              fontSize: '12px',
                              fontWeight: 700,
                            }}
                          >
                            Đã lưu · Chờ Quản lý kiểm tra hồ sơ
                          </span>
                        ) : (
                          <span
                            style={{
                              padding: '4px 10px',
                              borderRadius: '9999px',
                              backgroundColor: '#DCFCE7',
                              color: '#15803D',
                              fontSize: '12px',
                              fontWeight: 700,
                            }}
                          >
                            Đã hoàn tất nhận phòng
                          </span>
                        )}
                        <span style={{ fontSize: '13px', color: '#475569', fontWeight: 500 }}>
                          Mã biên bản: <strong>#{h.id}</strong>
                        </span>
                      </div>

                      <span style={{ fontSize: '12.5px', color: '#475569' }}>
                        Thời gian lập: {dateStr}
                      </span>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
                        gap: 16,
                        backgroundColor: '#F8FAFC',
                        padding: '16px',
                        borderRadius: '8px',
                        marginBottom: 16,
                        fontSize: '13.5px',
                      }}
                    >
                      <div>
                        <div style={{ color: '#475569', fontSize: '12px', marginBottom: 2 }}>Phòng &amp; Giường</div>
                        <div style={{ fontWeight: 700, color: '#0F172A' }}>
                          Phòng {h.roomNumber} - Giường {h.bedCode}
                        </div>
                        <div style={{ fontSize: '12px', color: '#475569' }}>
                          Block {h.blockCode || h.blockName}
                        </div>
                      </div>

                      <div>
                        <div style={{ color: '#475569', fontSize: '12px', marginBottom: 2 }}>Kỳ học</div>
                        <div style={{ fontWeight: 600, color: '#0F172A' }}>
                          {h.termName || 'Chưa ghi nhận'}
                        </div>
                      </div>

                      <div>
                        <div style={{ color: '#475569', fontSize: '12px', marginBottom: 2 }}>
                          Cán bộ bảo vệ bàn giao
                        </div>
                        <div style={{ fontWeight: 600, color: '#0F172A' }}>{h.guardName}</div>
                        <div style={{ fontSize: '12px', color: '#475569' }}>Mã CB: {h.guardCode}</div>
                      </div>

                      <div>
                        <div style={{ color: '#475569', fontSize: '12px', marginBottom: 2 }}>
                          Hiện trạng tài sản
                        </div>
                        {h.hasDamageOrMissingFlag ? (
                          <span style={{ color: '#92400E', fontWeight: 600 }}>Có ghi nhận hỏng/thiếu</span>
                        ) : (
                          <span style={{ color: '#15803D', fontWeight: 600 }}>Tất cả hoạt động tốt</span>
                        )}
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'flex-end',
                        gap: 10,
                        flexWrap: 'wrap',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => handlePrintCheckin(h)}
                        style={{
                          padding: '8px 16px',
                          backgroundColor: '#FFFFFF',
                          color: '#0369A1',
                          border: '1px solid #BAE6FD',
                          borderRadius: '8px',
                          fontSize: '13px',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        In biên bản
                      </button>

                      <button
                        type="button"
                        onClick={() => setViewingHandover(h)}
                        style={{
                          padding: '8px 18px',
                          backgroundColor: '#C2410C',
                          color: '#FFFFFF',
                          border: 'none',
                          borderRadius: '8px',
                          fontSize: '13px',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Xem chi tiết biên bản →
                      </button>
                    </div>
                  </div>
                );
              })}
              </div>
              <div className="no-print">
                <Pagination
                  currentPage={validCheckinPage}
                  totalItems={handovers.length}
                  pageSize={RECORDS_PAGE_SIZE}
                  onPageChange={setCheckinPage}
                  itemName="biên bản nhận phòng"
                />
              </div>
            </>
          )}
        </div>
      )}

      {/* ========================================================
          TAB 2: TRẢ PHÒNG (CHECK-OUT)
         ======================================================== */}
      {activeTab === 'checkout' && (
        <div role="tabpanel" id="panel-records-checkout" aria-labelledby="tab-records-checkout">
          {loadingCheckouts && (
            <div
              className="no-print"
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: '12px',
                border: '1px solid #E2E8F0',
                padding: '48px 24px',
                textAlign: 'center',
                color: '#475569',
              }}
            >
              <p style={{ margin: 0, fontSize: '15px', fontWeight: 500 }}>
                Đang tải danh sách đơn &amp; biên bản trả phòng của bạn...
              </p>
            </div>
          )}

          {!loadingCheckouts && checkoutError && (
            <div
              className="no-print"
              style={{
                backgroundColor: '#FEF2F2',
                border: '1px solid #FCA5A5',
                borderRadius: '12px',
                padding: '20px 24px',
                color: '#991B1B',
                marginBottom: 20,
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: 6 }}>Không thể tải dữ liệu trả phòng</div>
              <div style={{ fontSize: '13px', marginBottom: 12 }}>{checkoutError}</div>
              <button
                type="button"
                onClick={() => void fetchRecords(true)}
                style={{
                  padding: '6px 14px',
                  backgroundColor: '#B91C1C',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Thử lại
              </button>
            </div>
          )}

          {!loadingCheckouts && !checkoutError && checkoutRequests.length === 0 && (
            <div
              className="no-print"
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: '12px',
                border: '1px solid #E2E8F0',
                padding: '48px 24px',
                textAlign: 'center',
              }}
            >
              <div
                style={{
                  width: '56px',
                  height: '56px',
                  borderRadius: '50%',
                  backgroundColor: '#F1F5F9',
                  color: '#475569',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 14px',
                }}
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
              </div>
              <h3 style={{ fontSize: '18px', fontWeight: 700, color: '#0F172A', margin: '0 0 8px' }}>
                Chưa có đơn hoặc biên bản trả phòng nào
              </h3>
              <p style={{ color: '#475569', fontSize: '14px', maxWidth: '520px', margin: '0 auto 20px', lineHeight: 1.6 }}>
                Khi bạn gửi đơn trả phòng hoặc hoàn tất kiểm tra bàn giao trả phòng cuối kỳ với bảo vệ, toàn bộ thông tin đơn và biên bản sẽ hiển thị tại đây.
              </p>
              <button
                type="button"
                onClick={() => void fetchRecords(true)}
                style={{
                  padding: '8px 18px',
                  backgroundColor: '#C2410C',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Làm mới dữ liệu
              </button>
            </div>
          )}

          {viewingCheckoutReq && (
            <div>
              <div
                className="no-print"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 16,
                  backgroundColor: '#FFFFFF',
                  padding: '12px 18px',
                  borderRadius: '10px',
                  border: '1px solid #E2E8F0',
                  flexWrap: 'wrap',
                  gap: 10,
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setViewingCheckoutReq(null);
                    setCheckoutSettlement(null);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '6px 14px',
                    borderRadius: '6px',
                    border: '1px solid #CBD5E1',
                    backgroundColor: '#F8FAFC',
                    color: '#334155',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  ← Trở về danh sách trả phòng
                </button>
              </div>

              {loadingSettlement ? (
                <div
                  className="no-print"
                  style={{
                    backgroundColor: '#FFFFFF',
                    borderRadius: '12px',
                    border: '1px solid #E2E8F0',
                    padding: '40px 24px',
                    textAlign: 'center',
                    color: '#475569',
                  }}
                >
                  Đang tải chi tiết biên bản &amp; quyết toán trả phòng...
                </div>
              ) : viewingCheckoutReq ? (
                renderCheckoutPrintablePaper(viewingCheckoutReq, checkoutSettlement)
              ) : null}
            </div>
          )}

          {!loadingCheckouts && !checkoutError && checkoutRequests.length > 0 && !viewingCheckoutReq && (
            <>
              <div className="no-print" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {paginatedCheckouts.map((req) => {
                const co = req.checkout;
                const statusMeta = CHECKOUT_STATUS_META[req.status] || {
                  label: req.status,
                  bg: '#F1F5F9',
                  color: '#475569',
                };
                const payableInvoices = (co?.invoices || []).filter(
                  (inv) =>
                    inv.status === 'Unpaid' ||
                    inv.status === 'Overdue' ||
                    inv.status === 'Processing'
                );

                return (
                  <div
                    key={req.id}
                    style={{
                      backgroundColor: '#FFFFFF',
                      borderRadius: '12px',
                      border: '1px solid #E2E8F0',
                      padding: '20px 24px',
                      boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginBottom: 14,
                        flexWrap: 'wrap',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <span
                          style={{
                            padding: '4px 10px',
                            borderRadius: '9999px',
                            backgroundColor: statusMeta.bg,
                            color: statusMeta.color,
                            fontSize: '12px',
                            fontWeight: 700,
                          }}
                        >
                          {statusMeta.label}
                        </span>
                        <span style={{ fontSize: '13px', color: '#475569', fontWeight: 500 }}>
                          Mã đơn: <strong>#{req.requestCode}</strong>
                        </span>
                        {co?.handover?.handoverCode && (
                          <span style={{ fontSize: '13px', color: '#475569', fontWeight: 500 }}>
                            · Biên bản: <strong>{co.handover.handoverCode}</strong>
                          </span>
                        )}
                      </div>

                      <span style={{ fontSize: '12.5px', color: '#475569' }}>
                        Ngày tạo: {formatDateTime(req.createdTime)}
                      </span>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
                        gap: 16,
                        backgroundColor: '#F8FAFC',
                        padding: '16px',
                        borderRadius: '8px',
                        marginBottom: 16,
                        fontSize: '13.5px',
                      }}
                    >
                      <div>
                        <div style={{ color: '#475569', fontSize: '12px', marginBottom: 2 }}>
                          Phòng &amp; Giường trả
                        </div>
                        <div style={{ fontWeight: 700, color: '#0F172A' }}>
                          {co
                            ? `Phòng ${co.roomNumber} - Giường ${co.bedCode}`
                            : req.roomInfo || 'Chưa ghi nhận'}
                        </div>
                        {co && (
                          <div style={{ fontSize: '12px', color: '#475569' }}>
                            {co.dormName} · {co.blockName || co.blockCode}
                          </div>
                        )}
                      </div>

                      <div>
                        <div style={{ color: '#475569', fontSize: '12px', marginBottom: 2 }}>
                          Thời gian trả phòng
                        </div>
                        <div style={{ fontWeight: 600, color: '#0F172A' }}>
                          Dự kiến: {co?.expectedCheckOutDate ? formatDate(co.expectedCheckOutDate) : '—'}
                        </div>
                        {co?.actualCheckOutDate && (
                          <div style={{ fontSize: '12px', color: '#475569' }}>
                            Thực tế: {formatDate(co.actualCheckOutDate)}
                          </div>
                        )}
                      </div>

                      <div>
                        <div style={{ color: '#475569', fontSize: '12px', marginBottom: 2 }}>
                          Bảo vệ kiểm tra
                        </div>
                        <div style={{ fontWeight: 600, color: '#0F172A' }}>
                          {co?.handover?.inspectorName || co?.assignedGuardName || 'Chưa phân công'}
                        </div>
                        {co?.assignedGuardCode && (
                          <div style={{ fontSize: '12px', color: '#475569' }}>
                            Mã CB: {co.assignedGuardCode}
                          </div>
                        )}
                      </div>

                      <div>
                        <div style={{ color: '#475569', fontSize: '12px', marginBottom: 2 }}>
                          Quyết toán &amp; Bàn giao
                        </div>
                        {req.status === 'Rejected' && req.rejectReason ? (
                          <span style={{ color: '#B91C1C', fontWeight: 600 }}>
                            Từ chối: {req.rejectReason}
                          </span>
                        ) : co?.handover ? (
                          <div>
                            <div style={{ fontWeight: 700, color: (co.totalOutstandingAmount ?? 0) > 0 ? '#B91C1C' : '#15803D' }}>
                              {(co.totalOutstandingAmount ?? 0) > 0
                                ? `Phát sinh: ${(co.totalOutstandingAmount ?? 0).toLocaleString('vi-VN')} đ`
                                : 'Không phát sinh công nợ'}
                            </div>
                            <div style={{ fontSize: '12px', color: '#475569' }}>
                              Bồi thường TB:{' '}
                              {(co.equipmentCompensationAmount ?? co.handover.totalCompensation ?? 0).toLocaleString(
                                'vi-VN'
                              )}{' '}
                              đ
                            </div>
                          </div>
                        ) : (
                          <span style={{ color: '#475569', fontWeight: 500 }}>
                            Chưa lập biên bản kiểm tra
                          </span>
                        )}
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'flex-end',
                        gap: 10,
                        flexWrap: 'wrap',
                      }}
                    >
                      {payableInvoices.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            navigateToStudentPayment(
                              co?.handover?.id
                                ? { sourceType: 'Checkout', sourceId: co.handover.id }
                                : { invoiceId: payableInvoices[0].id }
                            )
                          }
                          style={{
                            padding: '8px 16px',
                            backgroundColor: '#B91C1C',
                            color: '#FFFFFF',
                            border: 'none',
                            borderRadius: '8px',
                            fontSize: '13px',
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          Thanh toán quyết toán ({payableInvoices.length})
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleOpenCheckoutDetail(req, true)}
                        style={{
                          padding: '8px 16px',
                          backgroundColor: '#FFFFFF',
                          color: '#0369A1',
                          border: '1px solid #BAE6FD',
                          borderRadius: '8px',
                          fontSize: '13px',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        In biên bản
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleOpenCheckoutDetail(req, false)}
                        style={{
                          padding: '8px 18px',
                          backgroundColor: '#C2410C',
                          color: '#FFFFFF',
                          border: 'none',
                          borderRadius: '8px',
                          fontSize: '13px',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Xem chi tiết biên bản →
                      </button>
                    </div>
                  </div>
                );
              })}
              </div>
              <div className="no-print">
                <Pagination
                  currentPage={validCheckoutPage}
                  totalItems={checkoutRequests.length}
                  pageSize={RECORDS_PAGE_SIZE}
                  onPageChange={setCheckoutPage}
                  itemName="đơn trả phòng"
                />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
