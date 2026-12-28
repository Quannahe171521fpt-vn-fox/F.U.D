import React, { useState, useEffect } from 'react';
import type { TermLookupItem, PricingItem } from '../../types/management';
import { pricingApi } from '../../services/api';
import { AlertTriangleIcon, BoltIcon, CheckIcon, CloseIcon, TagIcon } from '../../components/Icons';
import { useModalA11y } from '../../utils/useModalA11y';

// Nhóm items theo roomTypeId
interface RoomTypeGroup {
  roomTypeId: number;
  roomTypeName: string;
  bedCapacity: number;
  unit: string;
  previousSemesterPrice: number | null; // giá nhỏ nhất của nhóm kỳ trước
  currentPrice: number;                  // giá nhỏ nhất của nhóm hiện tại
  items: PricingItem[];                  // tất cả items thuộc nhóm (nhiều Dom)
}

interface PricingManagementProps {
  targetTermId?: number | null;
}

export const PricingManagement: React.FC<PricingManagementProps> = ({ targetTermId }) => {
  // State: Terms and selection
  const [terms, setTerms] = useState<TermLookupItem[]>([]);
  const [selectedTermId, setSelectedTermId] = useState<number | null>(null);

  // State: Current Pricing Data & Form values
  // termStatus: trạng thái thực của học kỳ (Upcoming/Ongoing/Ended)
  const [termStatus, setTermStatus] = useState<string>('Upcoming');
  const [priceItems, setPriceItems] = useState<PricingItem[]>([]);
  const [editedPrices, setEditedPrices] = useState<Record<number, number | string>>({});
  const [errors, setErrors] = useState<Record<number, string>>({});

  // Utility prices (điện/nước)
  const [elecPrice, setElecPrice] = useState<number | string>('');
  const [waterPrice, setWaterPrice] = useState<number | string>('');
  const [initialElecPrice, setInitialElecPrice] = useState<number | string>('');
  const [initialWaterPrice, setInitialWaterPrice] = useState<number | string>('');
  const [utilityError, setUtilityError] = useState<string | null>(null);
  const [savingUtility, setSavingUtility] = useState(false);

  // State: Tabs 'rooms' | 'utilities'
  const [activePricingTab, setActivePricingTab] = useState<'rooms' | 'utilities'>('rooms');

  // Loading & notification states
  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [successToast, setSuccessToast] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  // Dialog Modals
  const [showWarningModal, setShowWarningModal] = useState<boolean>(false);
  const [showDiscardModal, setShowDiscardModal] = useState<boolean>(false);
  const [pendingTermChange, setPendingTermChange] = useState<number | null>(null);
  const warningModalRef = useModalA11y(showWarningModal, () => setShowWarningModal(false), !saving);
  const discardModalRef = useModalA11y(showDiscardModal, () => {
    setShowDiscardModal(false);
    setPendingTermChange(null);
  });

  // ĐỒNG BỘ ĐIỀU HƯỚNG:
  // Khi Manager bấm "Cấu hình giá ->" từ màn hình Quản lý học kỳ (TermManagement),
  // component sẽ tự động chọn đúng học kỳ được chuyển sang.
  useEffect(() => {
    if (targetTermId && terms.some((t) => t.id === targetTermId)) {
      setSelectedTermId(targetTermId);
    }
  }, [targetTermId, terms]);

  // 1. Initial Load: Terms
  useEffect(() => {
    loadTerms();
  }, []);

  const loadTerms = async () => {
    try {
      setLoading(true);
      setPageError(null);
      const data = await pricingApi.getTerms();
      setTerms(data);
      if (data && data.length > 0) {
        setSelectedTermId(data[0].id);
      }
    } catch (err: any) {
      console.warn('Lỗi khi tải danh sách học kỳ:', err);
      setPageError(err.message || 'Lỗi khi tải danh sách học kỳ');
    } finally {
      setLoading(false);
    }
  };

  // 2. Load Pricing when selectedTermId changes
  useEffect(() => {
    if (selectedTermId) {
      loadPricingData(selectedTermId);
    }
  }, [selectedTermId]);

  const loadPricingData = async (termId: number) => {
    try {
      setLoading(true);
      setSuccessToast(null);
      setPageError(null);
      setErrors({});
      const data = await pricingApi.getPricingByTerm(termId);

      setTermStatus(data.termStatus || 'Upcoming');
      setPriceItems(data.items || []);

      // Build editedPrices: roomTypeId -> giá nhỏ nhất hiện tại của nhóm
      const initialMap: Record<number, number | string> = {};
      const groups = groupByRoomType(data.items || []);
      groups.forEach((g) => {
        initialMap[g.roomTypeId] = g.currentPrice;
      });
      setEditedPrices(initialMap);

      // Load utility prices
      const utilityList: { meterType: string; unitPrice: number }[] = data.utilityPrices || [];
      const loadedElec = utilityList.find(u => u.meterType === 'Electricity')?.unitPrice ?? '';
      const loadedWater = utilityList.find(u => u.meterType === 'Water')?.unitPrice ?? '';
      setElecPrice(loadedElec);
      setWaterPrice(loadedWater);
      setInitialElecPrice(loadedElec);
      setInitialWaterPrice(loadedWater);
    } catch (err: any) {
      console.warn('Lỗi khi tải bảng giá:', err);
      setPageError(err.message || 'Lỗi khi tải bảng giá');
    } finally {
      setLoading(false);
    }
  };

  // Group items theo roomTypeId
  const groupByRoomType = (items: PricingItem[]): RoomTypeGroup[] => {
    const map = new Map<number, RoomTypeGroup>();
    items.forEach((item) => {
      if (!map.has(item.roomTypeId)) {
        map.set(item.roomTypeId, {
          roomTypeId: item.roomTypeId,
          roomTypeName: item.roomTypeName,
          bedCapacity: item.bedCapacity,
          unit: item.unit,
          previousSemesterPrice: item.previousSemesterPrice,
          currentPrice: item.currentPrice,
          items: [],
        });
      }
      const g = map.get(item.roomTypeId)!;
      g.items.push(item);
      // Lấy giá nhỏ nhất trong nhóm làm giá hiển thị
      if (item.currentPrice < g.currentPrice) {
        g.currentPrice = item.currentPrice;
      }
      if (
        item.previousSemesterPrice !== null &&
        (g.previousSemesterPrice === null || item.previousSemesterPrice < g.previousSemesterPrice)
      ) {
        g.previousSemesterPrice = item.previousSemesterPrice;
      }
    });
    // Sắp xếp: 4 giường trước, 6 giường sau
    return Array.from(map.values()).sort((a, b) => a.bedCapacity - b.bedCapacity);
  };

  const roomTypeGroups = groupByRoomType(priceItems);
  const isEditableTerm = termStatus === 'Upcoming';

  // Check whether form has unsaved modifications (both room prices and utility rates)
  const hasUnsavedChanges = (): boolean => {
    const roomsChanged = roomTypeGroups.some((g) => {
      const currentVal = Number(editedPrices[g.roomTypeId]);
      return currentVal !== g.currentPrice;
    });
    const utilitiesChanged =
      String(elecPrice) !== String(initialElecPrice) ||
      String(waterPrice) !== String(initialWaterPrice);
    return roomsChanged || utilitiesChanged;
  };

  // Validate inputs
  const validate = (): boolean => {
    const newErrors: Record<number, string> = {};
    let isValid = true;

    roomTypeGroups.forEach((g) => {
      const val = editedPrices[g.roomTypeId];
      const num = Number(val);
      if (val === '' || val === null || val === undefined || isNaN(num) || num <= 0 || !Number.isInteger(num)) {
        newErrors[g.roomTypeId] = 'Giá không hợp lệ (phải là số nguyên > 0)';
        isValid = false;
      }
    });

    setErrors(newErrors);
    return isValid;
  };

  // Handle Input Changes (by roomTypeId)
  const handlePriceChange = (roomTypeId: number, value: string) => {
    setEditedPrices((prev) => ({
      ...prev,
      [roomTypeId]: value === '' ? '' : Number(value),
    }));

    if (errors[roomTypeId]) {
      const num = Number(value);
      if (value !== '' && !isNaN(num) && num > 0) {
        setErrors((prev) => {
          const next = { ...prev };
          delete next[roomTypeId];
          return next;
        });
      }
    }
  };

  // Handle Save
  const handleSaveClick = async () => {
    if (roomTypeGroups.length === 0) return;
    if (!isEditableTerm) {
      setPageError('Chỉ được thiết lập giá phòng cho học kỳ sắp diễn ra (Upcoming). Các kỳ đang diễn ra hoặc đã kết thúc chỉ ở chế độ xem.');
      return;
    }
    if (!validate()) return;
    await executeSave(false);
  };

  const executeSave = async (confirmApplyNewOnly: boolean) => {
    if (!selectedTermId) return;

    try {
      setSaving(true);
      // Expand: mỗi item trong group dùng chung 1 giá (giá của roomType)
      const itemsPayload = priceItems.map((item) => ({
        dormId: item.dormId,
        roomTypeId: item.roomTypeId,
        currentPrice: Number(editedPrices[item.roomTypeId]),
      }));

      const updated = await pricingApi.savePricing({
        termId: selectedTermId,
        items: itemsPayload,
        confirmApplyToNewBookingsOnly: confirmApplyNewOnly,
      });

      setShowWarningModal(false);
      setSuccessToast('Đã lưu bảng giá thành công!');
      setTimeout(() => setSuccessToast(null), 4000);

      // Refresh state
      setPriceItems(updated.items || []);
      const newMap: Record<number, number | string> = {};
      const updatedGroups = groupByRoomType(updated.items || []);
      updatedGroups.forEach((g) => {
        newMap[g.roomTypeId] = g.currentPrice;
      });
      setEditedPrices(newMap);
      setErrors({});
    } catch (err: any) {
      if (err.status === 409) {
        setShowWarningModal(true);
      } else {
        setPageError(err.message || 'Lỗi khi lưu bảng giá');
      }
    } finally {
      setSaving(false);
    }
  };

  // Handle Cancel / Discard Changes
  const handleCancelClick = () => {
    if (hasUnsavedChanges()) {
      setShowDiscardModal(true);
    } else {
      if (selectedTermId) loadPricingData(selectedTermId);
    }
  };

  const confirmDiscard = () => {
    setShowDiscardModal(false);
    if (pendingTermChange !== null) {
      setSelectedTermId(pendingTermChange);
      setPendingTermChange(null);
    } else if (selectedTermId) {
      loadPricingData(selectedTermId);
    }
  };

  const handleSelectTerm = (newTermId: number) => {
    if (newTermId === selectedTermId) return;
    if (hasUnsavedChanges()) {
      setPendingTermChange(newTermId);
      setShowDiscardModal(true);
    } else {
      setSelectedTermId(newTermId);
    }
  };

  const formatVND = (amount: number | null | undefined): string => {
    if (amount === null || amount === undefined || isNaN(amount as number)) return '—';
    return (amount as number).toLocaleString('vi-VN') + ' đ';
  };

  return (
    <div className="pricing-management-container" style={{ padding: '1.5rem', maxWidth: '900px', margin: '0 auto' }}>
      {/* 1. Header Section */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
        <div>
          <h1 style={{ fontSize: '1.75rem', fontWeight: 700, color: '#1e293b', margin: 0 }}>
            Thiết lập bảng giá phòng
          </h1>
          <p style={{ color: '#64748b', fontSize: '0.925rem', marginTop: '0.35rem' }}>
            Cập nhật đơn giá theo loại phòng cho từng học kỳ. Giá áp dụng đồng nhất cho tất cả các Block.
          </p>
        </div>
      </div>

      {/* 2. Success Toast Alert */}
      {successToast && (
        <div
          style={{
            padding: '1rem 1.25rem',
            background: '#ecfdf5',
            border: '1px solid #10b981',
            borderRadius: '8px',
            color: '#065f46',
            marginBottom: '1.25rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <CheckIcon size={18} color="#065f46" />
            <span style={{ fontWeight: 600 }}>{successToast}</span>
          </div>
          <button
            type="button"
            aria-label="Đóng thông báo"
            onClick={() => setSuccessToast(null)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#065f46', fontWeight: 700, display: 'inline-flex', alignItems: 'center' }}
          >
            <CloseIcon size={15} />
          </button>
        </div>
      )}

      {/* 2b. Error Banner */}
      {pageError && (
        <div
          style={{
            padding: '1rem 1.25rem',
            background: '#fef2f2',
            border: '1px solid #ef4444',
            borderRadius: '8px',
            color: '#991b1b',
            marginBottom: '1.25rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <AlertTriangleIcon size={18} />
            <span style={{ fontWeight: 500 }}>{pageError}</span>
          </div>
          <button
            type="button"
            aria-label="Đóng thông báo lỗi"
            onClick={() => setPageError(null)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#991b1b', fontWeight: 700, display: 'inline-flex', alignItems: 'center' }}
          >
            <CloseIcon size={15} />
          </button>
        </div>
      )}

      {/* 3. Semester Selection Bar */}
      <div
        style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '10px',
          padding: '1.25rem',
          marginBottom: '1.5rem',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <label htmlFor="term-select" style={{ fontWeight: 600, color: '#334155', fontSize: '0.95rem' }}>
            Chọn học kỳ:
          </label>
          <select
            id="term-select"
            value={selectedTermId || ''}
            onChange={(e) => handleSelectTerm(Number(e.target.value))}
            style={{
              padding: '0.5rem 1rem',
              borderRadius: '6px',
              border: '1px solid #cbd5e1',
              fontSize: '0.95rem',
              background: '#f8fafc',
              fontWeight: 500,
              cursor: 'pointer',
              minWidth: '220px',
            }}
          >
            {terms.map((t) => (
              <option key={t.id} value={t.id}>
                {t.displayName}
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span style={{ fontSize: '0.9rem', color: '#64748b', fontWeight: 500 }}>Trạng thái kỳ:</span>
          <span
            style={{
              display: 'inline-block',
              padding: '0.35rem 0.85rem',
              borderRadius: '20px',
              fontSize: '0.85rem',
              fontWeight: 600,
              background: termStatus === 'Upcoming' ? '#f0fdf4' : termStatus === 'Ongoing' ? '#fef3c7' : '#fee2e2',
              color: termStatus === 'Upcoming' ? '#15803d' : termStatus === 'Ongoing' ? '#b45309' : '#b91c1c',
              border: `1px solid ${termStatus === 'Upcoming' ? '#bbf7d0' : termStatus === 'Ongoing' ? '#fde68a' : '#fecaca'}`,
            }}
          >
            {termStatus === 'Upcoming' ? 'Sắp diễn ra' : termStatus === 'Ongoing' ? 'Đang diễn ra' : 'Đã kết thúc'}
          </span>
        </div>
      </div>

      {/* Tabs Navigation: Thiết lập giá phòng vs Thiết lập giá điện/nước */}
      <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '1.25rem' }}>
        <button
          type="button"
          onClick={() => setActivePricingTab('rooms')}
          style={{
            padding: '0.65rem 1.25rem',
            borderRadius: '8px',
            fontSize: '0.95rem',
            fontWeight: 600,
            cursor: 'pointer',
            border: activePricingTab === 'rooms' ? '2px solid #2563eb' : '1px solid #cbd5e1',
            background: activePricingTab === 'rooms' ? '#eff6ff' : '#ffffff',
            color: activePricingTab === 'rooms' ? '#1d4ed8' : '#475569',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            transition: 'all 0.15s ease',
          }}
        >
          <TagIcon size={16} /> Thiết lập giá phòng
        </button>
        <button
          type="button"
          onClick={() => setActivePricingTab('utilities')}
          style={{
            padding: '0.65rem 1.25rem',
            borderRadius: '8px',
            fontSize: '0.95rem',
            fontWeight: 600,
            cursor: 'pointer',
            border: activePricingTab === 'utilities' ? '2px solid #0284c7' : '1px solid #cbd5e1',
            background: activePricingTab === 'utilities' ? '#f0f9ff' : '#ffffff',
            color: activePricingTab === 'utilities' ? '#0369a1' : '#475569',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            transition: 'all 0.15s ease',
          }}
        >
          <BoltIcon size={16} /> Thiết lập giá điện / nước
        </button>
      </div>

      {/* Bảng 1: Bảng giá phòng */}
      {activePricingTab === 'rooms' && (
        <>
          <div
            style={{
              background: '#ffffff',
              borderRadius: '10px',
              border: '1px solid #e2e8f0',
              boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
              overflow: 'hidden',
              marginBottom: '1.5rem',
            }}
          >
            <div style={{ padding: '1rem 1.25rem', borderBottom: '1px solid #e2e8f0', background: '#f8fafc' }}>
              <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 600, color: '#1e293b' }}>
                Bảng giá theo loại phòng
              </h3>
              <span style={{ fontSize: '0.85rem', color: '#64748b' }}>
                Giá áp dụng đồng nhất cho tất cả Block. Đơn vị: VNĐ / học kỳ.
              </span>
            </div>

            {loading ? (
              <div style={{ padding: '3rem', textAlign: 'center', color: '#64748b' }}>
                <p>Đang tải thông tin bảng giá...</p>
              </div>
            ) : roomTypeGroups.length === 0 ? (
              <div style={{ padding: '3rem', textAlign: 'center', color: '#94a3b8' }}>
                <p>Chưa có dữ liệu loại phòng cho học kỳ này.</p>
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                      <th scope="col" style={{ padding: '0.85rem 1.25rem', fontSize: '0.85rem', fontWeight: 600, color: '#475569' }}>
                        Loại phòng
                      </th>
                      <th scope="col" style={{ padding: '0.85rem 1rem', fontSize: '0.85rem', fontWeight: 600, color: '#475569' }}>
                        Sức chứa
                      </th>
                      <th scope="col" style={{ padding: '0.85rem 1rem', fontSize: '0.85rem', fontWeight: 600, color: '#475569' }}>
                        Giá học kỳ trước
                      </th>
                      <th scope="col" style={{ padding: '0.85rem 1rem', fontSize: '0.85rem', fontWeight: 600, color: '#475569', width: '280px' }}>
                        Giá học kỳ này (VNĐ) <span style={{ color: '#ef4444' }}>*</span>
                      </th>
                      <th scope="col" style={{ padding: '0.85rem 1rem', fontSize: '0.85rem', fontWeight: 600, color: '#475569' }}>
                        Đơn vị
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {roomTypeGroups.map((group) => {
                      const hasError = Boolean(errors[group.roomTypeId]);
                      return (
                        <tr
                          key={group.roomTypeId}
                          style={{
                            borderBottom: '1px solid #e2e8f0',
                            background: hasError ? '#fef2f2' : 'transparent',
                            transition: 'background 0.2s',
                          }}
                        >
                          <td style={{ padding: '1rem 1.25rem', fontWeight: 700, color: '#1e293b', fontSize: '1rem' }}>
                            {group.roomTypeName}
                          </td>
                          <td style={{ padding: '1rem', color: '#475569' }}>
                            {group.bedCapacity} người / phòng
                          </td>
                          <td style={{ padding: '1rem', color: '#64748b', fontStyle: group.previousSemesterPrice ? 'normal' : 'italic' }}>
                            {formatVND(group.previousSemesterPrice)}
                          </td>
                          <td style={{ padding: '1rem' }}>
                            {isEditableTerm ? (
                              <>
                                <input
                                  type="number"
                                  min="1"
                                  step="100000"
                                  aria-label={`Đơn giá cho ${group.roomTypeName}`}
                                  value={editedPrices[group.roomTypeId] ?? ''}
                                  onChange={(e) => handlePriceChange(group.roomTypeId, e.target.value)}
                                  placeholder="Nhập đơn giá..."
                                  style={{
                                    width: '100%',
                                    padding: '0.55rem 0.85rem',
                                    borderRadius: '6px',
                                    border: `1px solid ${hasError ? '#ef4444' : '#cbd5e1'}`,
                                    background: hasError ? '#fff5f5' : '#ffffff',
                                    color: '#1e293b',
                                    fontWeight: 600,
                                    fontSize: '0.95rem',
                                    outline: 'none',
                                  }}
                                />
                                {hasError && (
                                  <div style={{ color: '#dc2626', fontSize: '0.8rem', marginTop: '0.35rem', fontWeight: 500 }}>
                                    {errors[group.roomTypeId]}
                                  </div>
                                )}
                              </>
                            ) : (
                              <div style={{ fontWeight: 700, color: '#1e293b', fontSize: '1rem' }}>
                                {formatVND(group.currentPrice)}
                                <span style={{ fontSize: '11px', color: '#94a3b8', fontWeight: 500, marginLeft: 6 }}>
                                  {termStatus === 'Ended' ? '(Kỳ đã kết thúc)' : termStatus === 'Ongoing' ? '(Đang diễn ra — không sửa)' : '(Chỉ xem)'}
                                </span>
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '1rem', color: '#64748b', fontSize: '0.9rem' }}>
                            {group.unit}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Action Buttons */}
            {isEditableTerm ? (
              <div
                style={{
                  padding: '1.25rem',
                  background: '#f8fafc',
                  borderTop: '1px solid #e2e8f0',
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: '1rem',
                }}
              >
                <button
                  type="button"
                  onClick={handleCancelClick}
                  disabled={saving || loading || roomTypeGroups.length === 0}
                  style={{
                    padding: '0.65rem 1.5rem',
                    borderRadius: '6px',
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    color: '#475569',
                    fontWeight: 600,
                    fontSize: '0.95rem',
                    cursor: 'pointer',
                  }}
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={handleSaveClick}
                  disabled={saving || loading || roomTypeGroups.length === 0}
                  style={{
                    padding: '0.65rem 1.75rem',
                    borderRadius: '6px',
                    border: 'none',
                    background: '#2563eb',
                    color: '#ffffff',
                    fontWeight: 600,
                    fontSize: '0.95rem',
                    cursor: saving ? 'not-allowed' : 'pointer',
                    boxShadow: '0 2px 4px rgba(37, 99, 235, 0.25)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  {saving ? 'Đang lưu...' : 'Lưu giá phòng'}
                </button>
              </div>
            ) : (
              <div
                style={{
                  padding: '1rem 1.25rem',
                  background: '#f8fafc',
                  borderTop: '1px solid #e2e8f0',
                  color: '#64748b',
                  fontSize: '0.9rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span>Học kỳ <strong>{termStatus === 'Ended' ? 'đã kết thúc' : termStatus === 'Ongoing' ? 'đang diễn ra' : 'này'}</strong> — không thể chỉnh sửa giá. Chỉ cho phép cập nhật giá ở kỳ <strong>sắp diễn ra</strong> (Upcoming).</span>
              </div>
            )}
          </div>

          <div
            style={{
              padding: '0.85rem 1.1rem',
              background: '#f0f9ff',
              border: '1px solid #bae6fd',
              borderRadius: '8px',
              color: '#0369a1',
              fontSize: '0.875rem',
              lineHeight: '1.5',
            }}
          >
            <strong>Lưu ý:</strong> Giá được nhập sẽ áp dụng đồng nhất cho tất cả các Block (Dom A đến Dom K)
            có cùng loại phòng. Giá mới sẽ đồng bộ ngay lên trang chủ sau khi lưu.
          </div>
        </>
      )}

      {/* Bảng 2: Bảng giá điện / nước */}
      {activePricingTab === 'utilities' && (
        <div style={{ background: '#fff', borderRadius: '10px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', overflow: 'hidden' }}>
          <div style={{ padding: '1rem 1.25rem', borderBottom: '1px solid #e2e8f0', background: '#f8fafc' }}>
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 600, color: '#1e293b' }}> Giá điện &  Giá nước</h3>
            <span style={{ fontSize: '0.85rem', color: '#64748b' }}>Đơn giá theo số (kWh / m³) áp dụng cho học kỳ này.</span>
          </div>
          {utilityError && (
            <div style={{ padding: '0.75rem 1.25rem', background: '#fef2f2', color: '#dc2626', fontSize: '0.875rem', borderBottom: '1px solid #fecaca' }}>{utilityError}</div>
          )}
          <div style={{ padding: '1.5rem', display: 'flex', gap: '2rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
            {[
              { label: 'Giá điện (đ/kWh)', key: 'Electricity', value: elecPrice, setter: setElecPrice },
              { label: 'Giá nước (đ/m³)', key: 'Water', value: waterPrice, setter: setWaterPrice },
            ].map(({ label, key, value, setter }) => (
              <div key={key} style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', minWidth: '220px' }}>
                <label htmlFor={`utility-price-${key}`} style={{ fontSize: '0.875rem', fontWeight: 600, color: '#374151' }}>{label} <span style={{ color: '#ef4444' }}>*</span></label>
                {isEditableTerm ? (
                  <input
                    id={`utility-price-${key}`}
                    type="number" min="1" step="100"
                    value={value}
                    onChange={e => setter(e.target.value === '' ? '' : Number(e.target.value))}
                    placeholder="Nhập đơn giá..."
                    style={{ padding: '0.6rem 0.85rem', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.95rem', fontWeight: 600, color: '#1e293b', outline: 'none', width: '200px' }}
                  />
                ) : (
                  <span style={{ fontWeight: 700, color: '#1e293b', fontSize: '1.05rem', padding: '0.6rem 0' }}>
                    {value !== '' ? Number(value).toLocaleString('vi-VN') + ' đ' : '—'}
                    <span style={{ fontSize: '11px', color: '#94a3b8', fontWeight: 400, marginLeft: 6 }}>(Chỉ xem)</span>
                  </span>
                )}
              </div>
            ))}
            {isEditableTerm && (
              <button
                type="button"
                disabled={savingUtility}
                onClick={async () => {
                  if (!selectedTermId) return;
                  const e = Number(elecPrice), w = Number(waterPrice);
                  if (!e || e <= 0 || !w || w <= 0) { setUtilityError('Giá điện và nước phải là số lớn hơn 0'); return; }
                  setUtilityError(null);
                  try {
                    setSavingUtility(true);
                    await pricingApi.saveUtilityPrices({ termId: selectedTermId, items: [{ meterType: 'Electricity', unitPrice: e }, { meterType: 'Water', unitPrice: w }] });
                    setInitialElecPrice(e);
                    setInitialWaterPrice(w);
                    setSuccessToast('Đã lưu giá điện/nước!');
                    setTimeout(() => setSuccessToast(null), 3000);
                  } catch (err: any) { setUtilityError(err.message || 'Lỗi khi lưu'); }
                  finally { setSavingUtility(false); }
                }}
                style={{ padding: '0.65rem 1.75rem', borderRadius: '6px', border: 'none', background: '#0284c7', color: '#fff', fontWeight: 600, fontSize: '0.95rem', cursor: savingUtility ? 'not-allowed' : 'pointer', alignSelf: 'flex-end', boxShadow: '0 2px 4px rgba(2, 132, 199, 0.25)' }}
              >
                {savingUtility ? 'Đang lưu...' : 'Lưu giá điện/nước'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── Warning Dialog: Registration already started ── */}
      {showWarningModal && (
        <div
          onClick={() => !saving && setShowWarningModal(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            backdropFilter: 'blur(3px)',
          }}
        >
          <div
            ref={warningModalRef}
            role="dialog"
            aria-modal="true"
            aria-label="Đã bắt đầu đăng ký"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              borderRadius: '12px',
              width: '100%',
              maxWidth: '520px',
              padding: '1.75rem',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '1rem' }}>
              <div
                style={{
                  width: '40px',
                  height: '40px',
                  borderRadius: '50%',
                  background: '#fef3c7',
                  color: '#92400E',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '1.4rem',
                  fontWeight: 700,
                }}
              >
                !
              </div>
              <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 700, color: '#1e293b' }}>
                Đã bắt đầu đăng ký
              </h3>
            </div>

            <p style={{ color: '#475569', fontSize: '0.95rem', lineHeight: '1.5', margin: '0 0 1.5rem 0' }}>
              Đợt đăng ký phòng cho học kỳ này <strong>đã bắt đầu</strong>. Giá mới sẽ{' '}
              <strong>chỉ áp dụng cho các đặt phòng mới</strong>, các đặt phòng cũ vẫn giữ nguyên mức giá ban đầu.
            </p>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button
                type="button"
                onClick={() => setShowWarningModal(false)}
                disabled={saving}
                style={{
                  padding: '0.6rem 1.25rem',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  background: '#ffffff',
                  color: '#475569',
                  fontWeight: 600,
                  fontSize: '0.9rem',
                  cursor: 'pointer',
                }}
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => executeSave(true)}
                disabled={saving}
                style={{
                  padding: '0.6rem 1.25rem',
                  borderRadius: '6px',
                  border: 'none',
                  background: '#0369A1',
                  color: '#ffffff',
                  fontWeight: 600,
                  fontSize: '0.9rem',
                  cursor: saving ? 'not-allowed' : 'pointer',
                }}
              >
                {saving ? 'Đang lưu...' : 'Xác nhận – chỉ áp dụng cho đặt phòng mới'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Discard Changes Confirmation Dialog ── */}
      {showDiscardModal && (
        <div
          onClick={() => {
            setShowDiscardModal(false);
            setPendingTermChange(null);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            backdropFilter: 'blur(3px)',
          }}
        >
          <div
            ref={discardModalRef}
            role="dialog"
            aria-modal="true"
            aria-label="Hủy các thay đổi chưa lưu"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              borderRadius: '12px',
              width: '100%',
              maxWidth: '460px',
              padding: '1.75rem',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1)',
            }}
          >
            <h3 style={{ margin: '0 0 0.75rem 0', fontSize: '1.2rem', fontWeight: 700, color: '#1e293b' }}>
              Hủy các thay đổi chưa lưu?
            </h3>
            <p style={{ color: '#475569', fontSize: '0.95rem', lineHeight: '1.5', margin: '0 0 1.5rem 0' }}>
              Bạn có các thay đổi về giá chưa được lưu. Nếu hủy bỏ, những thông tin vừa sửa đổi sẽ bị mất và trở
              về dữ liệu ban đầu.
            </p>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button
                type="button"
                onClick={() => {
                  setShowDiscardModal(false);
                  setPendingTermChange(null);
                }}
                style={{
                  padding: '0.6rem 1.25rem',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  background: '#ffffff',
                  color: '#475569',
                  fontWeight: 600,
                  fontSize: '0.9rem',
                  cursor: 'pointer',
                }}
              >
                Tiếp tục chỉnh sửa
              </button>
              <button
                type="button"
                onClick={confirmDiscard}
                style={{
                  padding: '0.6rem 1.25rem',
                  borderRadius: '6px',
                  border: 'none',
                  background: '#ef4444',
                  color: '#ffffff',
                  fontWeight: 600,
                  fontSize: '0.9rem',
                  cursor: 'pointer',
                }}
              >
                Xác nhận hủy
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
