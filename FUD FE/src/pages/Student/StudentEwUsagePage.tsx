import React, { useState, useEffect } from 'react';
import { ewApi, navigateToStudentPayment, type StudentTermOptionDto, type StudentEwReportDto, type StudentEwMonthlyRowDto } from '../../services/api';
import { useRealtimeRefresh } from '../../utils/useRealtimeRefresh';
import '../../styles/management.css';

export const StudentEwUsagePage: React.FC = () => {
  const [terms, setTerms] = useState<StudentTermOptionDto[]>([]);
  const [selectedTermId, setSelectedTermId] = useState<number | null>(null);
  const [report, setReport] = useState<StudentEwReportDto | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // 1. Tải danh sách học kỳ của sinh viên
  useEffect(() => {
    const fetchTerms = async () => {
      try {
        setLoading(true);
        setError(null);
        const data = await ewApi.getMyTerms();
        setTerms(data);
        if (data.length > 0) {
          // Ưu tiên chọn học kỳ hiện tại, nếu không có lấy kỳ mới nhất đầu danh sách
          const current = data.find((t) => t.isCurrent) || data[0];
          setSelectedTermId(current.termId);
        } else {
          setLoading(false);
        }
      } catch (err: any) {
        console.error('Lỗi khi tải danh sách học kỳ:', err);
        setError(err?.message || 'Không thể tải danh sách học kỳ lưu trú');
        setLoading(false);
      }
    };
    fetchTerms();
  }, []);

  // 2. Tải báo cáo điện nước khi chọn kỳ
  useEffect(() => {
    if (!selectedTermId) return;

    const fetchReport = async () => {
      try {
        setLoading(true);
        setError(null);
        const data = await ewApi.getMyUsage(selectedTermId);
        setReport(data);
      } catch (err: any) {
        console.error('Lỗi khi tải dữ liệu điện nước:', err);
        setError(err?.message || 'Không thể tải dữ liệu điện nước của học kỳ');
      } finally {
        setLoading(false);
      }
    };

    fetchReport();
  }, [selectedTermId]);

  // Gom nhóm các dòng theo Tháng / Giai đoạn để gộp ô (rowSpan)
  const groupedByMonth = React.useMemo(() => {
    if (!report || !report.rows || report.rows.length === 0) return [];

    const map = new Map<string, StudentEwMonthlyRowDto[]>();
    for (const row of report.rows) {
      const key = `${row.targetYear}-${row.targetMonth}-${row.isCheckoutCutoff ? 'co' : 'm'}`;
      if (!map.has(key)) {
        map.set(key, []);
      }
      map.get(key)!.push(row);
    }
    return Array.from(map.entries()).map(([key, rows]) => ({
      key,
      periodLabel: rows[0]?.periodLabel || rows[0]?.monthYear || '',
      isCheckoutCutoff: Boolean(rows[0]?.isCheckoutCutoff),
      note: rows[0]?.note || '',
      rows,
    }));
  }, [report]);

  const totalElecQuotaDisplay =
    report?.totalElectricQuota ??
    (report?.rows
      ? report.rows.filter((r) => r.rawType === 'Electricity').reduce((s, r) => s + Number(r.quotaMonthly || 0), 0)
      : 0);

  const totalWaterQuotaDisplay =
    report?.totalWaterQuota ??
    (report?.rows
      ? report.rows.filter((r) => r.rawType === 'Water').reduce((s, r) => s + Number(r.quotaMonthly || 0), 0)
      : 0);

  const grossSurcharge =
    report?.grossTermSurchargeAmount ??
    (report ? Number(report.electricOverUsagePayment || 0) + Number(report.waterOverUsagePayment || 0) : 0);

  const paidInTerm = report?.paidUtilityAmountInTerm ?? 0;
  const payableRemaining = report?.payableUtilityAmount ?? Math.max(0, grossSurcharge - paidInTerm);

  return (
    <div style={{ padding: '28px 32px', maxWidth: '1200px', margin: '0 auto' }}>
      {/* ── Tiêu đề trang ─────────────────────────────────── */}
      <div style={{ marginBottom: '24px' }}>
        <h1 style={{ fontSize: '26px', fontWeight: 800, color: '#0F172A', margin: 0, display: 'flex', alignItems: 'center', gap: '10px' }}>
          <span></span> Theo Dõi Điện – Nước & Định Mức
        </h1>
        <p style={{ margin: '6px 0 0', color: '#64748B', fontSize: '14px' }}>
          Tra cứu chỉ số tiêu thụ, đối chiếu định mức cá nhân và phí phụ trội được chia đều cho các thành viên đã nhận phòng.
        </p>
      </div>

      {/* ── Thanh lọc học kỳ & Thông tin chung ───────────────── */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '16px',
          backgroundColor: '#FFFFFF',
          padding: '16px 20px',
          borderRadius: '12px',
          border: '1px solid #E2E8F0',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          marginBottom: '24px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <label htmlFor="term-select" style={{ fontWeight: 600, color: '#334155', fontSize: '14px' }}>
            Học kỳ xem chỉ số:
          </label>
          <select
            id="term-select"
            value={selectedTermId || ''}
            onChange={(e) => setSelectedTermId(Number(e.target.value))}
            style={{
              padding: '8px 14px',
              borderRadius: '8px',
              border: '1px solid #CBD5E1',
              backgroundColor: '#FFFFFF',
              color: '#0F172A',
              fontWeight: 600,
              fontSize: '14px',
              cursor: 'pointer',
              outline: 'none',
              minWidth: '220px',
            }}
          >
            {terms.map((t) => (
              <option key={t.termId} value={t.termId}>
                {t.termName} ({t.academicYear}) {t.isCurrent ? '— Đang diễn ra' : ''}
              </option>
            ))}
          </select>
        </div>

        <button
          onClick={() => {
            if (selectedTermId) {
              setLoading(true);
              ewApi.getMyUsage(selectedTermId).then(setReport).finally(() => setLoading(false));
            }
          }}
          disabled={loading}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '8px 16px',
            borderRadius: '8px',
            border: '1px solid #CBD5E1',
            backgroundColor: '#F8FAFC',
            color: '#475569',
            fontWeight: 600,
            fontSize: '13px',
            cursor: loading ? 'not-allowed' : 'pointer',
          }}
        >
          Làm mới
        </button>
      </div>

      {/* ── Loading & Error states ──────────────────────────── */}
      {loading && (
        <div style={{ textAlign: 'center', padding: '60px 0', color: '#64748B' }}>
          <div style={{ fontSize: '32px', marginBottom: '12px', animation: 'spin 1s linear infinite' }}>⏳</div>
          <div style={{ fontSize: '15px', fontWeight: 600 }}>Đang tải dữ liệu điện nước của bạn...</div>
        </div>
      )}

      {!loading && error && (
        <div
          style={{
            padding: '16px 20px',
            backgroundColor: '#FEF2F2',
            border: '1px solid #FCA5A5',
            borderRadius: '10px',
            color: '#B91C1C',
            marginBottom: '24px',
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <span style={{ fontSize: '20px' }}>⚠️</span>
          <div style={{ fontSize: '14px' }}>{error}</div>
        </div>
      )}

      {!loading && !error && !report && (
        <div
          style={{
            backgroundColor: '#FFFFFF',
            borderRadius: '12px',
            padding: '48px 24px',
            textAlign: 'center',
            border: '1px solid #E2E8F0',
            color: '#64748B',
          }}
        >
          <span style={{ fontSize: '48px', display: 'block', marginBottom: '16px' }}>📋</span>
          <h3 style={{ fontSize: '18px', fontWeight: 700, color: '#1E293B', marginBottom: '8px' }}>
            Chưa có dữ liệu điện nước trong kỳ này
          </h3>
          <p style={{ fontSize: '14px', maxWidth: '520px', margin: '0 auto', lineHeight: 1.6 }}>
            Bạn chưa thực hiện Check-in nhận phòng hoặc Ban quản lý chưa cập nhật biên bản chỉ số công tơ cho phòng của bạn trong học kỳ này.
          </p>
        </div>
      )}

      {/* ── Báo cáo chi tiết ────────────────────────────────── */}
      {!loading && !error && report && (
        <>
          {/* Banner trạng thái trả phòng (Check-out) nếu sinh viên đã trả phòng trong kỳ này */}
          {report.isCheckedOut && (
            <div
              style={{
                backgroundColor: '#FFF7ED',
                border: '1.5px solid #FDBA74',
                borderRadius: '12px',
                padding: '14px 18px',
                marginBottom: '20px',
                color: '#9A3412',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '12px',
              }}
            >
              <div style={{ fontSize: '13.5px', lineHeight: 1.6 }}>
                <div style={{ fontWeight: 800, fontSize: '14.5px', marginBottom: '2px' }}>
                  📌 Bạn đã hoàn tất thủ tục trả phòng (Check-out{report.actualCheckOutDate ? ` ngày ${report.actualCheckOutDate}` : ''})
                </div>
                <div>
                  Bảng dưới đây hiển thị đầy đủ chỉ số điện nước của tất cả các tháng bạn đã lưu trú và đợt chốt công tơ tại thời điểm Check-out (tính định mức theo ngày thực ở và bù trừ gộp cả kỳ).{' '}
                  <strong>Vui lòng hoàn tất thanh toán hóa đơn trả phòng / điện nước trước khi sang học kỳ mới để không bị khóa quyền đăng ký Đặt phòng (Booking) kỳ tiếp theo.</strong>
                </div>
              </div>
              {payableRemaining > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    navigateToStudentPayment(
                      report.checkoutHandoverId
                        ? { sourceType: 'Checkout', sourceId: report.checkoutHandoverId }
                        : { tabFilter: 'Utility' }
                    )
                  }
                  style={{
                    padding: '9px 16px',
                    backgroundColor: '#C2410C',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '8px',
                    fontWeight: 700,
                    fontSize: '13px',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  💳 Thanh toán hóa đơn trả phòng
                </button>
              )}
            </div>
          )}

          {/* Thông tin phòng & Thành viên cùng phòng */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
              gap: '16px',
              marginBottom: '24px',
            }}
          >
            <div
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: '12px',
                padding: '18px 20px',
                border: '1px solid #E2E8F0',
                boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
              }}
            >
              <div style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', color: '#64748B', marginBottom: '6px' }}>
                Phòng / Cụm phòng
              </div>
              <div style={{ fontSize: '20px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span>{report.blockCode || report.roomNumber}</span>
                <span style={{ fontSize: '14px', fontWeight: 500, color: '#64748B' }}>({report.blockName})</span>
                {report.isCheckedOut && (
                  <span
                    style={{
                      padding: '2px 8px',
                      borderRadius: '9999px',
                      backgroundColor: '#FED7AA',
                      color: '#9A3412',
                      fontSize: '11px',
                      fontWeight: 700,
                    }}
                  >
                    Đã Check-out
                  </span>
                )}
              </div>
              <div style={{ fontSize: '13px', color: '#64748B', marginTop: '4px' }}>
                Học kỳ: <strong>{report.termName}</strong> ({report.academicYear})
              </div>
            </div>

            <div
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: '12px',
                padding: '18px 20px',
                border: '1px solid #E2E8F0',
                boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
              }}
            >
              <div style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', color: '#64748B', marginBottom: '6px' }}>
                Thành viên lưu trú trong kỳ
              </div>
              <div style={{ fontSize: '20px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span>{report.numberOfCheckedInResidents} bạn</span>
              </div>
              <div style={{ fontSize: '12px', color: '#64748B', marginTop: '4px', lineHeight: 1.4 }}>
                {report.roommates && report.roommates.length > 0 ? (
                  <span>Danh sách: {report.roommates.join(', ')}</span>
                ) : (
                  <span>Tiêu thụ từng chặng được chia theo số ngày ở thực tế (person-days) của các thành viên trong phòng.</span>
                )}
              </div>
            </div>

            <div
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: '12px',
                padding: '18px 20px',
                border: '1px solid #E2E8F0',
                boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
              }}
            >
              <div style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', color: '#64748B', marginBottom: '6px' }}>
                Định mức miễn phí cá nhân (Gộp kỳ)
              </div>
              <div style={{ fontSize: '14px', fontWeight: 700, color: '#0F172A', marginTop: '4px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <div> Điện: <span style={{ color: '#D97706' }}>50 kWh / tháng</span> (200 kWh / kỳ 4 tháng)</div>
                <div> Nước: <span style={{ color: '#0284C7' }}>3 m³ / tháng</span> (12 m³ / kỳ 4 tháng)</div>
                <div style={{ fontSize: '11.5px', fontWeight: 500, color: '#64748B' }}>
                  Tháng lẻ / Check-out tính định mức theo tỷ lệ ngày ở thực tế
                </div>
              </div>
            </div>
          </div>

          {/* Bảng dữ liệu chi tiết theo từng tháng & đợt chốt Check-out */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              borderRadius: '12px',
              border: '1px solid #E2E8F0',
              boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
              overflow: 'hidden',
              marginBottom: '28px',
            }}
          >
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'center', fontSize: '14px' }}>
                <thead>
                  <tr style={{ backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#1E293B', fontWeight: 700 }}>
                    <th style={{ padding: '14px 14px', borderRight: '1px solid #F1F5F9', minWidth: '90px' }}>Phòng</th>
                    <th style={{ padding: '14px 14px', borderRight: '1px solid #F1F5F9', minWidth: '170px' }}>Tháng / Giai đoạn</th>
                    <th style={{ padding: '14px 14px', borderRight: '1px solid #F1F5F9', minWidth: '110px' }}>Ngày chốt</th>
                    <th style={{ padding: '14px 14px', borderRight: '1px solid #F1F5F9', minWidth: '90px' }}>Loại</th>
                    <th style={{ padding: '14px 14px', borderRight: '1px solid #F1F5F9', minWidth: '165px' }}>Chỉ số công tơ</th>
                    <th style={{ padding: '14px 14px', borderRight: '1px solid #F1F5F9', minWidth: '140px' }}>Tiêu thụ của bạn</th>
                    <th style={{ padding: '14px 14px', minWidth: '165px' }}>Định mức áp dụng</th>
                  </tr>
                </thead>
                <tbody>
                  {groupedByMonth.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ padding: '36px', color: '#94A3B8' }}>
                        Chưa có chỉ số nào được ghi nhận cho phòng trong học kỳ này.
                      </td>
                    </tr>
                  ) : (
                    groupedByMonth.map((group) => {
                      const rowCount = group.rows.length;
                      return group.rows.map((row, index) => {
                        const isFirstInMonth = index === 0;
                        const isElec = row.rawType === 'Electricity';
                        const unit = isElec ? 'kWh' : 'm³';

                        return (
                          <tr
                            key={`${group.key}-${row.rawType}-${index}`}
                            style={{
                              borderBottom: index === rowCount - 1 ? '1px solid #E2E8F0' : '1px solid #F8FAFC',
                              backgroundColor: group.isCheckoutCutoff ? '#FFFBEB' : '#FFFFFF',
                            }}
                          >
                            {/* Gộp ô Phòng theo tháng */}
                            {isFirstInMonth && (
                              <td
                                rowSpan={rowCount}
                                style={{
                                  padding: '14px 14px',
                                  borderRight: '1px solid #F1F5F9',
                                  fontWeight: 700,
                                  color: '#334155',
                                  verticalAlign: 'middle',
                                }}
                              >
                                {row.roomNumber || row.block}
                              </td>
                            )}

                            {/* Gộp ô Tháng / Giai đoạn */}
                            {isFirstInMonth && (
                              <td
                                rowSpan={rowCount}
                                style={{
                                  padding: '14px 14px',
                                  borderRight: '1px solid #F1F5F9',
                                  fontWeight: 600,
                                  color: '#334155',
                                  verticalAlign: 'middle',
                                }}
                              >
                                <div>{group.periodLabel}</div>
                                {group.isCheckoutCutoff && (
                                  <span
                                    style={{
                                      display: 'inline-block',
                                      marginTop: '4px',
                                      padding: '2px 8px',
                                      borderRadius: '9999px',
                                      backgroundColor: '#FEF3C7',
                                      color: '#B45309',
                                      border: '1px solid #FCD34D',
                                      fontSize: '11px',
                                      fontWeight: 700,
                                    }}
                                  >
                                    Chốt Check-out
                                  </span>
                                )}
                                {group.note && (
                                  <div style={{ fontSize: '11.5px', fontWeight: 500, color: '#64748B', marginTop: '4px' }}>
                                    {group.note}
                                  </div>
                                )}
                              </td>
                            )}

                            {/* Ngày chốt */}
                            <td style={{ padding: '12px 14px', borderRight: '1px solid #F1F5F9', color: '#475569' }}>
                              {row.recordDate
                                ? new Date(row.recordDate).toLocaleDateString('vi-VN', {
                                    day: '2-digit',
                                    month: '2-digit',
                                    year: 'numeric',
                                  })
                                : '—'}
                            </td>

                            {/* Loại (Điện / Nước) */}
                            <td style={{ padding: '12px 14px', borderRight: '1px solid #F1F5F9' }}>
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  fontWeight: 600,
                                  color: isElec ? '#D97706' : '#0284C7',
                                }}
                              >
                                {isElec ? 'Điện' : 'Nước'}
                              </span>
                            </td>

                            {/* Chỉ số Đầu -> Cuối & Tổng phòng */}
                            <td style={{ padding: '12px 14px', borderRight: '1px solid #F1F5F9', color: '#334155', fontSize: '13px' }}>
                              {row.startReading != null && row.endReading != null ? (
                                <>
                                  <div>
                                    {Number(row.startReading).toFixed(2)} → <strong>{Number(row.endReading).toFixed(2)}</strong>
                                  </div>
                                  <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                                    Phòng dùng: {Number(row.roomTotalUsage || 0).toFixed(2)} {unit}
                                  </div>
                                </>
                              ) : (
                                <span>Phòng: {Number(row.roomTotalUsage || 0).toFixed(2)} {unit}</span>
                              )}
                            </td>

                            {/* Tiêu thụ của bạn */}
                            <td style={{ padding: '12px 14px', borderRight: '1px solid #F1F5F9', fontWeight: 700, color: '#0F172A' }}>
                              {row.yourUsage.toFixed(2)} {unit}
                            </td>

                            {/* Định mức áp dụng (chỉ minh bạch từng tháng, phần vượt chỉ tính gộp ở dòng tổng kỳ) */}
                            <td
                              style={{
                                padding: '12px 14px',
                                fontWeight: 600,
                                color: '#475569',
                              }}
                            >
                              <div>
                                {Number(row.quotaMonthly || 0).toFixed(2)} {unit}
                              </div>
                              {row.isPartialMonth && row.stayedDays && row.daysInMonth && (
                                <div style={{ fontSize: '11px', color: '#B45309', fontWeight: 500 }}>
                                  ({row.stayedDays}/{row.daysInMonth} ngày)
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      });
                    })
                  )}

                  {/* ── 2 Hàng tổng kết Điện & Nước gộp cả kỳ (Pooled) ── */}
                  {report.rows && report.rows.length > 0 && (
                    <>
                      {/* Tổng điện cả kỳ */}
                      <tr style={{ backgroundColor: '#F8FAFC', borderTop: '2px solid #E2E8F0', fontWeight: 800 }}>
                        <td
                          colSpan={5}
                          style={{
                            padding: '14px 20px',
                            textAlign: 'right',
                            color: '#1E293B',
                            fontSize: '14px',
                            borderRight: '1px solid #F1F5F9',
                          }}
                        >
                          Tổng điện cả kỳ (Định mức gộp: {totalElecQuotaDisplay.toFixed(2)} kWh · Đơn giá: {report.electricUnitPrice.toLocaleString('vi-VN')} đ/kWh)
                        </td>
                        <td style={{ padding: '14px 14px', borderRight: '1px solid #F1F5F9', color: '#0F172A', fontSize: '15px' }}>
                          {report.totalElectricUsage.toFixed(2)} kWh
                        </td>
                        <td
                          style={{
                            padding: '14px 14px',
                            fontSize: '14.5px',
                            color: report.totalElectricOverUsage > 0 ? '#DC2626' : '#16A34A',
                          }}
                        >
                          {report.totalElectricOverUsage > 0
                            ? `Vượt: +${report.totalElectricOverUsage.toFixed(2)} kWh`
                            : '0.00 kWh (Trong định mức)'}
                        </td>
                      </tr>

                      {/* Tổng nước cả kỳ */}
                      <tr style={{ backgroundColor: '#F8FAFC', borderTop: '1px solid #E2E8F0', fontWeight: 800 }}>
                        <td
                          colSpan={5}
                          style={{
                            padding: '14px 20px',
                            textAlign: 'right',
                            color: '#1E293B',
                            fontSize: '14px',
                            borderRight: '1px solid #F1F5F9',
                          }}
                        >
                          Tổng nước cả kỳ (Định mức gộp: {totalWaterQuotaDisplay.toFixed(2)} m³ · Đơn giá: {report.waterUnitPrice.toLocaleString('vi-VN')} đ/m³)
                        </td>
                        <td style={{ padding: '14px 14px', borderRight: '1px solid #F1F5F9', color: '#0F172A', fontSize: '15px' }}>
                          {report.totalWaterUsage.toFixed(2)} m³
                        </td>
                        <td
                          style={{
                            padding: '14px 14px',
                            fontSize: '14.5px',
                            color: report.totalWaterOverUsage > 0 ? '#DC2626' : '#16A34A',
                          }}
                        >
                          {report.totalWaterOverUsage > 0
                            ? `Vượt: +${report.totalWaterOverUsage.toFixed(2)} m³`
                            : '0.00 m³ (Trong định mức)'}
                        </td>
                      </tr>
                    </>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* ── Khối kết quả số tiền phụ trội vượt định mức gộp kỳ ─────── */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              borderRadius: '12px',
              padding: '24px',
              border: '1px solid #E2E8F0',
              boxShadow: '0 2px 6px rgba(0,0,0,0.03)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: '16px' }}>
              <h3 style={{ fontSize: '16px', fontWeight: 700, color: '#1E293B', margin: 0 }}>
                Tổng kết phí phụ trội vượt định mức cả kỳ {report.isCheckedOut ? '(Chốt Check-out)' : '(Gộp định mức học kỳ)'}
              </h3>
              {payableRemaining > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    navigateToStudentPayment(
                      report.isCheckedOut && report.checkoutHandoverId
                        ? { sourceType: 'Checkout', sourceId: report.checkoutHandoverId }
                        : { tabFilter: 'Utility' }
                    )
                  }
                  style={{
                    padding: '8px 16px',
                    backgroundColor: '#EA580C',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {report.isCheckedOut ? 'Thanh toán ngay hóa đơn trả phòng' : 'Thanh toán ngay hóa đơn điện nước kỳ'}
                </button>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '8px' }}>
              {/* Tiền điện phụ trội */}
              <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: '8px', fontSize: '16px' }}>
                <span style={{ fontWeight: 600, color: '#334155' }}>
                  Tiền phụ trội vượt định mức (Điện):
                </span>
                <span
                  style={{
                    fontWeight: 800,
                    fontSize: '18px',
                    color: report.electricOverUsagePayment > 0 ? '#DC2626' : '#16A34A',
                  }}
                >
                  {report.electricOverUsagePayment.toLocaleString('vi-VN')} VNĐ
                </span>
              </div>

              {/* Tiền nước phụ trội */}
              <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: '8px', fontSize: '16px' }}>
                <span style={{ fontWeight: 600, color: '#334155' }}>
                  Tiền phụ trội vượt định mức (Nước):
                </span>
                <span
                  style={{
                    fontWeight: 800,
                    fontSize: '18px',
                    color: report.waterOverUsagePayment > 0 ? '#DC2626' : '#16A34A',
                  }}
                >
                  {report.waterOverUsagePayment.toLocaleString('vi-VN')} VNĐ
                </span>
              </div>

              {/* Tổng cộng Điện + Nước lũy kế kỳ */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  flexWrap: 'wrap',
                  gap: '8px',
                  fontSize: '16px',
                  paddingTop: '10px',
                  borderTop: '1px dashed #E2E8F0',
                }}
              >
                <span style={{ fontWeight: 700, color: '#0F172A' }}>
                  Tổng phí phụ trội vượt định mức cả kỳ:
                </span>
                <span style={{ fontWeight: 800, fontSize: '18px', color: grossSurcharge > 0 ? '#DC2626' : '#16A34A' }}>
                  {grossSurcharge.toLocaleString('vi-VN')} VNĐ
                </span>
              </div>

              {paidInTerm > 0 && (
                <>
                  <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: '8px', fontSize: '15px' }}>
                    <span style={{ fontWeight: 600, color: '#15803D' }}>
                      Đã thanh toán điện nước trong kỳ:
                    </span>
                    <span style={{ fontWeight: 700, fontSize: '16px', color: '#15803D' }}>
                      - {paidInTerm.toLocaleString('vi-VN')} VNĐ
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: '8px', fontSize: '16px' }}>
                    <span style={{ fontWeight: 800, color: '#0F172A' }}>
                      Số tiền hóa đơn còn phải thanh toán:
                    </span>
                    <span style={{ fontWeight: 800, fontSize: '19px', color: payableRemaining > 0 ? '#C2410C' : '#16A34A' }}>
                      {payableRemaining.toLocaleString('vi-VN')} VNĐ
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

