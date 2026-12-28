import React, { useState, useEffect, useCallback } from 'react';
import {
  keepingApi,
  paymentApi,
  navigateToStudentPayment,
  type KeepingEligibility,
  type KeepingRequestResult,
  type PaymentTransactionDto,
} from '../../services/api';
import { formatDate, formatDateTime } from '../../utils/dateUtils';
import { usePopup } from '../../components/PopupDialog';
import { DormRulesAndHelpModal } from '../../components/DormRulesAndHelpModal';
import { useRealtimeRefresh } from '../../utils/useRealtimeRefresh';
import '../../styles/violation.css';

const REASON_HINTS: Record<string, string> = {
  NOT_RESIDENT: 'Bạn hiện không có lưu trú đang hoạt động ở học kỳ hiện tại nên không thể giữ phòng.',
  PERIOD_NOT_OPEN: 'Hiện chưa có kỳ giữ phòng nào đang mở cho học kỳ kế tiếp.',
  PRICE_NOT_PUBLISHED: 'Học kỳ kế tiếp chưa công bố bảng giá. Vui lòng quay lại sau.',
  HAS_UNPAID_INVOICE: 'Bạn còn hóa đơn chưa thanh toán. Hãy thanh toán trước khi giữ phòng.',
  HAS_OVERDUE_INVOICE: 'Bạn còn hóa đơn quá hạn. Hãy thanh toán trước khi giữ phòng.',
  ALREADY_KEPT: 'Bạn đã giữ phòng cho học kỳ kế tiếp.',
};

const formatMoney = (amount: number, currency = 'VND') =>
  `${amount.toLocaleString('vi-VN')} ${currency === 'VND' ? 'đ' : currency}`;

const STAY_STATUS_VI: Record<string, string> = {
  Active: 'Đang lưu trú',
  Reserved: 'Đã giữ chỗ',
  CheckedOut: 'Đã trả phòng',
  Cancelled: 'Đã hủy',
  Pending: 'Chờ duyệt',
  'Pending Payment': 'Chờ thanh toán',
  Approved: 'Đã duyệt',
};

const card: React.CSSProperties = {
  backgroundColor: '#FFFFFF',
  borderRadius: '12px',
  border: '1px solid #E2E8F0',
  padding: '20px 24px',
  marginBottom: 16,
  boxSizing: 'border-box',
};

const cardTitle: React.CSSProperties = {
  fontSize: '12px',
  fontWeight: 700,
  color: '#0369A1',
  textTransform: 'uppercase',
  marginBottom: 10,
};

const infoGrid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))',
  gap: '8px 24px',
  fontSize: '13.5px',
  lineHeight: 1.75,
};

export const StudentKeepingPage: React.FC = () => {
  const { showAlert, showConfirm, popup } = usePopup();
  const [eligibility, setEligibility] = useState<KeepingEligibility | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<KeepingRequestResult | null>(null);

  const load = useCallback(async (showLoadingIndicator = true) => {
    if (showLoadingIndicator) {
      setLoading(true);
      setErrorMsg('');
    }
    try {
      setEligibility(await keepingApi.getEligibility());
    } catch (err: any) {
      if (showLoadingIndicator) {
        setErrorMsg(err.message || 'Không thể kiểm tra điều kiện giữ phòng');
      }
    } finally {
      if (showLoadingIndicator) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  useRealtimeRefresh(['Keeping', 'Invoice'], () => {
    if (!submitting) {
      void load(false);
    }
  });

  const handleSubmit = async () => {
    if (!agreed) {
      void showAlert('Bạn cần đồng ý với nội quy ký túc xá trước khi giữ phòng.', { title: 'Chưa đồng ý nội quy' });
      return;
    }
    const ok = await showConfirm('Xác nhận giữ phòng cho học kỳ kế tiếp?', { title: 'Xác nhận giữ phòng', confirmText: 'Giữ phòng' });
    if (!ok) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const created = await keepingApi.create(true);
      if (created.requiresPayment) {
        let initialTransaction: PaymentTransactionDto | undefined;
        if (created.invoiceId && created.invoiceId > 0) {
          try {
            initialTransaction = await paymentApi.createTransaction([created.invoiceId]);
          } catch {
            // Fallback: ChoosePaidItemPage will create/resume QR while showing the QR loading view
          }
        }
        navigateToStudentPayment({
          invoiceId: created.invoiceId,
          sourceType: 'Keeping',
          sourceId: created.requestId,
          tabFilter: 'RoomFee',
          autoOpenQr: true,
          initialTransaction,
        });
        return;
      }
      setResult(created);
      await load();
    } catch (err: any) {
      setErrorMsg(err.message || 'Lỗi khi giữ phòng');
      await load();
    } finally {
      setSubmitting(false);
    }
  };

  const stay = eligibility?.currentStay;
  const next = eligibility?.nextTerm;
  const fee = eligibility?.fee;
  const period = eligibility?.period;

  return (
    <div style={{ padding: '24px 32px', maxWidth: '1040px', margin: '0 auto' }}>
      {popup}
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: '24px', fontWeight: 700, margin: '0 0 6px', color: '#0F172A' }}>
          Giữ phòng học kỳ kế tiếp
        </h1>
        <p style={{ color: '#475569', fontSize: '13px', margin: 0 }}>
          Giữ lại giường đang ở cho học kỳ tiếp theo trong thời gian kỳ giữ phòng mở
        </p>
      </div>

      {errorMsg && <div className="violation-alert violation-alert-error">{errorMsg}</div>}

      {result && (
        <div className="violation-alert violation-alert-success">
          <div style={{ fontWeight: 700, marginBottom: 4 }}>
            {result.requiresPayment ? 'Đã tạo yêu cầu giữ phòng - Vui lòng thanh toán!' : 'Giữ phòng thành công!'}
          </div>
          <div>Mã yêu cầu: #{result.requestId} · Trạng thái: {STAY_STATUS_VI[result.status] || result.status}</div>
          {result.bed && (
            <div>
              Giường: {result.bed.bedCode} – Phòng {result.bed.roomNumber}, {result.bed.blockName}, {result.bed.dormName}
            </div>
          )}
          {result.nextTerm && <div>Học kỳ: {result.nextTerm.name} ({result.nextTerm.academicYear})</div>}
          {result.feeAmount != null && <div>Phí giữ phòng: {formatMoney(result.feeAmount, result.currency)}</div>}
          <div>Thời điểm: {formatDateTime(result.createdAt)}</div>
          {result.requiresPayment && (
            <div style={{ marginTop: 6, opacity: 0.9 }}>
              Vui lòng thanh toán phí giữ phòng để yêu cầu được chuyển sang Ban Quản lý xét duyệt.
            </div>
          )}
          {result.awaitingManagerApproval && (
            <div style={{ marginTop: 6, opacity: 0.9 }}>
              Yêu cầu đã được thanh toán và đang chờ Ban Quản lý xét duyệt.
            </div>
          )}
          <div style={{ marginTop: 10 }}>
            <button
              type="button"
              disabled={!result.requiresPayment}
              onClick={
                result.requiresPayment
                  ? () =>
                      navigateToStudentPayment({
                        invoiceId: result.invoiceId,
                        sourceType: 'Keeping',
                        sourceId: result.requestId,
                        tabFilter: 'RoomFee',
                        autoOpenQr: true,
                      })
                  : undefined
              }
              style={{
                padding: '7px 14px',
                backgroundColor: result.requiresPayment ? '#EA580C' : '#CBD5E1',
                color: result.requiresPayment ? '#FFFFFF' : '#64748B',
                border: 'none',
                borderRadius: '6px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: result.requiresPayment ? 'pointer' : 'not-allowed',
                opacity: result.requiresPayment ? 1 : 0.75,
              }}
            >
              {result.requiresPayment ? '💳 Thanh toán ngay' : '✓ Đã thanh toán'}
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div style={{ padding: 30, color: '#475569' }}>Đang kiểm tra điều kiện giữ phòng...</div>
      ) : eligibility ? (
        <>
          {/* Trạng thái đủ điều kiện */}
          <div
            style={{
              ...card,
              backgroundColor: eligibility.eligible ? '#F0FDF4' : '#FEF2F2',
              border: `1px solid ${eligibility.eligible ? '#86EFAC' : '#FCA5A5'}`,
              color: eligibility.eligible ? '#166534' : '#991B1B',
            }}
          >
            <div style={{ fontWeight: 700, fontSize: '15px', marginBottom: 4 }}>
              {eligibility.eligible ? 'Bạn đủ điều kiện giữ phòng' : 'Bạn chưa thể giữ phòng'}
            </div>
            {!eligibility.eligible && (
              <div style={{ fontSize: '13.5px', lineHeight: 1.6 }}>
                {(eligibility.reasonCode && REASON_HINTS[eligibility.reasonCode]) ||
                  eligibility.message ||
                  'Không đủ điều kiện giữ phòng.'}
                {(eligibility.reasonCode === 'HAS_UNPAID_INVOICE' ||
                  eligibility.reasonCode === 'HAS_OVERDUE_INVOICE') && (
                  <div style={{ marginTop: 10 }}>
                    <button
                      type="button"
                      onClick={() => navigateToStudentPayment()}
                      style={{
                        padding: '7px 14px',
                        backgroundColor: '#0369A1',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '6px',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      Thanh toán ngay các hóa đơn còn nợ
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {(stay || next || fee || period) && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))',
                gap: 16,
                marginBottom: 16,
              }}
            >
              {stay && (
                <div style={{ ...card, marginBottom: 0 }}>
                  <div style={cardTitle}>Chỗ ở hiện tại</div>
                  <div style={infoGrid}>
                    <div><strong>Ký túc xá:</strong> {stay.dormName}</div>
                    <div><strong>Block:</strong> {stay.blockName}</div>
                    <div><strong>Phòng:</strong> {stay.roomNumber}</div>
                    <div><strong>Giường:</strong> {stay.bedCode}</div>
                    <div><strong>Học kỳ hiện tại:</strong> {stay.currentTerm}</div>
                    <div><strong>Trạng thái:</strong> {STAY_STATUS_VI[stay.status] || stay.status}</div>
                  </div>
                </div>
              )}

              {(next || fee || period) && (
                <div style={{ ...card, marginBottom: 0 }}>
                  <div style={cardTitle}>Thông tin kỳ giữ phòng</div>
                  <div style={infoGrid}>
                    {next && (
                      <>
                        <div><strong>Học kỳ kế tiếp:</strong> {next.name} ({next.academicYear})</div>
                        <div><strong>Thời gian học kỳ:</strong> {formatDate(next.startDate)} – {formatDate(next.endDate)}</div>
                      </>
                    )}
                    {period && (
                      <div style={{ gridColumn: '1 / -1' }}>
                        <strong>Kỳ giữ phòng mở:</strong> {formatDate(period.start)} – {formatDate(period.end)}
                      </div>
                    )}
                    {fee && (
                      <div style={{ gridColumn: '1 / -1' }}>
                        <strong>Phí giữ phòng:</strong>{' '}
                        <span style={{ color: '#0369A1', fontWeight: 700 }}>{formatMoney(fee.amount, fee.currency)}</span>
                        {fee.months > 0 && ` (${fee.months} tháng)`}
                        {fee.description && <div style={{ color: '#475569', fontSize: '12px', marginTop: 2 }}>{fee.description}</div>}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {eligibility.eligible && (
            <div style={card}>
              <div style={cardTitle}>Xác nhận giữ phòng</div>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: '13px', cursor: 'pointer', marginBottom: 14 }}>
                <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} style={{ marginTop: 3 }} />
                <span>
                  Tôi đã đọc và đồng ý tuân thủ nội quy ký túc xá trong học kỳ kế tiếp.{' '}
                  <button
                    type="button"
                    onClick={() => setShowRulesModal(true)}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      color: '#0369A1',
                      fontWeight: 700,
                      fontSize: 'inherit',
                      textDecoration: 'underline',
                      cursor: 'pointer',
                    }}
                  >
                    Xem nội quy &amp; quy trình giữ phòng
                  </button>
                </span>
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={submitting || !agreed}
                  style={{
                    padding: '10px 20px',
                    backgroundColor: submitting || !agreed ? '#CBD5E1' : '#0369A1',
                    color: submitting || !agreed ? '#334155' : '#FFFFFF',
                    border: 'none',
                    borderRadius: '6px',
                    fontWeight: 600,
                    fontSize: '13px',
                    cursor: submitting || !agreed ? 'not-allowed' : 'pointer',
                  }}
                >
                  {submitting ? 'Đang xử lý...' : 'Giữ phòng'}
                </button>
                <button
                  type="button"
                  onClick={() => void load(true)}
                  disabled={submitting}
                  style={{
                    padding: '10px 20px',
                    backgroundColor: '#F1F5F9',
                    color: '#334155',
                    border: '1px solid #CBD5E1',
                    borderRadius: '6px',
                    fontWeight: 600,
                    fontSize: '13px',
                    cursor: 'pointer',
                  }}
                >
                  Kiểm tra lại
                </button>
              </div>
            </div>
          )}
        </>
      ) : null}
      <DormRulesAndHelpModal
        isOpen={showRulesModal}
        initialTab="rules"
        onClose={() => setShowRulesModal(false)}
      />
    </div>
  );
};

