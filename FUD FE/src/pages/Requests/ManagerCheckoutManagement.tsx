import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  requestApi,
  type ExpiredStayCheckoutItemDto,
} from '../../services/api';
import { Pagination } from '../../components/Pagination';
import { CheckoutSettlementPage } from './CheckoutSettlementPage';
import { formatDate, formatDateTime } from '../../utils/dateUtils';
import { removeVietnameseTones } from '../../utils/textUtils';
import { useRealtimeRefresh } from '../../utils/useRealtimeRefresh';
import { usePopup } from '../../components/PopupDialog';
import '../../styles/booking.css';
import '../../styles/violation.css';

const PAGE_SIZE = 10;

export const ManagerCheckoutManagement: React.FC = () => {
  const { showConfirm, popup } = usePopup();

  const [items, setItems] = useState<ExpiredStayCheckoutItemDto[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  // Bộ lọc
  const [filterState, setFilterState] = useState<'ALL' | 'ExpiredStay' | 'Processed'>('ALL');
  const [filterTerm, setFilterTerm] = useState<string>('');
  const [filterBlock, setFilterBlock] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Chọn nhiều dòng để tạo Checkout hàng loạt
  const [selectedResidencyIds, setSelectedResidencyIds] = useState<number[]>([]);

  // Mở màn Quyết toán Check-out chuẩn giống luồng Checkout thường
  const [settlementRequestId, setSettlementRequestId] = useState<number | null>(null);

  const loadData = useCallback(async (showSpinner = true) => {
    if (showSpinner) {
      setLoading(true);
      setErrorMsg('');
    }
    try {
      const data = await requestApi.getExpiredStayCheckouts();
      setItems(Array.isArray(data) ? data : []);
      setSelectedResidencyIds((prev) =>
        prev.filter((id) =>
          (data || []).some((x) => x.residencyId === id && x.checkoutState === 'ExpiredStay')
        )
      );
    } catch (err: any) {
      if (showSpinner) {
        setErrorMsg(err?.message || 'Không thể tải danh sách sinh viên hết hạn lưu trú.');
      }
    } finally {
      if (showSpinner) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadData(true);
  }, [loadData]);

  useRealtimeRefresh(['Request', 'Keeping', 'Booking', 'Invoice'], () => loadData(false), {
    fallbackPollingMs: 30000,
  });

  const termOptions = useMemo(() => {
    const map = new Map<number, string>();
    items.forEach((it) => {
      if (it.termId) {
        map.set(it.termId, `${it.termName} (${it.academicYear})`);
      }
    });
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [items]);

  const blockOptions = useMemo(() => {
    const map = new Map<string, string>();
    items.forEach((it) => {
      const key = it.blockCode || it.blockName;
      if (key) {
        map.set(key, `${it.dormName} — ${it.blockName}`);
      }
    });
    return Array.from(map.entries()).map(([code, label]) => ({ code, label }));
  }, [items]);

  const filteredItems = useMemo(() => {
    const normSearch = removeVietnameseTones(searchTerm.trim());
    return items.filter((it) => {
      if (filterState !== 'ALL' && it.checkoutState !== filterState) return false;
      if (filterTerm && String(it.termId) !== filterTerm) return false;
      if (filterBlock && (it.blockCode || it.blockName) !== filterBlock) return false;
      if (normSearch) {
        const hay = removeVietnameseTones(
          `${it.studentCode || ''} ${it.studentName || ''} ${it.roomNumber || ''} ${it.bedCode || ''} ${it.dormName || ''} ${it.blockName || ''} ${it.checkoutRequestCode || ''}`
        );
        if (!hay.includes(normSearch)) return false;
      }
      return true;
    });
  }, [items, filterState, filterTerm, filterBlock, searchTerm]);

  const expiredTotalCount = useMemo(
    () => items.filter((x) => x.checkoutState === 'ExpiredStay').length,
    [items]
  );
  const processedTotalCount = useMemo(
    () => items.filter((x) => x.checkoutState === 'Processed').length,
    [items]
  );

  const unhandledInFilter = useMemo(
    () => filteredItems.filter((x) => x.checkoutState === 'ExpiredStay'),
    [filteredItems]
  );

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedItems = filteredItems.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  );

  const allUnhandledFilteredSelected =
    unhandledInFilter.length > 0 &&
    unhandledInFilter.every((x) => selectedResidencyIds.includes(x.residencyId));

  const toggleSelectAllFiltered = () => {
    if (allUnhandledFilteredSelected) {
      const filteredSet = new Set(unhandledInFilter.map((x) => x.residencyId));
      setSelectedResidencyIds((prev) => prev.filter((id) => !filteredSet.has(id)));
    } else {
      const next = new Set(selectedResidencyIds);
      unhandledInFilter.forEach((x) => next.add(x.residencyId));
      setSelectedResidencyIds(Array.from(next));
    }
  };

  const toggleSelectOne = (residencyId: number) => {
    setSelectedResidencyIds((prev) =>
      prev.includes(residencyId)
        ? prev.filter((id) => id !== residencyId)
        : [...prev, residencyId]
    );
  };

  const executeCreateCheckout = async (targetResidencyIds: number[], isAllMode: boolean) => {
    if (targetResidencyIds.length === 0 || submitting) return;

    const ok = await showConfirm(
      isAllMode
        ? `Xác nhận tạo đơn Checkout hàng loạt cho ${targetResidencyIds.length} sinh viên hết hạn lưu trú (chưa có Keeping / cư trú kỳ mới)? Hệ thống sẽ tự động chuyển danh sách sang cho Bảo vệ kiểm tra phòng và chốt điện nước.`
        : `Xác nhận tạo đơn Checkout cho ${targetResidencyIds.length} sinh viên đã chọn và chuyển cho Bảo vệ kiểm tra phòng?`,
      {
        title: 'Tạo đơn Checkout hàng loạt',
        confirmText: `Tạo ${targetResidencyIds.length} đơn Checkout`,
        variant: 'warning',
      }
    );
    if (!ok) return;

    setSubmitting(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await requestApi.bulkCreateExpiredCheckouts({
        residencyIds: targetResidencyIds,
      });
      setSuccessMsg(
        res.message ||
          `Đã tạo thành công ${res.createdCount} đơn Checkout và chuyển sang cho Bảo vệ kiểm tra phòng!`
      );
      setSelectedResidencyIds([]);
      await loadData(false);
      window.dispatchEvent(new Event('UDM:badges-updated'));
    } catch (err: any) {
      setErrorMsg(err?.message || 'Lỗi khi tạo đơn Checkout hàng loạt.');
    } finally {
      setSubmitting(false);
    }
  };

  if (settlementRequestId !== null) {
    return (
      <CheckoutSettlementPage
        requestId={settlementRequestId}
        onBack={() => {
          setSettlementRequestId(null);
          void loadData(false);
        }}
        onCompleted={(msg) => {
          setSuccessMsg(msg);
          setSettlementRequestId(null);
          void loadData(false);
          window.dispatchEvent(new Event('UDM:badges-updated'));
        }}
      />
    );
  }

  return (
    <div className="manager-page-flat">
      {popup}

      {/* Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 16,
          flexWrap: 'wrap',
          marginBottom: 20,
        }}
      >
        <div>
          <h1 style={{ fontSize: 24, fontWeight: 700, margin: '0 0 6px', color: '#0F172A' }}>
            Quản lý Checkout hết hạn lưu trú
          </h1>
          <p style={{ color: '#64748B', fontSize: 13, margin: 0 }}>
            Rà soát sinh viên đã hết thời gian ở trong kỳ nhưng chưa làm đơn trả phòng và không đăng ký giữ giường (Keeping) hoặc cư trú kỳ mới
          </p>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          {selectedResidencyIds.length > 0 && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void executeCreateCheckout(selectedResidencyIds, false)}
              style={{
                padding: '9px 16px',
                borderRadius: 8,
                border: 'none',
                backgroundColor: '#047857',
                color: '#FFFFFF',
                fontSize: 13,
                fontWeight: 700,
                cursor: submitting ? 'not-allowed' : 'pointer',
                boxShadow: '0 2px 6px rgba(4, 120, 87, 0.25)',
              }}
            >
              {submitting
                ? 'Đang tạo đơn...'
                : `✓ Tạo đơn đã chọn (${selectedResidencyIds.length})`}
            </button>
          )}

          <button
            type="button"
            disabled={submitting || unhandledInFilter.length === 0}
            onClick={() =>
              void executeCreateCheckout(
                unhandledInFilter.map((x) => x.residencyId),
                true
              )
            }
            style={{
              padding: '9px 18px',
              borderRadius: 8,
              border: 'none',
              backgroundColor:
                submitting || unhandledInFilter.length === 0 ? '#CBD5E1' : '#0369A1',
              color: '#FFFFFF',
              fontSize: 13,
              fontWeight: 700,
              cursor:
                submitting || unhandledInFilter.length === 0 ? 'not-allowed' : 'pointer',
              boxShadow:
                submitting || unhandledInFilter.length === 0
                  ? 'none'
                  : '0 2px 6px rgba(3, 105, 161, 0.25)',
            }}
          >
            {submitting
              ? 'Đang xử lý hàng loạt...'
              : `Tạo đơn Checkout hàng loạt (${unhandledInFilter.length})`}
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadData(true)}
            style={{
              padding: '9px 14px',
              borderRadius: 8,
              border: '1px solid #CBD5E1',
              backgroundColor: '#FFFFFF',
              fontSize: 13,
              fontWeight: 600,
              color: '#334155',
              cursor: loading ? 'not-allowed' : 'pointer',
            }}
          >
            {loading ? 'Đang tải...' : 'Làm mới'}
          </button>
        </div>
      </div>

      {errorMsg && <div className="violation-alert violation-alert-error">{errorMsg}</div>}
      {successMsg && <div className="violation-alert violation-alert-success">{successMsg}</div>}

      {/* Thẻ thống kê nhanh */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: 14,
          marginBottom: 18,
        }}
      >
        <button
          type="button"
          aria-pressed={filterState === 'ALL'}
          onClick={() => {
            setFilterState('ALL');
            setCurrentPage(1);
          }}
          style={{
            backgroundColor: '#FFFFFF',
            borderRadius: 12,
            border: filterState === 'ALL' ? '2px solid #0369A1' : '1px solid #E2E8F0',
            padding: '14px 18px',
            cursor: 'pointer',
            textAlign: 'left',
            font: 'inherit',
          }}
        >
          <div style={{ fontSize: 12, color: '#64748B', fontWeight: 600 }}>
            Tổng danh sách rà soát
          </div>
          <div style={{ fontSize: 24, fontWeight: 700, color: '#0F172A', marginTop: 4 }}>
            {items.length} <span style={{ fontSize: 13, fontWeight: 500, color: '#64748B' }}>sinh viên</span>
          </div>
        </button>

        <button
          type="button"
          aria-pressed={filterState === 'ExpiredStay'}
          onClick={() => {
            setFilterState('ExpiredStay');
            setCurrentPage(1);
          }}
          style={{
            backgroundColor: expiredTotalCount > 0 ? '#FEF2F2' : '#FFFFFF',
            borderRadius: 12,
            border:
              filterState === 'ExpiredStay'
                ? '2px solid #DC2626'
                : expiredTotalCount > 0
                  ? '1px solid #FECACA'
                  : '1px solid #E2E8F0',
            padding: '14px 18px',
            cursor: 'pointer',
            textAlign: 'left',
            font: 'inherit',
          }}
        >
          <div style={{ fontSize: 12, color: '#991B1B', fontWeight: 700 }}>
            Hết hạn lưu trú (Chưa tạo đơn)
          </div>
          <div style={{ fontSize: 24, fontWeight: 700, color: '#DC2626', marginTop: 4 }}>
            {expiredTotalCount}{' '}
            <span style={{ fontSize: 13, fontWeight: 500, color: '#991B1B' }}>cần tạo Checkout</span>
          </div>
        </button>

        <button
          type="button"
          aria-pressed={filterState === 'Processed'}
          onClick={() => {
            setFilterState('Processed');
            setCurrentPage(1);
          }}
          style={{
            backgroundColor: '#F0FDF4',
            borderRadius: 12,
            border: filterState === 'Processed' ? '2px solid #16A34A' : '1px solid #BBF7D0',
            padding: '14px 18px',
            cursor: 'pointer',
            textAlign: 'left',
            font: 'inherit',
          }}
        >
          <div style={{ fontSize: 12, color: '#166534', fontWeight: 700 }}>
            Đã xử lý (Đã tạo đơn chuyển Bảo vệ)
          </div>
          <div style={{ fontSize: 24, fontWeight: 700, color: '#15803D', marginTop: 4 }}>
            {processedTotalCount}{' '}
            <span style={{ fontSize: 13, fontWeight: 500, color: '#166534' }}>đơn đã tạo</span>
          </div>
        </button>
      </div>

      {/* Bộ lọc chi tiết */}
      <div
        style={{
          display: 'flex',
          gap: 12,
          flexWrap: 'wrap',
          alignItems: 'center',
          backgroundColor: '#FFFFFF',
          padding: '14px 18px',
          borderRadius: 12,
          border: '1px solid #E2E8F0',
          marginBottom: 16,
        }}
      >
        <div style={{ minWidth: 190 }}>
          <label htmlFor="checkout-filter-state" style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 4 }}>
            Trạng thái xử lý
          </label>
          <select
            id="checkout-filter-state"
            value={filterState}
            onChange={(e) => {
              setFilterState(e.target.value as any);
              setCurrentPage(1);
            }}
            style={{
              width: '100%',
              padding: '8px 12px',
              borderRadius: 8,
              border: '1px solid #CBD5E1',
              fontSize: 13,
              backgroundColor: '#FFFFFF',
            }}
          >
            <option value="ALL">Tất cả trạng thái</option>
            <option value="ExpiredStay">Hết hạn lưu trú (Chưa tạo đơn)</option>
            <option value="Processed">Đã xử lý (Đã tạo đơn Checkout)</option>
          </select>
        </div>

        <div style={{ minWidth: 190 }}>
          <label htmlFor="checkout-filter-term" style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 4 }}>
            Học kỳ hết hạn
          </label>
          <select
            id="checkout-filter-term"
            value={filterTerm}
            onChange={(e) => {
              setFilterTerm(e.target.value);
              setCurrentPage(1);
            }}
            style={{
              width: '100%',
              padding: '8px 12px',
              borderRadius: 8,
              border: '1px solid #CBD5E1',
              fontSize: 13,
              backgroundColor: '#FFFFFF',
            }}
          >
            <option value="">Tất cả học kỳ</option>
            {termOptions.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </div>

        <div style={{ minWidth: 200 }}>
          <label htmlFor="checkout-filter-block" style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 4 }}>
            KTX / Block
          </label>
          <select
            id="checkout-filter-block"
            value={filterBlock}
            onChange={(e) => {
              setFilterBlock(e.target.value);
              setCurrentPage(1);
            }}
            style={{
              width: '100%',
              padding: '8px 12px',
              borderRadius: 8,
              border: '1px solid #CBD5E1',
              fontSize: 13,
              backgroundColor: '#FFFFFF',
            }}
          >
            <option value="">Tất cả Block</option>
            {blockOptions.map((b) => (
              <option key={b.code} value={b.code}>
                {b.label}
              </option>
            ))}
          </select>
        </div>

        <div style={{ flex: 1, minWidth: 240 }}>
          <label htmlFor="checkout-filter-search" style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 4 }}>
            Tìm theo MSSV, Họ tên, Phòng, Giường
          </label>
          <input
            id="checkout-filter-search"
            type="text"
            placeholder="VD: SE170001, Nguyễn Văn A, P.201..."
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setCurrentPage(1);
            }}
            style={{
              width: '100%',
              padding: '8px 12px',
              borderRadius: 8,
              border: '1px solid #CBD5E1',
              fontSize: 13,
            }}
          />
        </div>
      </div>

      {/* Bảng danh sách */}
      <div className="UDM-table-wrapper" style={{ marginBottom: 20 }}>
        <table className="UDM-table">
          <thead>
            <tr>
              <th scope="col" style={{ width: 44, textAlign: 'center' }}>
                <input
                  type="checkbox"
                  aria-label="Chọn tất cả sinh viên hết hạn lưu trú chưa xử lý"
                  checked={allUnhandledFilteredSelected}
                  disabled={unhandledInFilter.length === 0 || submitting}
                  onChange={toggleSelectAllFiltered}
                  title="Chọn tất cả sinh viên hết hạn lưu trú chưa xử lý"
                  style={{ cursor: unhandledInFilter.length === 0 ? 'not-allowed' : 'pointer' }}
                />
              </th>
              <th scope="col">Sinh viên</th>
              <th scope="col">Phòng / Giường KTX</th>
              <th scope="col">Học kỳ &amp; Hạn lưu trú</th>
              <th scope="col">Kiểm tra cư trú / Keeping</th>
              <th scope="col">Trạng thái</th>
              <th scope="col" style={{ textAlign: 'right' }}>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} style={{ textAlign: 'center', padding: 36, color: '#64748B' }}>
                  Đang kiểm tra danh sách sinh viên hết thời gian lưu trú trong kỳ...
                </td>
              </tr>
            ) : paginatedItems.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ textAlign: 'center', padding: 42, color: '#64748B' }}>
                  <div style={{ fontWeight: 700, fontSize: 15, color: '#0F172A', marginBottom: 4 }}>
                    Không có sinh viên hết hạn lưu trú nào phù hợp bộ lọc
                  </div>
                  <div style={{ fontSize: 13 }}>
                    Các sinh viên hết thời gian ở trong kỳ mà chưa có Keeping hoặc cư trú kỳ mới sẽ tự động hiển thị tại đây.
                  </div>
                </td>
              </tr>
            ) : (
              paginatedItems.map((item) => {
                const isExpiredUnhandled = item.checkoutState === 'ExpiredStay';
                const isChecked = selectedResidencyIds.includes(item.residencyId);
                const endRefDate = item.plannedCheckOutDate || item.termEndDate;

                return (
                  <tr
                    key={item.residencyId}
                    style={{
                      backgroundColor: isChecked ? '#F0F9FF' : undefined,
                    }}
                  >
                    <td style={{ textAlign: 'center' }}>
                      {isExpiredUnhandled ? (
                        <input
                          type="checkbox"
                          aria-label={`Chọn sinh viên ${item.studentName} (${item.studentCode})`}
                          checked={isChecked}
                          disabled={submitting}
                          onChange={() => toggleSelectOne(item.residencyId)}
                          style={{ cursor: 'pointer' }}
                        />
                      ) : (
                        <span style={{ color: '#16A34A', fontWeight: 700 }} title="Đã tạo đơn Checkout">
                          ✓
                        </span>
                      )}
                    </td>

                    <td>
                      <div style={{ fontWeight: 700, color: '#0F172A' }}>{item.studentName}</div>
                      <div style={{ fontSize: 11.5, color: '#64748B' }}>
                        MSSV: <strong>{item.studentCode}</strong> ·{' '}
                        {item.studentGender === 'Female' ? 'Nữ' : 'Nam'}
                        {item.studentPhone ? ` · ${item.studentPhone}` : ''}
                      </div>
                    </td>

                    <td>
                      <div style={{ fontWeight: 600, color: '#0F172A' }}>
                        {item.dormName} — {item.blockName}
                      </div>
                      <div style={{ fontSize: 12, color: '#0369A1', fontWeight: 700 }}>
                        Phòng {item.roomNumber} · Giường {item.bedCode}
                      </div>
                    </td>

                    <td>
                      <div style={{ fontWeight: 600, color: '#0F172A' }}>
                        {item.termName} ({item.academicYear})
                      </div>
                      <div style={{ fontSize: 11.5, color: '#64748B' }}>
                        Hết hạn: <strong>{formatDate(endRefDate)}</strong>
                        {item.overdueDays > 0 && (
                          <span style={{ color: '#DC2626', fontWeight: 700, marginLeft: 6 }}>
                            (Quá {item.overdueDays} ngày)
                          </span>
                        )}
                      </div>
                    </td>

                    <td>
                      <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>
                        Chưa có Keeping / Giữ giường
                      </div>
                      <div style={{ fontSize: 11, color: '#64748B' }}>
                        Không có đăng ký cư trú kỳ mới
                      </div>
                    </td>

                    <td>
                      {isExpiredUnhandled ? (
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '4px 10px',
                            borderRadius: 999,
                            fontSize: 11.5,
                            fontWeight: 700,
                            backgroundColor: '#FEE2E2',
                            color: '#DC2626',
                            border: '1px solid #FCA5A5',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          Hết hạn lưu trú
                        </span>
                      ) : (
                        <div>
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '4px 10px',
                              borderRadius: 999,
                              fontSize: 11.5,
                              fontWeight: 700,
                              backgroundColor: '#DCFCE7',
                              color: '#15803D',
                              border: '1px solid #86EFAC',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            Đã xử lý
                          </span>
                          <div style={{ fontSize: 11, color: '#475569', marginTop: 4 }}>
                            {item.checkoutRequestCode && (
                              <strong>{item.checkoutRequestCode} · </strong>
                            )}
                            {item.checkoutRequestStatus === 'Completed'
                              ? 'Đã hoàn tất trả phòng'
                              : item.handoverCompleted
                                ? 'Bảo vệ đã kiểm tra · Chờ quyết toán'
                                : `Chờ Bảo vệ${item.assignedGuardName ? ` (${item.assignedGuardName})` : ''} kiểm tra`}
                          </div>
                          {item.createdCheckoutTime && (
                            <div style={{ fontSize: 10.5, color: '#94A3B8' }}>
                              Tạo lúc: {formatDateTime(item.createdCheckoutTime)}
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    <td style={{ textAlign: 'right' }}>
                      {isExpiredUnhandled ? (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void executeCreateCheckout([item.residencyId], false)}
                          style={{
                            padding: '6px 12px',
                            borderRadius: 6,
                            border: 'none',
                            backgroundColor: '#0369A1',
                            color: '#FFFFFF',
                            fontSize: 12,
                            fontWeight: 700,
                            cursor: submitting ? 'not-allowed' : 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          Tạo đơn Checkout
                        </button>
                      ) : item.checkoutRequestId ? (
                        <button
                          type="button"
                          onClick={() => setSettlementRequestId(item.checkoutRequestId!)}
                          style={{
                            padding: '6px 12px',
                            borderRadius: 6,
                            border: item.handoverCompleted && item.checkoutRequestStatus !== 'Completed'
                              ? 'none'
                              : '1px solid #CBD5E1',
                            backgroundColor:
                              item.handoverCompleted && item.checkoutRequestStatus !== 'Completed'
                                ? '#047857'
                                : '#F8FAFC',
                            color:
                              item.handoverCompleted && item.checkoutRequestStatus !== 'Completed'
                                ? '#FFFFFF'
                                : '#334155',
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {item.handoverCompleted && item.checkoutRequestStatus !== 'Completed'
                            ? 'Xem & Tạo thanh toán'
                            : 'Xem quyết toán'}
                        </button>
                      ) : (
                        <span style={{ fontSize: 12, color: '#94A3B8' }}>Đã chuyển Bảo vệ</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {filteredItems.length > 0 && (
        <Pagination
          currentPage={safePage}
          totalItems={filteredItems.length}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
          itemName="sinh viên hết hạn lưu trú"
        />
      )}
    </div>
  );
};
