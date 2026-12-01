import React, { useEffect, useState, useCallback } from 'react';
import {
  requestApi,
  type CheckoutSettlementDto,
  type CheckoutUtilitySummaryDto,
  type CheckoutEquipmentOptionDto,
} from '../../services/api';
import { ImageLightboxModal } from '../../components/ImageLightboxModal';
import { formatDateTime } from '../../utils/dateUtils';
import { toSafeHref } from '../../utils/urlUtils';

interface EditableDamageRow {
  rowKey: string;
  handoverItemId?: number | null;
  equipmentId: number;
  equipmentCode: string;
  equipmentName: string;
  category: string;
  itemCondition: 'Damaged' | 'Missing';
  description: string;
  compensationAmount: number;
  photoUrls: string[];
  uploadingPhoto?: boolean;
}

interface CheckoutSettlementPageProps {
  requestId: number;
  onBack: () => void;
  onCompleted: (successMessage: string) => void;
}

const formatVnd = (val: number) => `${Math.round(val || 0).toLocaleString('vi-VN')} đ`;
const formatNum = (val?: number | null) =>
  val === undefined || val === null ? '—' : Number(val).toLocaleString('vi-VN', { maximumFractionDigits: 2 });

export const CheckoutSettlementPage: React.FC<CheckoutSettlementPageProps> = ({
  requestId,
  onBack,
  onCompleted,
}) => {
  const [settlement, setSettlement] = useState<CheckoutSettlementDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [recalculatingDate, setRecalculatingDate] = useState(false);
  const [actualDateInput, setActualDateInput] = useState<string>('');
  const [damageRows, setDamageRows] = useState<EditableDamageRow[]>([]);
  const [managerNote, setManagerNote] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [lightbox, setLightbox] = useState<{ url: string; title: string; subtitle?: string } | null>(null);

  const loadSettlement = useCallback(
    async (overrideDate?: string, preserveDamageEdits = false) => {
      if (overrideDate) {
        setRecalculatingDate(true);
      } else {
        setLoading(true);
      }
      setErrorMsg('');

      try {
        const data = await requestApi.getCheckoutSettlement(requestId, overrideDate);
        setSettlement(data);
        setActualDateInput((data.actualCheckOutDate || '').slice(0, 10));

        if (!preserveDamageEdits) {
          setManagerNote(data.managerNote || '');
          setDamageRows(
            (data.damageItems || []).map((item, idx) => ({
              rowKey: `existing-${item.handoverItemId ?? idx}-${item.equipmentId}`,
              handoverItemId: item.handoverItemId,
              equipmentId: item.equipmentId,
              equipmentCode: item.equipmentCode,
              equipmentName: item.equipmentName,
              category: item.category,
              itemCondition: item.itemCondition === 'Missing' ? 'Missing' : 'Damaged',
              description: item.description || '',
              compensationAmount: Math.max(0, Number(item.compensationAmount) || 0),
              photoUrls: item.photoUrls || [],
            }))
          );
        }
      } catch (err: any) {
        setErrorMsg(err?.message || 'Không thể tải dữ liệu quyết toán trả phòng.');
      } finally {
        setLoading(false);
        setRecalculatingDate(false);
      }
    },
    [requestId]
  );

  useEffect(() => {
    void loadSettlement();
  }, [loadSettlement]);

  const isReadOnly =
    !settlement ||
    (settlement.status !== 'Pending' && settlement.status !== 'Approved');

  const handleActualDateChange = (newDate: string) => {
    setActualDateInput(newDate);
    if (newDate && /^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
      void loadSettlement(newDate, true);
    }
  };

  const usedEquipmentIds = new Set(damageRows.map((r) => r.equipmentId));
  const availableEquipmentsForAdd: CheckoutEquipmentOptionDto[] = (settlement?.roomEquipments || []).filter(
    (eq) => !usedEquipmentIds.has(eq.equipmentId)
  );

  const handleAddDamageRow = () => {
    if (!settlement) return;
    const candidate = availableEquipmentsForAdd[0] || settlement.roomEquipments[0];
    if (!candidate) {
      setErrorMsg('Phòng/giường hiện không còn thiết bị nào trong danh mục để thêm dòng hư hỏng.');
      return;
    }

    setDamageRows((prev) => [
      ...prev,
      {
        rowKey: `added-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        handoverItemId: null,
        equipmentId: candidate.equipmentId,
        equipmentCode: candidate.assetCode,
        equipmentName: candidate.equipmentName,
        category: candidate.category,
        itemCondition: 'Damaged',
        description: '',
        compensationAmount: 0,
        photoUrls: [],
      },
    ]);
  };

  const handleRemoveDamageRow = (rowKey: string) => {
    setDamageRows((prev) => prev.filter((r) => r.rowKey !== rowKey));
  };

  const handleChangeDamageEquipment = (rowKey: string, equipmentId: number) => {
    const eq = settlement?.roomEquipments.find((x) => x.equipmentId === equipmentId);
    if (!eq) return;
    setDamageRows((prev) =>
      prev.map((r) =>
        r.rowKey === rowKey
          ? {
              ...r,
              handoverItemId: null,
              equipmentId: eq.equipmentId,
              equipmentCode: eq.assetCode,
              equipmentName: eq.equipmentName,
              category: eq.category,
            }
          : r
      )
    );
  };

  const handleUploadDamagePhoto = async (rowKey: string, file: File | null) => {
    if (!file) return;
    setDamageRows((prev) => prev.map((r) => (r.rowKey === rowKey ? { ...r, uploadingPhoto: true } : r)));
    setErrorMsg('');
    try {
      const uploadedUrl = await requestApi.uploadCheckoutDamagePhoto(file);
      if (uploadedUrl) {
        setDamageRows((prev) =>
          prev.map((r) =>
            r.rowKey === rowKey
              ? { ...r, uploadingPhoto: false, photoUrls: [...r.photoUrls, uploadedUrl] }
              : r
          )
        );
      } else {
        setDamageRows((prev) => prev.map((r) => (r.rowKey === rowKey ? { ...r, uploadingPhoto: false } : r)));
      }
    } catch (err: any) {
      setDamageRows((prev) => prev.map((r) => (r.rowKey === rowKey ? { ...r, uploadingPhoto: false } : r)));
      setErrorMsg(err?.message || 'Không thể tải ảnh minh chứng hư hỏng.');
    }
  };

  const handleRemoveDamagePhoto = (rowKey: string, urlToRemove: string) => {
    setDamageRows((prev) =>
      prev.map((r) =>
        r.rowKey === rowKey ? { ...r, photoUrls: r.photoUrls.filter((u) => u !== urlToRemove) } : r
      )
    );
  };

  const liveCompensationTotal = damageRows.reduce(
    (sum, r) => sum + Math.max(0, Number(r.compensationAmount) || 0),
    0
  );
  const payableUtility = settlement?.payableUtilityAmount ?? 0;
  const liveFinalTotal = payableUtility + liveCompensationTotal;

  const handleCreateCheckoutPayment = async () => {
    if (!settlement || submitting || isReadOnly) return;

    if (!settlement.handoverCompleted) {
      setErrorMsg('Bảo vệ chưa gửi biên bản kiểm tra phòng & chốt chỉ số công tơ lúc trả phòng nên chưa thể phát hành thanh toán.');
      return;
    }

    for (const row of damageRows) {
      if (row.compensationAmount < 0) {
        setErrorMsg('Số tiền bồi thường hư hỏng không được âm.');
        return;
      }
    }

    setSubmitting(true);
    setErrorMsg('');
    try {
      const updated = await requestApi.process(settlement.requestId, {
        decision: 'Completed',
        note: managerNote.trim() || undefined,
        actualCheckOutDate: actualDateInput || undefined,
        replaceDamageItems: true,
        itemCompensations: damageRows.map((r) => ({
          handoverItemId: r.handoverItemId ?? undefined,
          equipmentId: r.equipmentId,
          itemCondition: r.itemCondition,
          description: r.description.trim() || undefined,
          compensationAmount: Math.max(0, Math.round(Number(r.compensationAmount) || 0)),
          photoUrls: r.photoUrls,
        })),
      });

      const issuedCount = updated.checkout?.invoices?.length ?? 0;
      const msg =
        issuedCount > 0
          ? `Đã tạo thanh toán quyết toán Check-out (${issuedCount} hóa đơn) và chuyển đơn ${settlement.requestCode} sang hoàn tất xử lý (Giường -> Trống).`
          : `Đã duyệt quyết toán Check-out đơn ${settlement.requestCode} thành công (không phát sinh công nợ cần thu thêm, Giường -> Trống).`;
      onCompleted(msg);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Lỗi khi tạo thanh toán quyết toán trả phòng.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderUtilityTable = (summary: CheckoutUtilitySummaryDto, title: string, accentColor: string, softBg: string) => {
    const hasExcess = summary.excessConsumption > 0;
    return (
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
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: accentColor }}>
              {title}
            </h3>
            <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
              Định mức chuẩn: <strong>{summary.monthlyBaseQuota} {summary.unit}/SV/tháng</strong> · Đơn giá học kỳ:{' '}
              <strong>{formatVnd(summary.unitPrice)}/{summary.unit}</strong> · Bù trừ gộp cả kỳ (Pooled)
            </div>
          </div>
          <span
            style={{
              padding: '4px 10px',
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              backgroundColor: hasExcess ? '#FEF2F2' : '#ECFDF5',
              color: hasExcess ? '#B91C1C' : '#047857',
              border: `1px solid ${hasExcess ? '#FECACA' : '#A7F3D0'}`,
            }}
          >
            {hasExcess
              ? `Vượt cả kỳ: ${formatNum(summary.excessConsumption)} ${summary.unit}`
              : 'Trong định mức cả kỳ (0 đ)'}
          </span>
        </div>

        <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: 8 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ backgroundColor: '#F8FAFC', color: '#334155', textAlign: 'left' }}>
                <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>Tháng / Khoảng</th>
                <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right' }}>Chỉ số đầu</th>
                <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right' }}>Chỉ số cuối</th>
                <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right' }}>
                  Tiêu thụ ({summary.unit})
                </th>
                <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', textAlign: 'right' }}>
                  Định mức ({summary.unit})
                </th>
                <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>Ghi chú</th>
              </tr>
            </thead>
            <tbody>
              {summary.rows.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: 18, textAlign: 'center', color: '#64748B' }}>
                    Chưa có dữ liệu tháng lưu trú trong học kỳ này.
                  </td>
                </tr>
              ) : (
                summary.rows.map((row, idx) => (
                  <tr
                    key={`${summary.meterType}-${row.targetYear}-${row.targetMonth}-${idx}`}
                    style={{
                      backgroundColor: row.isCheckoutCutoff ? softBg : idx % 2 === 0 ? '#FFFFFF' : '#FCFDFE',
                      borderBottom: '1px solid #F1F5F9',
                    }}
                  >
                    <td style={{ padding: '10px 12px', fontWeight: 600, color: '#0F172A' }}>
                      {row.periodLabel}
                    </td>
                    <td style={{ padding: '10px 12px', textAlign: 'right', color: '#475569' }}>
                      {formatNum(row.startReading)}
                    </td>
                    <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600, color: '#0F172A' }}>
                      {formatNum(row.endReading)}
                    </td>
                    <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: accentColor }}>
                      {formatNum(row.studentConsumption)}
                    </td>
                    <td style={{ padding: '10px 12px', textAlign: 'right', color: '#334155' }}>
                      {formatNum(row.appliedQuota)}
                    </td>
                    <td style={{ padding: '10px 12px', color: '#475569', fontSize: 12.5 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <span>{row.note || '—'}</span>
                        {row.evidenceImageUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setLightbox({
                                url: row.evidenceImageUrl!,
                                title: `Ảnh công tơ ${title} — ${row.periodLabel}`,
                                subtitle: `Chỉ số: ${formatNum(row.startReading)} → ${formatNum(row.endReading)}`,
                              })
                            }
                            style={{
                              padding: '2px 8px',
                              borderRadius: 6,
                              border: '1px solid #BFDBFE',
                              backgroundColor: '#EFF6FF',
                              color: '#1D4ED8',
                              fontSize: 11,
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                          >
                            Xem ảnh công tơ
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}

              {/* Hàng Tổng gộp cả kỳ (Pooled): CHỈ hiển thị Vượt định mức ở hàng Tổng */}
              <tr style={{ backgroundColor: '#F8FAFC', borderTop: '2px solid #CBD5E1', fontWeight: 700 }}>
                <td style={{ padding: '11px 12px', color: '#0F172A' }}>Tổng cả kỳ</td>
                <td style={{ padding: '11px 12px', textAlign: 'right', color: '#94A3B8' }}>—</td>
                <td style={{ padding: '11px 12px', textAlign: 'right', color: '#94A3B8' }}>—</td>
                <td style={{ padding: '11px 12px', textAlign: 'right', fontSize: 14, color: accentColor }}>
                  {formatNum(summary.totalConsumption)}
                </td>
                <td style={{ padding: '11px 12px', textAlign: 'right', fontSize: 14, color: '#0F172A' }}>
                  {formatNum(summary.totalQuota)}
                </td>
                <td style={{ padding: '11px 12px', color: hasExcess ? '#B91C1C' : '#047857', fontSize: 13 }}>
                  {hasExcess
                    ? `Vượt: ${formatNum(summary.excessConsumption)} ${summary.unit} × ${summary.unitPrice.toLocaleString('vi-VN')} đ = ${formatVnd(summary.termSurchargeAmount)}`
                    : `Không vượt định mức (Vượt: 0 ${summary.unit} = 0 đ)`}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    );
  };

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
            <div style={{ fontSize: 11, fontWeight: 700, color: '#EA580C', textTransform: 'uppercase', letterSpacing: 0.5 }}>
              Quyết toán trả phòng KTX (Check-out)
            </div>
            <h1 style={{ margin: '2px 0 0', fontSize: 22, fontWeight: 700, color: '#0F172A' }}>
              {settlement ? `${settlement.requestCode} — ${settlement.studentName} (${settlement.studentCode})` : `Đơn #${requestId}`}
            </h1>
          </div>
        </div>

        {settlement && (
          <span
            style={{
              padding: '6px 14px',
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              backgroundColor:
                settlement.status === 'Completed'
                  ? '#DCFCE7'
                  : settlement.status === 'Rejected'
                    ? '#FEE2E2'
                    : '#FEF3C7',
              color:
                settlement.status === 'Completed'
                  ? '#15803D'
                  : settlement.status === 'Rejected'
                    ? '#B91C1C'
                    : '#92400E',
            }}
          >
            {settlement.status === 'Completed'
              ? 'Đã tạo thanh toán & Hoàn tất'
              : settlement.status === 'Rejected'
                ? 'Đã từ chối'
                : 'Đang chờ tạo thanh toán (Pending)'}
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
          Đang tải bảng quyết toán điện – nước &amp; biên bản trả phòng...
        </div>
      ) : !settlement ? (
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
          Không tìm thấy thông tin quyết toán cho đơn trả phòng này.
        </div>
      ) : (
        <>
          {!settlement.handoverCompleted && !isReadOnly && (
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
              <strong>Lưu ý:</strong> Bảo vệ phụ trách tòa KTX hiện chưa nộp biên bản kiểm tra phòng và chỉ số công tơ lúc trả phòng. Bạn vẫn có thể xem trước dữ liệu các tháng trước, và khi thoát trang đơn vẫn giữ nguyên trạng thái <strong>Pending</strong>. Nút tạo thanh toán chỉ bật sau khi Bảo vệ gửi biên bản.
            </div>
          )}

          {/* Header Card: Sinh viên, Phòng/Giường, Học kỳ, Ngày Check-out thực tế */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: 12,
              padding: '18px 20px',
              marginBottom: 18,
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
              gap: 16,
            }}
          >
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>Sinh viên</div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#0F172A', marginTop: 4 }}>{settlement.studentName}</div>
              <div style={{ fontSize: 12.5, color: '#475569', marginTop: 2 }}>
                MSSV: <strong>{settlement.studentCode}</strong>
                {settlement.studentPhone ? ` · SĐT: ${settlement.studentPhone}` : ''}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>Phòng / Giường</div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#0F172A', marginTop: 4 }}>
                P.{settlement.roomNumber} — Giường {settlement.bedCode}
              </div>
              <div style={{ fontSize: 12.5, color: '#475569', marginTop: 2 }}>
                {settlement.dormName} · {settlement.blockName}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>Học kỳ &amp; Lưu trú</div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#0F172A', marginTop: 4 }}>
                {settlement.termName} ({settlement.academicYear})
              </div>
              <div style={{ fontSize: 12.5, color: '#475569', marginTop: 2 }}>
                Check-in: <strong>{settlement.checkInDate}</strong> · Dự kiến trả: {settlement.expectedCheckOutDate}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                Ngày Check-out thực tế {recalculatingDate ? '(Đang tính lại...)' : ''}
              </div>
              {isReadOnly ? (
                <div style={{ fontSize: 15, fontWeight: 700, color: '#047857', marginTop: 4 }}>
                  {settlement.actualCheckOutDate}
                </div>
              ) : (
                <input
                  type="date"
                  value={actualDateInput}
                  min={settlement.checkInDate}
                  onChange={(e) => handleActualDateChange(e.target.value)}
                  style={{
                    marginTop: 4,
                    width: '100%',
                    padding: '7px 10px',
                    borderRadius: 7,
                    border: '1px solid #CBD5E1',
                    fontSize: 13.5,
                    fontWeight: 600,
                    color: '#0F172A',
                    boxSizing: 'border-box',
                  }}
                />
              )}
              {settlement.handoverCompleted && (
                <div style={{ fontSize: 11.5, color: '#047857', marginTop: 3 }}>
                  Biên bản {settlement.handoverCode} · Bảo vệ: {settlement.inspectorName || '—'}
                  {settlement.inspectionCompletedTime ? ` (${formatDateTime(settlement.inspectionCompletedTime)})` : ''}
                </div>
              )}
            </div>
          </div>

          {/* Bảng Điện & Bảng Nước (cùng cấu trúc, chỉ hiện Vượt ở dòng Tổng) */}
          {renderUtilityTable(settlement.electricity, '1. Bảng đối soát Điện (kWh)', '#C2410C', '#FFF7ED')}
          {renderUtilityTable(settlement.water, '2. Bảng đối soát Nước (m³)', '#1D4ED8', '#EFF6FF')}

          {/* Danh sách Hư hỏng & Bồi thường thiết bị */}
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#0F172A' }}>
                  3. Danh sách Hư hỏng &amp; Bồi thường thiết bị
                </h3>
                <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
                  Tự động nạp từ biên bản kiểm tra của Bảo vệ; Quản lý có thể thêm/xóa hạng mục, nhập số tiền và đính kèm ảnh minh chứng.
                </div>
              </div>
              {!isReadOnly && settlement.handoverCompleted && (
                <button
                  type="button"
                  onClick={handleAddDamageRow}
                  disabled={availableEquipmentsForAdd.length === 0}
                  style={{
                    padding: '7px 14px',
                    borderRadius: 7,
                    border: '1px solid #EA580C',
                    backgroundColor: availableEquipmentsForAdd.length === 0 ? '#F1F5F9' : '#FFF7ED',
                    color: availableEquipmentsForAdd.length === 0 ? '#94A3B8' : '#C2410C',
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: availableEquipmentsForAdd.length === 0 ? 'not-allowed' : 'pointer',
                  }}
                >
                  + Thêm dòng hư hỏng
                </button>
              )}
            </div>

            {damageRows.length === 0 ? (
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
                Không có hạng mục thiết bị hư hỏng / mất mát nào cần bồi thường (0 đ).
              </div>
            ) : (
              <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: 8 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ backgroundColor: '#F8FAFC', color: '#334155', textAlign: 'left' }}>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', width: '24%' }}>Hạng mục thiết bị</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', width: '13%' }}>Hiện trạng</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', width: '25%' }}>Mô tả chi tiết</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', width: '16%', textAlign: 'right' }}>Số tiền (VNĐ)</th>
                      <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', width: '16%' }}>Ảnh minh chứng</th>
                      {!isReadOnly && (
                        <th style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', width: '6%', textAlign: 'center' }}>Xóa</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {damageRows.map((row) => (
                      <tr key={row.rowKey} style={{ borderBottom: '1px solid #F1F5F9' }}>
                        <td style={{ padding: '10px 12px' }}>
                          {isReadOnly || row.handoverItemId ? (
                            <div>
                              <div style={{ fontWeight: 700, color: '#0F172A' }}>{row.equipmentName}</div>
                              <div style={{ fontSize: 11.5, color: '#64748B' }}>
                                Mã: {row.equipmentCode} {row.category ? `· ${row.category}` : ''}
                              </div>
                            </div>
                          ) : (
                            <select
                              value={row.equipmentId}
                              onChange={(e) => handleChangeDamageEquipment(row.rowKey, Number(e.target.value))}
                              style={{
                                width: '100%',
                                padding: '6px 8px',
                                borderRadius: 6,
                                border: '1px solid #CBD5E1',
                                fontSize: 12.5,
                              }}
                            >
                              {settlement.roomEquipments
                                .filter((eq) => eq.equipmentId === row.equipmentId || !usedEquipmentIds.has(eq.equipmentId))
                                .map((eq) => (
                                  <option key={eq.equipmentId} value={eq.equipmentId}>
                                    {eq.equipmentName} ({eq.assetCode})
                                  </option>
                                ))}
                            </select>
                          )}
                        </td>

                        <td style={{ padding: '10px 12px' }}>
                          {isReadOnly ? (
                            <span style={{ fontWeight: 700, color: '#B91C1C' }}>
                              {row.itemCondition === 'Missing' ? 'Mất / Thiếu' : 'Hư hỏng'}
                            </span>
                          ) : (
                            <select
                              value={row.itemCondition}
                              onChange={(e) =>
                                setDamageRows((prev) =>
                                  prev.map((r) =>
                                    r.rowKey === row.rowKey
                                      ? { ...r, itemCondition: e.target.value === 'Missing' ? 'Missing' : 'Damaged' }
                                      : r
                                  )
                                )
                              }
                              style={{
                                width: '100%',
                                padding: '6px 8px',
                                borderRadius: 6,
                                border: '1px solid #CBD5E1',
                                fontSize: 12.5,
                              }}
                            >
                              <option value="Damaged">Hư hỏng</option>
                              <option value="Missing">Mất / Thiếu</option>
                            </select>
                          )}
                        </td>

                        <td style={{ padding: '10px 12px' }}>
                          {isReadOnly ? (
                            <span>{row.description || '—'}</span>
                          ) : (
                            <input
                              type="text"
                              value={row.description}
                              placeholder="Mô tả mức độ hư hỏng..."
                              onChange={(e) =>
                                setDamageRows((prev) =>
                                  prev.map((r) => (r.rowKey === row.rowKey ? { ...r, description: e.target.value } : r))
                                )
                              }
                              style={{
                                width: '100%',
                                padding: '6px 8px',
                                borderRadius: 6,
                                border: '1px solid #CBD5E1',
                                fontSize: 12.5,
                                boxSizing: 'border-box',
                              }}
                            />
                          )}
                        </td>

                        <td style={{ padding: '10px 12px', textAlign: 'right' }}>
                          {isReadOnly ? (
                            <strong style={{ color: '#B91C1C' }}>{formatVnd(row.compensationAmount)}</strong>
                          ) : (
                            <input
                              type="number"
                              min={0}
                              step={1000}
                              value={row.compensationAmount}
                              onChange={(e) => {
                                const val = Math.max(0, Number(e.target.value) || 0);
                                setDamageRows((prev) =>
                                  prev.map((r) => (r.rowKey === row.rowKey ? { ...r, compensationAmount: val } : r))
                                );
                              }}
                              style={{
                                width: '100%',
                                padding: '6px 8px',
                                borderRadius: 6,
                                border: '1px solid #CBD5E1',
                                fontSize: 13,
                                fontWeight: 700,
                                textAlign: 'right',
                                boxSizing: 'border-box',
                              }}
                            />
                          )}
                        </td>

                        <td style={{ padding: '10px 12px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            {row.photoUrls.map((url, pIdx) => {
                              const safeUrl = toSafeHref(url);
                              if (!safeUrl) return null;
                              return (
                                <div key={pIdx} style={{ position: 'relative', display: 'inline-block' }}>
                                  <img
                                    src={safeUrl}
                                    alt="damage-evidence"
                                    onClick={() =>
                                      setLightbox({
                                        url: safeUrl,
                                        title: `Minh chứng hư hỏng — ${row.equipmentName}`,
                                        subtitle: row.description || row.equipmentCode,
                                      })
                                    }
                                    style={{
                                      width: 38,
                                      height: 38,
                                      objectFit: 'cover',
                                      borderRadius: 6,
                                      border: '1px solid #CBD5E1',
                                      cursor: 'pointer',
                                    }}
                                  />
                                  {!isReadOnly && (
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveDamagePhoto(row.rowKey, url)}
                                      title="Xóa ảnh"
                                      style={{
                                        position: 'absolute',
                                        top: -5,
                                        right: -5,
                                        width: 16,
                                        height: 16,
                                        borderRadius: '50%',
                                        border: 'none',
                                        backgroundColor: '#DC2626',
                                        color: '#FFF',
                                        fontSize: 10,
                                        lineHeight: '16px',
                                        padding: 0,
                                        cursor: 'pointer',
                                      }}
                                    >
                                      ×
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                            {!isReadOnly && (
                              <label
                                style={{
                                  display: 'inline-block',
                                  padding: '4px 8px',
                                  borderRadius: 6,
                                  border: '1px dashed #94A3B8',
                                  backgroundColor: '#F8FAFC',
                                  color: '#334155',
                                  fontSize: 11,
                                  fontWeight: 600,
                                  cursor: row.uploadingPhoto ? 'wait' : 'pointer',
                                }}
                              >
                                {row.uploadingPhoto ? 'Đang tải...' : '+ Ảnh'}
                                <input
                                  type="file"
                                  accept="image/jpeg,image/png,image/webp"
                                  disabled={row.uploadingPhoto}
                                  onChange={(e) => {
                                    const f = e.target.files?.[0] || null;
                                    e.target.value = '';
                                    void handleUploadDamagePhoto(row.rowKey, f);
                                  }}
                                  style={{ display: 'none' }}
                                />
                              </label>
                            )}
                          </div>
                        </td>

                        {!isReadOnly && (
                          <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                            <button
                              type="button"
                              onClick={() => handleRemoveDamageRow(row.rowKey)}
                              style={{
                                padding: '4px 8px',
                                borderRadius: 6,
                                border: '1px solid #FECACA',
                                backgroundColor: '#FEF2F2',
                                color: '#DC2626',
                                fontSize: 11.5,
                                fontWeight: 600,
                                cursor: 'pointer',
                              }}
                            >
                              Xóa
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Tổng kết quyết toán & Nút Tạo thanh toán check-out */}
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
              4. Tổng kết quyết toán Check-out
            </h3>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20 }}>
              <div style={{ fontSize: 13.5, lineHeight: 2 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#475569' }}>Tiền vượt định mức Điện cả kỳ:</span>
                  <strong>{formatVnd(settlement.electricity.termSurchargeAmount)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#475569' }}>Tiền vượt định mức Nước cả kỳ:</span>
                  <strong>{formatVnd(settlement.water.termSurchargeAmount)}</strong>
                </div>
                {settlement.alreadyBilledUtilityAmount > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#047857' }}>
                    <span>Trừ hóa đơn điện/nước đã lập trong kỳ:</span>
                    <strong>− {formatVnd(settlement.alreadyBilledUtilityAmount)}</strong>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px dashed #CBD5E1', paddingTop: 4 }}>
                  <span style={{ color: '#0F172A', fontWeight: 600 }}>Còn phải thu Điện + Nước:</span>
                  <strong style={{ color: '#0369A1' }}>{formatVnd(payableUtility)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#0F172A', fontWeight: 600 }}>Tổng bồi thường hư hỏng thiết bị:</span>
                  <strong style={{ color: '#B45309' }}>{formatVnd(liveCompensationTotal)}</strong>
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
                  <span>Số tiền quyết toán cuối cùng:</span>
                  <span>{formatVnd(liveFinalTotal)}</span>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: '#334155', marginBottom: 6 }}>
                    Ghi chú quyết toán gửi sinh viên (tùy chọn)
                  </label>
                  <textarea
                    rows={3}
                    disabled={isReadOnly}
                    value={managerNote}
                    onChange={(e) => setManagerNote(e.target.value)}
                    placeholder="Ghi chú xác nhận bàn giao phòng hoặc hướng dẫn thanh toán công nợ..."
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: 8,
                      border: '1px solid #CBD5E1',
                      fontSize: 13,
                      boxSizing: 'border-box',
                      backgroundColor: isReadOnly ? '#F8FAFC' : '#FFFFFF',
                    }}
                  />
                </div>

                {isReadOnly ? (
                  <div>
                    {settlement.invoices.length > 0 && (
                      <div style={{ backgroundColor: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: 8, padding: '10px 12px', fontSize: 12.5 }}>
                        <strong style={{ display: 'block', marginBottom: 4, color: '#0F172A' }}>
                          Phiếu thanh toán / Hóa đơn đã phát hành ({settlement.invoices.length}):
                        </strong>
                        {settlement.invoices.map((inv) => (
                          <div key={inv.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                            <span>
                              <strong>{inv.invoiceNumber}</strong> ({inv.invoiceType})
                            </span>
                            <span>
                              <strong>{formatVnd(inv.totalAmount)}</strong> ({inv.status})
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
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
                      Thoát (Giữ Pending)
                    </button>
                    <button
                      type="button"
                      onClick={handleCreateCheckoutPayment}
                      disabled={submitting || !settlement.handoverCompleted}
                      style={{
                        padding: '10px 22px',
                        borderRadius: 8,
                        border: 'none',
                        backgroundColor: submitting || !settlement.handoverCompleted ? '#94A3B8' : '#047857',
                        color: '#FFFFFF',
                        fontSize: 14,
                        fontWeight: 700,
                        cursor: submitting || !settlement.handoverCompleted ? 'not-allowed' : 'pointer',
                      }}
                    >
                      {submitting ? 'Đang tạo thanh toán...' : 'Tạo thanh toán check-out'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {lightbox && (
        <ImageLightboxModal
          imageUrl={lightbox.url}
          title={lightbox.title}
          subtitle={lightbox.subtitle}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
};
