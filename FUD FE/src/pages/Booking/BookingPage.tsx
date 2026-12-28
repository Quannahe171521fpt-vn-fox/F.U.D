import React, { useState, useEffect, useMemo } from 'react';
import {
  bookingApi,
  paymentApi,
  navigateToStudentPayment,
  type BookingEligibilityDto,
  type BookingAvailableDormDto,
  type BookingAvailableBlockDto,
  type BookingAvailableRoomDto,
  type BookingAvailableBedDto,
  type BookingRoomTypePriceDto,
  type BookingRequestItemDto,
  type PaymentTransactionDto,
} from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { usePopup } from '../../components/PopupDialog';
import { DormRulesAndHelpModal } from '../../components/DormRulesAndHelpModal';
import { useRealtimeRefresh } from '../../utils/useRealtimeRefresh';
import '../../styles/booking.css';

interface BookingPageProps {
  onGoToRequests?: () => void;
}

export const BookingPage: React.FC<BookingPageProps> = ({ onGoToRequests }) => {
  const { currentUser, impersonation } = useAuth();
  const activeUser = impersonation?.student || currentUser;
  const { showAlert, showConfirm, popup } = usePopup();

  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cascadeError, setCascadeError] = useState<string | null>(null);
  const [retrySeed, setRetrySeed] = useState<number>(0);
  const [eligibility, setEligibility] = useState<BookingEligibilityDto | null>(null);

  // Room type selection & pricing (Step 1)
  const [roomTypePrices, setRoomTypePrices] = useState<BookingRoomTypePriceDto[]>([]);
  const [selectedRoomTypeId, setSelectedRoomTypeId] = useState<number | null>(null);

  // Cascading selections (Dorm -> Block -> Room -> Bed)
  const [dorms, setDorms] = useState<BookingAvailableDormDto[]>([]);
  const [selectedDormId, setSelectedDormId] = useState<number | null>(null);

  const [blocks, setBlocks] = useState<BookingAvailableBlockDto[]>([]);
  const [selectedBlockId, setSelectedBlockId] = useState<number | null>(null);

  const [rooms, setRooms] = useState<BookingAvailableRoomDto[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<number | null>(null);
  const [selectedFloor, setSelectedFloor] = useState<number | 'all'>('all');
  const [collapsedSteps, setCollapsedSteps] = useState<Record<number, boolean>>({});

  const [beds, setBeds] = useState<BookingAvailableBedDto[]>([]);
  const [selectedBedId, setSelectedBedId] = useState<number | null>(null);

  // Regulation agreement & submission
  const [agreed, setAgreed] = useState<boolean>(false);
  const [showRulesModal, setShowRulesModal] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitSuccess, setSubmitSuccess] = useState<BookingRequestItemDto | null>(null);

  // 1. Check eligibility on mount
  useEffect(() => {
    void loadEligibility(true);
  }, []);

  const loadEligibility = async (showLoadingIndicator = true) => {
    if (showLoadingIndicator) {
      setLoading(true);
      setErrorMsg(null);
    }
    try {
      const data = await bookingApi.getEligibility();
      setEligibility(data);

      if (data.eligible && (showLoadingIndicator || roomTypePrices.length === 0)) {
        const priceList = await bookingApi.getRoomTypePrices();
        setRoomTypePrices(priceList);

        if (priceList.length > 0) {
          const firstAvailable =
            priceList.find((rt) => rt.totalAvailableBeds == null || rt.totalAvailableBeds > 0) ?? priceList[0];
          setSelectedRoomTypeId((prev) =>
            prev != null && priceList.some((rt) => rt.roomTypeId === prev) ? prev : firstAvailable.roomTypeId
          );
        } else {
          setSelectedRoomTypeId(null);
        }
      }
    } catch (err: any) {
      if (showLoadingIndicator) {
        setErrorMsg(err.message || 'Không thể kiểm tra điều kiện đặt phòng.');
      }
    } finally {
      if (showLoadingIndicator) {
        setLoading(false);
      }
    }
  };

  useRealtimeRefresh(['Booking', 'Invoice'], () => {
    if (!submitting) {
      void loadEligibility(false);
    }
  });

  // Selection handlers that cleanly reset downstream steps
  const handleSelectRoomType = (roomTypeId: number) => {
    if (roomTypeId === selectedRoomTypeId) return;
    setSelectedRoomTypeId(roomTypeId);
    setSelectedDormId(null);
    setSelectedBlockId(null);
    setSelectedRoomId(null);
    setSelectedFloor('all');
    setSelectedBedId(null);
    setDorms([]);
    setBlocks([]);
    setRooms([]);
    setBeds([]);
    setCollapsedSteps((prev) => ({ ...prev, 1: true, 2: false, 3: false }));
  };

  const handleSelectDorm = (dormId: number) => {
    if (dormId === selectedDormId) return;
    setSelectedDormId(dormId);
    setSelectedBlockId(null);
    setSelectedRoomId(null);
    setSelectedFloor('all');
    setSelectedBedId(null);
    setBlocks([]);
    setRooms([]);
    setBeds([]);
    setCollapsedSteps((prev) => ({ ...prev, 1: true, 2: true, 3: false }));
  };

  const handleSelectBlock = (blockId: number) => {
    if (blockId === selectedBlockId) return;
    setSelectedBlockId(blockId);
    setSelectedRoomId(null);
    setSelectedFloor('all');
    setSelectedBedId(null);
    setRooms([]);
    setBeds([]);
    setCollapsedSteps((prev) => ({ ...prev, 1: true, 2: true, 3: true }));
  };

  const handleSelectRoom = (roomId: number) => {
    if (roomId === selectedRoomId) return;
    setSelectedRoomId(roomId);
    setSelectedBedId(null);
    setBeds([]);
  };

  // 2. Load dorms when eligibility or selectedRoomTypeId changes
  useEffect(() => {
    if (!eligibility?.eligible) return;
    if (roomTypePrices.length > 0 && selectedRoomTypeId == null) {
      setDorms([]);
      setSelectedDormId(null);
      return;
    }

    let cancelled = false;
    const loadDorms = async () => {
      try {
        setCascadeError(null);
        const dormList = await bookingApi.getAvailableDorms(selectedRoomTypeId);
        if (cancelled) return;
        setDorms(dormList);
        if (dormList.length > 0) {
          setSelectedDormId((prev) =>
            prev != null && dormList.some((d) => d.dormId === prev) ? prev : dormList[0].dormId
          );
        } else {
          setSelectedDormId(null);
        }
      } catch (err: any) {
        if (cancelled) return;
        console.error('Lỗi tải danh sách tòa KTX:', err);
        setCascadeError(err?.message || 'Không thể tải danh sách tòa KTX. Vui lòng thử lại.');
        setDorms([]);
        setSelectedDormId(null);
      }
    };

    void loadDorms();
    return () => {
      cancelled = true;
    };
  }, [eligibility?.eligible, selectedRoomTypeId, roomTypePrices.length, retrySeed]);

  // 3. Load blocks when selectedDormId or selectedRoomTypeId changes
  useEffect(() => {
    if (!selectedDormId) {
      setBlocks([]);
      setSelectedBlockId(null);
      return;
    }

    let cancelled = false;
    const loadBlocks = async () => {
      try {
        setCascadeError(null);
        const blockList = await bookingApi.getAvailableBlocks(selectedDormId, selectedRoomTypeId);
        if (cancelled) return;
        setBlocks(blockList);
        if (blockList.length > 0) {
          setSelectedBlockId((prev) =>
            prev != null && blockList.some((b) => b.blockId === prev) ? prev : blockList[0].blockId
          );
        } else {
          setSelectedBlockId(null);
        }
      } catch (err: any) {
        if (cancelled) return;
        console.error('Lỗi tải danh sách block:', err);
        setCascadeError(err?.message || 'Không thể tải danh sách Block. Vui lòng thử lại.');
        setBlocks([]);
        setSelectedBlockId(null);
      }
    };

    void loadBlocks();
    return () => {
      cancelled = true;
    };
  }, [selectedDormId, selectedRoomTypeId, retrySeed]);

  // 4. Load rooms when selectedBlockId or selectedRoomTypeId changes
  useEffect(() => {
    if (!selectedBlockId) {
      setRooms([]);
      setSelectedRoomId(null);
      return;
    }

    let cancelled = false;
    const loadRooms = async () => {
      try {
        setCascadeError(null);
        const roomList = await bookingApi.getAvailableRooms(selectedBlockId, selectedRoomTypeId);
        if (cancelled) return;
        setRooms(roomList);
        if (roomList.length > 0) {
          setSelectedRoomId((prev) =>
            prev != null && roomList.some((r) => r.roomId === prev) ? prev : roomList[0].roomId
          );
        } else {
          setSelectedRoomId(null);
        }
      } catch (err: any) {
        if (cancelled) return;
        console.error('Lỗi tải danh sách phòng:', err);
        setCascadeError(err?.message || 'Không thể tải danh sách phòng. Vui lòng thử lại.');
        setRooms([]);
        setSelectedRoomId(null);
      }
    };

    void loadRooms();
    return () => {
      cancelled = true;
    };
  }, [selectedBlockId, selectedRoomTypeId, retrySeed]);

  // 5. Load beds when selectedRoomId changes (không tự chọn sẵn giường để tránh đặt nhầm)
  useEffect(() => {
    if (!selectedRoomId) {
      setBeds([]);
      setSelectedBedId(null);
      return;
    }

    let cancelled = false;
    const loadBeds = async () => {
      try {
        setCascadeError(null);
        const bedList = await bookingApi.getAvailableBeds(selectedRoomId);
        if (cancelled) return;
        setBeds(bedList);
        setSelectedBedId((prev) =>
          prev != null && bedList.some((b) => b.bedId === prev) ? prev : null
        );
      } catch (err: any) {
        if (cancelled) return;
        console.error('Lỗi tải danh sách giường:', err);
        setCascadeError(err?.message || 'Không thể tải danh sách giường trống. Vui lòng thử lại.');
        setBeds([]);
        setSelectedBedId(null);
      }
    };

    void loadBeds();
    return () => {
      cancelled = true;
    };
  }, [selectedRoomId, retrySeed]);

  // Find currently selected objects
  const selectedRoomType = useMemo(
    () => roomTypePrices.find((rt) => rt.roomTypeId === selectedRoomTypeId),
    [roomTypePrices, selectedRoomTypeId]
  );
  const selectedDorm = useMemo(() => dorms.find((d) => d.dormId === selectedDormId), [dorms, selectedDormId]);
  const selectedBlock = useMemo(() => blocks.find((b) => b.blockId === selectedBlockId), [blocks, selectedBlockId]);
  const selectedRoom = useMemo(() => rooms.find((r) => r.roomId === selectedRoomId), [rooms, selectedRoomId]);
  const selectedBed = useMemo(() => beds.find((b) => b.bedId === selectedBedId), [beds, selectedBedId]);
  const availableFloors = useMemo(
    () => Array.from(new Set(rooms.map((r) => r.floorLevel || 1))).sort((a, b) => a - b),
    [rooms]
  );
  const filteredRooms = useMemo(
    () => (selectedFloor === 'all' ? rooms : rooms.filter((r) => (r.floorLevel || 1) === selectedFloor)),
    [rooms, selectedFloor]
  );
  const toggleStepCollapse = (step: number) => {
    setCollapsedSteps((prev) => ({ ...prev, [step]: !prev[step] }));
  };

  // 5. Handle submission
  const handleSubmitBooking = async () => {
    if (!selectedBedId) {
      void showAlert('Vui lòng chọn giường bạn muốn đăng ký.', { title: 'Chưa chọn giường' });
      return;
    }

    if (!agreed) {
      void showAlert('Vui lòng đọc và tích đồng ý với Quy chế & Nội quy Ký túc xá.', { title: 'Chưa đồng ý nội quy' });
      return;
    }

    const priceSummary = selectedBed?.termPrice
      ? `${selectedBed.termPrice.toLocaleString('vi-VN')} VNĐ`
      : 'Theo đơn giá học kỳ';
    const confirmed = await showConfirm(
      `Bạn xác nhận đăng ký chỗ ở sau?\n\n` +
        `• Học kỳ: ${eligibility?.nextTermName || '—'}\n` +
        `• Vị trí: ${selectedDorm?.dormName || '—'} · ${selectedBlock?.blockName || '—'}\n` +
        `• Phòng & Giường: Phòng ${selectedRoom?.roomNumber || '—'} — Giường ${selectedBed?.bedCode || '—'}\n` +
        `• Đơn giá: ${priceSummary}`,
      {
        title: 'Xác nhận đăng ký đặt phòng',
        confirmText: 'Xác nhận đặt phòng',
        cancelText: 'Kiểm tra lại',
        variant: 'info',
      }
    );
    if (!confirmed) return;

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await bookingApi.createBooking({
        bedId: selectedBedId,
        agreementToRegulations: true,
      });
      if (res.requiresPayment && res.invoiceId) {
        let initialTransaction: PaymentTransactionDto | undefined;
        try {
          initialTransaction = await paymentApi.createTransaction([res.invoiceId]);
        } catch {
          // Fallback: ChoosePaidItemPage will create/resume QR while showing the QR loading view
        }
        navigateToStudentPayment({
          invoiceId: res.invoiceId,
          sourceType: 'Booking',
          sourceId: res.requestId,
          tabFilter: 'RoomFee',
          autoOpenQr: true,
          initialTransaction,
        });
        return;
      }
      setSubmitSuccess(res);
    } catch (err: any) {
      setErrorMsg(err.message || 'Lỗi khi gửi yêu cầu đặt phòng.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="booking-page-container" style={{ textAlign: 'center', padding: '60px 20px' }}>
        <p style={{ color: '#64748B', fontSize: '15px' }}>Đang nạp thông tin kỳ đặt phòng...</p>
      </div>
    );
  }

  // Nếu không mở kỳ đặt phòng
  if (!eligibility?.isBookingPeriodOpen) {
    return (
      <div className="booking-page-container">
        <div className="booking-header">
          <h1 className="booking-title"><span></span> Đặt phòng Ký túc xá</h1>
          <p className="booking-subtitle">Cổng đăng ký trực tuyến chỗ ở nội trú Đại học UDM</p>
        </div>

        <div className="booking-closed-banner">
          <h3>Cổng đặt phòng hiện đang đóng</h3>
          <p>
            Hiện tại không nằm trong thời gian mở đăng ký Ký túc xá.
            Vui lòng theo dõi các bản tin thông báo và email sinh viên để cập nhật lịch mở cổng cho học kỳ tiếp theo.
          </p>
        </div>
      </div>
    );
  }

  // Nếu sinh viên đã có booking hoặc không đủ điều kiện (nhưng kỳ đang mở)
  if (!eligibility.eligible && eligibility.currentBooking) {
    const booking = eligibility.currentBooking;
    const isUnpaidBooking = booking.status === 'Pending Payment' && booking.requiresPayment !== false;
    return (
      <div className="booking-page-container">
        <div className="booking-header">
          <h1 className="booking-title"><span></span> Trạng thái đặt phòng — {eligibility.nextTermName}</h1>
          <p className="booking-subtitle">Thông tin đơn đăng ký lưu trú của bạn</p>
        </div>

        <div className="booking-status-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <h2 style={{ fontSize: '18px', fontWeight: 700, margin: 0, color: '#0F172A' }}>
              Mã đơn: #{booking.requestId}
            </h2>
            <span
              className={`booking-status-badge ${
                booking.status === 'Approved' ? 'approved' : booking.status === 'Rejected' ? 'rejected' : 'pending'
              }`}
            >
              {booking.status === 'Approved'
                ? 'Đã phê duyệt'
                : booking.status === 'Rejected'
                ? 'Đã từ chối'
                : booking.status === 'Pending Payment'
                ? 'Chờ thanh toán'
                : 'Đã thanh toán — Đang chờ Ban Quản lý duyệt'}
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', fontSize: '14px', lineHeight: 1.6 }}>
            <div><strong>Học kỳ:</strong> {booking.termName}</div>
            <div><strong>Thời gian gửi:</strong> {new Date(booking.createdTime).toLocaleString('vi-VN')}</div>
            <div><strong>Vị trí:</strong> {booking.dormName} — {booking.blockName}</div>
            <div><strong>Phòng / Giường:</strong> Phòng {booking.roomNumber} — Giường {booking.bedCode}</div>
            {booking.termPrice && (
              <div><strong>Đơn giá học kỳ:</strong> {booking.termPrice.toLocaleString('vi-VN')} VNĐ</div>
            )}
            {booking.rejectReason && (
              <div style={{ gridColumn: 'span 2', color: '#DC2626' }}>
                <strong>Lý do từ chối:</strong> {booking.rejectReason}
              </div>
            )}
          </div>

          <div style={{ marginTop: 24, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            {(booking.status === 'Pending Payment' || booking.status === 'Pending' || booking.status === 'Approved') && (
              <button
                type="button"
                disabled={!isUnpaidBooking}
                onClick={
                  isUnpaidBooking
                    ? () =>
                        navigateToStudentPayment({
                          sourceType: 'Booking',
                          sourceId: booking.requestId,
                          tabFilter: 'RoomFee',
                          autoOpenQr: true,
                        })
                    : undefined
                }
                style={{
                  padding: '10px 18px',
                  backgroundColor: isUnpaidBooking ? '#16A34A' : '#CBD5E1',
                  color: isUnpaidBooking ? '#FFFFFF' : '#64748B',
                  border: 'none',
                  borderRadius: '8px',
                  fontWeight: 700,
                  fontSize: '13px',
                  cursor: isUnpaidBooking ? 'pointer' : 'not-allowed',
                  opacity: isUnpaidBooking ? 1 : 0.75,
                }}
              >
                {isUnpaidBooking ? '💳 Thanh toán ngay' : '✓ Đã thanh toán'}
              </button>
            )}
            {onGoToRequests && (
              <button
                type="button"
                onClick={onGoToRequests}
                style={{
                  padding: '10px 18px',
                  backgroundColor: '#0369A1',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '8px',
                  fontWeight: 600,
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                Xem tại Danh sách đơn từ
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Nếu bị chặn vì lý do khác (vd: còn nợ hóa đơn trả phòng / điện nước, vi phạm, hoặc đã có residency)
  if (!eligibility.eligible) {
    const reasonText = eligibility.ineligibleReason || '';
    const isDebtBlocked =
      reasonText.toLowerCase().includes('hóa đơn') ||
      reasonText.toLowerCase().includes('công nợ') ||
      reasonText.toLowerCase().includes('thanh toán');

    return (
      <div className="booking-page-container">
        <div className="booking-header">
          <h1 className="booking-title"><span></span> Đặt phòng Ký túc xá</h1>
          <p className="booking-subtitle">Học kỳ: {eligibility.nextTermName || 'Kế tiếp'}</p>
        </div>

        <div style={{ background: '#FEF2F2', border: '1.5px solid #F87171', borderRadius: 12, padding: 24, color: '#991B1B' }}>
          <h3 style={{ margin: '0 0 8px', fontSize: '17px', fontWeight: 700 }}>Không đủ điều kiện đặt phòng học kỳ mới</h3>
          <p style={{ margin: 0, fontSize: '14px', lineHeight: 1.6 }}>
            {eligibility.ineligibleReason || 'Bạn hiện không thể thực hiện đặt phòng trong kỳ này.'}
          </p>
          {isDebtBlocked && (
            <div style={{ marginTop: 16 }}>
              <button
                type="button"
                onClick={() => navigateToStudentPayment({})}
                style={{
                  padding: '10px 18px',
                  backgroundColor: '#0369A1',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '8px',
                  fontWeight: 700,
                  fontSize: '13.5px',
                  cursor: 'pointer',
                }}
              >
                Đi tới Thanh toán hóa đơn ngay
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Màn hình hoàn tất vừa submit thành công
  if (submitSuccess) {
    const needsPayment = submitSuccess.requiresPayment && submitSuccess.invoiceId;
    return (
      <div className="booking-page-container">
        <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 14, padding: 36, textAlign: 'center', maxWidth: 600, margin: '20px auto' }}>
          <div style={{ width: 64, height: 64, borderRadius: '50%', background: needsPayment ? '#F0F9FF' : '#DCFCE7', color: needsPayment ? '#0369A1' : '#15803D', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 32, margin: '0 auto 16px' }}>
            {needsPayment ? '💳' : '✓'}
          </div>
          <h2 style={{ fontSize: 22, fontWeight: 700, color: '#0F172A', margin: '0 0 8px' }}>
            {needsPayment ? 'Đặt phòng thành công - Vui lòng thanh toán!' : 'Đặt phòng thành công!'}
          </h2>
          <p style={{ color: '#64748B', fontSize: 14, lineHeight: 1.6, margin: '0 0 24px' }}>
            {needsPayment ? (
              <>
                Yêu cầu đặt phòng của bạn đã được tạo. Vui lòng <strong>thanh toán phí phòng</strong> để
                đơn được chuyển đến <strong>Ban Quản lý KTX</strong> xét duyệt.
                Hạn thanh toán: <strong>{new Date(submitSuccess.paymentDeadline).toLocaleString('vi-VN')}</strong>.
              </>
            ) : (
              <>
                Yêu cầu đặt phòng của bạn đã được chuyển đến <strong>Ban Quản lý KTX</strong> để thẩm định và phê duyệt.
                Bạn sẽ nhận được thông báo ngay khi hồ sơ được duyệt.
              </>
            )}
          </p>

          <div style={{ background: '#F8FAFC', borderRadius: 10, padding: 16, textAlign: 'left', fontSize: 13, lineHeight: 1.8, marginBottom: 24 }}>
            <div><strong>Mã yêu cầu:</strong> #{submitSuccess.requestId}</div>
            <div><strong>Ký túc xá:</strong> {submitSuccess.dormName} — {submitSuccess.blockName}</div>
            <div><strong>Phòng & Giường:</strong> Phòng {submitSuccess.roomNumber} — Giường {submitSuccess.bedCode}</div>
            <div><strong>Học kỳ:</strong> {submitSuccess.termName}</div>
            {submitSuccess.termPrice && (
              <div><strong>Đơn giá:</strong> {submitSuccess.termPrice.toLocaleString('vi-VN')} VNĐ / kỳ</div>
            )}
            <div>
              <strong>Trạng thái:</strong>{' '}
              <span style={{ color: '#0369A1', fontWeight: 700 }}>
                {needsPayment ? 'Chờ thanh toán' : 'Đang chờ Ban Quản lý duyệt'}
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
            {needsPayment && (
              <button
                type="button"
                onClick={() =>
                  navigateToStudentPayment({
                    invoiceId: submitSuccess.invoiceId,
                    sourceType: 'Booking',
                    sourceId: submitSuccess.requestId,
                    tabFilter: 'RoomFee',
                    autoOpenQr: true,
                  })
                }
                style={{
                  padding: '10px 20px',
                  background: '#0369A1',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: 8,
                  fontWeight: 600,
                  fontSize: 14,
                  cursor: 'pointer',
                }}
              >
                Thanh toán ngay
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSubmitSuccess(null);
                loadEligibility();
              }}
              style={{
                padding: '10px 20px',
                background: '#F1F5F9',
                color: '#0F172A',
                border: '1px solid #CBD5E1',
                borderRadius: 8,
                fontWeight: 600,
                fontSize: 14,
                cursor: 'pointer',
              }}
            >
              Xem trạng thái
            </button>
            {onGoToRequests && (
              <button
                type="button"
                onClick={onGoToRequests}
                style={{
                  padding: '10px 20px',
                  background: '#0369A1',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: 8,
                  fontWeight: 600,
                  fontSize: 14,
                  cursor: 'pointer',
                }}
              >
                Đến danh sách đơn từ
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // MÀN HÌNH CHỌN PHÒNG (Wizard: Dorm -> Block -> Room -> Bed)
  return (
    <div className="booking-page-container">
      {popup}
      <div className="booking-header">
        <h1 className="booking-title"><span></span> Đăng ký chỗ ở KTX — {eligibility.nextTermName}</h1>
        <p className="booking-subtitle">
          Giới tính tài khoản: <strong style={{ color: '#0369A1' }}>{eligibility.studentGender === 'Female' ? 'Nữ' : 'Nam'}</strong>
          {' '}(Hệ thống chỉ hiển thị các Block và Phòng phù hợp theo giới tính của bạn)
        </p>
      </div>

      {(errorMsg || cascadeError) && (
        <div
          style={{
            background: '#FEF2F2',
            border: '1px solid #F87171',
            borderRadius: 8,
            padding: '12px 16px',
            color: '#991B1B',
            marginBottom: 20,
            fontSize: 14,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <span>{errorMsg || cascadeError}</span>
          <button
            type="button"
            onClick={() => {
              if (errorMsg) {
                void loadEligibility(true);
              } else {
                setCascadeError(null);
                setRetrySeed((s) => s + 1);
              }
            }}
            style={{
              padding: '6px 12px',
              backgroundColor: '#FFFFFF',
              color: '#991B1B',
              border: '1px solid #FCA5A5',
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

      <div className="booking-wizard-grid">
        {/* Main Wizard Form */}
        <div className="booking-wizard-main">
          {/* BƯỚC 1: CHỌN LOẠI PHÒNG & XEM GIÁ (ĐẦU TIÊN) */}
          <div className="wizard-step-section">
            <div className="wizard-step-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span className="wizard-step-num">1</span>
                <h3 className="wizard-step-title">
                  Chọn Loại phòng &amp; Giá phòng — {eligibility.nextTermName}
                </h3>
              </div>
              {selectedRoomType && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {collapsedSteps[1] && (
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#0369A1', backgroundColor: '#E0F2FE', padding: '3px 10px', borderRadius: 9999, border: '1px solid #7DD3FC' }}>
                      {selectedRoomType.roomTypeName}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => toggleStepCollapse(1)}
                    style={{
                      background: '#F1F5F9',
                      border: '1px solid #CBD5E1',
                      borderRadius: 6,
                      padding: '4px 10px',
                      fontSize: 12,
                      fontWeight: 600,
                      color: '#334155',
                      cursor: 'pointer',
                    }}
                  >
                    {collapsedSteps[1] ? 'Thay đổi' : 'Thu gọn'}
                  </button>
                </div>
              )}
            </div>
            {!collapsedSteps[1] && (roomTypePrices.length === 0 ? (
              <p style={{ color: '#475569', fontSize: 13 }}>Chưa có thông tin bảng giá cho học kỳ này.</p>
            ) : (
              <div className="room-type-price-grid">
                {roomTypePrices.map((rt) => {
                  const isSelected = selectedRoomTypeId === rt.roomTypeId;
                  const isSoldOut = rt.totalAvailableBeds != null && rt.totalAvailableBeds <= 0;
                  const hasPrice = rt.unitPrice != null && rt.unitPrice > 0;
                  const priceLabel = hasPrice
                    ? rt.maxUnitPrice != null && rt.maxUnitPrice !== rt.unitPrice
                      ? `${rt.unitPrice!.toLocaleString('vi-VN')} - ${rt.maxUnitPrice.toLocaleString('vi-VN')} VNĐ`
                      : `${rt.unitPrice!.toLocaleString('vi-VN')} VNĐ`
                    : 'Chưa thiết lập giá';

                  return (
                    <button
                      key={rt.roomTypeId}
                      type="button"
                      disabled={isSoldOut}
                      className={`room-type-price-card ${isSelected ? 'active' : ''}`}
                      onClick={() => handleSelectRoomType(rt.roomTypeId)}
                    >
                      <div className="room-type-price-name">{rt.roomTypeName}</div>
                      <div className="room-type-price-cap">
                        {rt.bedCapacity} giường / phòng
                        {rt.totalAvailableBeds != null && (
                          <span className={`room-type-avail ${isSoldOut ? 'soldout' : ''}`}>
                            {' · '}
                            {isSoldOut ? 'Hết chỗ' : `Còn ${rt.totalAvailableBeds} giường`}
                          </span>
                        )}
                      </div>
                      <div className={`room-type-price-amount ${hasPrice ? '' : 'unset'}`}>
                        {priceLabel}
                        {hasPrice && <span className="room-type-price-unit"> / kỳ</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          {/* BƯỚC 2: CHỌN TÒA (DORM) */}
          <div className="wizard-step-section">
            <div className="wizard-step-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span className="wizard-step-num">2</span>
                <h3 className="wizard-step-title">Chọn Ký túc xá (Dorm)</h3>
              </div>
              {selectedDorm && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {collapsedSteps[2] && (
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#0369A1', backgroundColor: '#E0F2FE', padding: '3px 10px', borderRadius: 9999, border: '1px solid #7DD3FC' }}>
                      {selectedDorm.dormName}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => toggleStepCollapse(2)}
                    style={{
                      background: '#F1F5F9',
                      border: '1px solid #CBD5E1',
                      borderRadius: 6,
                      padding: '4px 10px',
                      fontSize: 12,
                      fontWeight: 600,
                      color: '#334155',
                      cursor: 'pointer',
                    }}
                  >
                    {collapsedSteps[2] ? 'Thay đổi' : 'Thu gọn'}
                  </button>
                </div>
              )}
            </div>
            {!collapsedSteps[2] && (dorms.length === 0 ? (
              <p style={{ color: '#475569', fontSize: 13 }}>
                Hiện không có tòa nào còn giường trống thuộc loại phòng này.
              </p>
            ) : (
              <div className="booking-select-grid">
                {dorms.map((dorm) => (
                  <button
                    key={dorm.dormId}
                    type="button"
                    className={`booking-pill-btn ${selectedDormId === dorm.dormId ? 'active' : ''}`}
                    onClick={() => handleSelectDorm(dorm.dormId)}
                  >
                    <span className="booking-pill-name">{dorm.dormName}</span>
                    <span className="booking-pill-sub">
                      {dorm.totalAvailableBeds} giường trống
                      {dorm.termPrice != null && dorm.termPrice > 0
                        ? ` · ${dorm.termPrice.toLocaleString('vi-VN')} đ`
                        : ''}
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>

          {/* BƯỚC 3: CHỌN BLOCK */}
          <div className="wizard-step-section">
            <div className="wizard-step-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span className="wizard-step-num">3</span>
                <h3 className="wizard-step-title">
                  Chọn Block ({eligibility.studentGender === 'Female' ? 'Khu Nữ' : 'Khu Nam'})
                </h3>
              </div>
              {selectedBlock && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {collapsedSteps[3] && (
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#0369A1', backgroundColor: '#E0F2FE', padding: '3px 10px', borderRadius: 9999, border: '1px solid #7DD3FC' }}>
                      {selectedBlock.blockName}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => toggleStepCollapse(3)}
                    style={{
                      background: '#F1F5F9',
                      border: '1px solid #CBD5E1',
                      borderRadius: 6,
                      padding: '4px 10px',
                      fontSize: 12,
                      fontWeight: 600,
                      color: '#334155',
                      cursor: 'pointer',
                    }}
                  >
                    {collapsedSteps[3] ? 'Thay đổi' : 'Thu gọn'}
                  </button>
                </div>
              )}
            </div>
            {!collapsedSteps[3] && (blocks.length === 0 ? (
              <p style={{ color: '#475569', fontSize: 13 }}>Không có Block nào còn giường trống phù hợp trong tòa này.</p>
            ) : (
              <div className="booking-select-grid">
                {blocks.map((block) => (
                  <button
                    key={block.blockId}
                    type="button"
                    className={`booking-pill-btn ${selectedBlockId === block.blockId ? 'active' : ''}`}
                    onClick={() => handleSelectBlock(block.blockId)}
                  >
                    <span className="booking-pill-name">{block.blockName}</span>
                    <span className="booking-pill-sub">
                      {block.genderType === 'Female' ? 'Dành cho Nữ' : 'Dành cho Nam'} · {block.totalAvailableBeds} chỗ
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>

          {/* BƯỚC 4: CHỌN PHÒNG */}
          <div className="wizard-step-section">
            <div className="wizard-step-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span className="wizard-step-num">4</span>
                <h3 className="wizard-step-title">Chọn Phòng</h3>
              </div>
              {availableFloors.length > 1 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }} role="group" aria-label="Lọc phòng theo tầng">
                  <button
                    type="button"
                    onClick={() => setSelectedFloor('all')}
                    style={{
                      padding: '4px 10px',
                      borderRadius: 9999,
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                      border: selectedFloor === 'all' ? '1px solid #0369A1' : '1px solid #CBD5E1',
                      backgroundColor: selectedFloor === 'all' ? '#0369A1' : '#FFFFFF',
                      color: selectedFloor === 'all' ? '#FFFFFF' : '#334155',
                    }}
                  >
                    Tất cả tầng ({rooms.length})
                  </button>
                  {availableFloors.map((floor) => {
                    const isActiveFloor = selectedFloor === floor;
                    return (
                      <button
                        key={floor}
                        type="button"
                        onClick={() => setSelectedFloor(floor)}
                        style={{
                          padding: '4px 10px',
                          borderRadius: 9999,
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer',
                          border: isActiveFloor ? '1px solid #0369A1' : '1px solid #CBD5E1',
                          backgroundColor: isActiveFloor ? '#0369A1' : '#FFFFFF',
                          color: isActiveFloor ? '#FFFFFF' : '#334155',
                        }}
                      >
                        Tầng {floor}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            {filteredRooms.length === 0 ? (
              <p style={{ color: '#475569', fontSize: 13 }}>Chưa có phòng khả dụng phù hợp trong block này.</p>
            ) : (
              <div className="booking-select-grid">
                {filteredRooms.map((room) => (
                  <button
                    key={room.roomId}
                    type="button"
                    className={`booking-pill-btn ${selectedRoomId === room.roomId ? 'active' : ''}`}
                    onClick={() => handleSelectRoom(room.roomId)}
                  >
                    <span className="booking-pill-name">Phòng {room.roomNumber}</span>
                    <span className="booking-pill-sub">
                      {room.roomTypeName || `${room.bedCapacity} giường`} · Tầng {room.floorLevel || 1}
                    </span>
                    <span style={{ fontSize: 11, color: '#15803D', fontWeight: 600 }}>
                      Còn {room.freeBeds} giường
                      {room.termPrice != null && room.termPrice > 0
                        ? ` · ${room.termPrice.toLocaleString('vi-VN')} đ`
                        : ''}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* BƯỚC 5: CHỌN GIƯỜNG */}
          <div className="wizard-step-section">
            <div className="wizard-step-header">
              <span className="wizard-step-num">5</span>
              <h3 className="wizard-step-title">Chọn Giường</h3>
            </div>
            {beds.length === 0 ? (
              <p style={{ color: '#64748B', fontSize: 13 }}>Phòng này hiện đã hết giường trống.</p>
            ) : (
              <div className="bed-selection-grid">
                {beds.map((bed) => (
                  <button
                    key={bed.bedId}
                    type="button"
                    aria-pressed={selectedBedId === bed.bedId}
                    className={`bed-card-item ${selectedBedId === bed.bedId ? 'selected' : ''}`}
                    onClick={() => setSelectedBedId(bed.bedId)}
                  >
                    <div className="bed-icon"></div>
                    <div className="bed-code">Giường {bed.bedCode}</div>
                    <div className="bed-pos">{bed.positionInRoom || 'Vị trí tiêu chuẩn'}</div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* HIỂN THỊ GIÁ TIỀN PHÒNG / HỌC KỲ */}
          {selectedBed && (
            <div className="booking-price-banner">
              <div>
                <div className="booking-price-label">ĐƠN GIÁ LƯU TRÚ KỲ {eligibility.nextTermName?.toUpperCase()}</div>
                <div style={{ fontSize: 12, color: '#334155', marginTop: 2 }}>
                  Áp dụng cho Giường {selectedBed.bedCode} · Phòng {selectedRoom?.roomNumber}
                </div>
              </div>
              <div className="booking-price-value">
                {selectedBed.termPrice ? `${selectedBed.termPrice.toLocaleString('vi-VN')} VNĐ` : 'Chưa thiết lập giá'}
              </div>
            </div>
          )}

          {/* ĐỒNG Ý NỘI QUY */}
          <div className="regulations-check-container">
            <input
              type="checkbox"
              id="chkRegulations"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
            />
            <div className="regulations-check-label" style={{ cursor: 'default' }}>
              <label htmlFor="chkRegulations" style={{ cursor: 'pointer' }}>
                Tôi xác nhận đã đọc, hiểu rõ và cam kết chấp hành toàn bộ <strong>Nội quy &amp; Quy chế Ký túc xá Trường Đại học UDM</strong>. Tôi cam đoan thông tin đăng ký là hoàn toàn chính xác.
              </label>{' '}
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
                Xem nội quy &amp; quy trình đặt phòng
              </button>
            </div>
          </div>

          {/* NÚT ĐẶT PHÒNG NGAY */}
          <button
            type="button"
            className="btn-booking-submit"
            disabled={!selectedBedId || !agreed || submitting}
            onClick={handleSubmitBooking}
          >
            {submitting ? 'Đang xử lý...' : 'Đặt phòng ngay'}
          </button>
        </div>

        {/* Sidebar Summary */}
        <div className="booking-sidebar-summary">
          <h3 className="summary-title">Tóm tắt thông tin</h3>
          <div className="summary-row">
            <span>Sinh viên:</span>
            <strong>{activeUser?.fullName} ({activeUser?.code})</strong>
          </div>
          <div className="summary-row">
            <span>Giới tính:</span>
            <strong>{eligibility.studentGender === 'Female' ? 'Nữ' : 'Nam'}</strong>
          </div>
          <div className="summary-row">
            <span>Học kỳ:</span>
            <strong>{eligibility.nextTermName}</strong>
          </div>
          <div className="summary-row">
            <span>Loại phòng:</span>
            <strong>{selectedRoomType?.roomTypeName || selectedRoom?.roomTypeName || '—'}</strong>
          </div>
          <div className="summary-row">
            <span>Ký túc xá:</span>
            <strong>{selectedDorm?.dormName || '—'}</strong>
          </div>
          <div className="summary-row">
            <span>Block:</span>
            <strong>{selectedBlock?.blockName || '—'}</strong>
          </div>
          <div className="summary-row">
            <span>Phòng:</span>
            <strong>{selectedRoom ? `Phòng ${selectedRoom.roomNumber}` : '—'}</strong>
          </div>
          <div className="summary-row">
            <span>Giường chọn:</span>
            <strong style={{ color: '#0369A1' }}>{selectedBed?.bedCode || '—'}</strong>
          </div>

          <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <span style={{ fontSize: 13, color: '#475569', fontWeight: 600 }}>TỔNG CỘNG:</span>
            <span style={{ fontSize: 18, fontWeight: 800, color: '#0369A1' }}>
              {selectedBed?.termPrice ? `${selectedBed.termPrice.toLocaleString('vi-VN')} VNĐ` : '—'}
            </span>
          </div>

          <div style={{ marginTop: 16, background: '#F8FAFC', borderRadius: 8, padding: 12, fontSize: 12, color: '#475569', lineHeight: 1.5 }}>
            <em>Lưu ý: Sau khi nhấn <strong>Đặt phòng ngay</strong> và xác nhận, hệ thống sẽ tạo hóa đơn tiền phòng và chuyển sang bước thanh toán VietQR. Đơn chỉ được gửi tới Ban Quản lý xét duyệt sau khi bạn hoàn tất thanh toán đúng hạn.</em>
          </div>
        </div>
      </div>
      <DormRulesAndHelpModal
        isOpen={showRulesModal}
        initialTab="rules"
        onClose={() => setShowRulesModal(false)}
      />
    </div>
  );
};
