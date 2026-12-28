import React, { useState, useEffect, useCallback } from 'react';
import { SharedSidebar, type SidebarSection } from './SharedSidebar';
import { StudentViolationNoticesPage } from '../pages/Violations/StudentViolationNoticesPage';
import { StudentViolationHistoryPage } from '../pages/Violations/StudentViolationHistoryPage';
import { SubmitRequestPage } from '../pages/Requests/SubmitRequestPage';
import { StudentRequestListPage } from '../pages/Requests/StudentRequestListPage';
import { AnnouncementsPage } from '../pages/Announcements/AnnouncementsPage';
import { StudentCheckinRecordsPage } from '../pages/Checkin/StudentCheckinRecordsPage';
import { StudentResidencyHistoryPage } from '../pages/Residency/StudentResidencyHistoryPage';
import { StudentKeepingPage } from '../pages/Keeping/StudentKeepingPage';
import { ChoosePaidItemPage } from '../pages/Payment/ChoosePaidItemPage';
import { newsApi, violationApi, requestApi, bookingApi, paymentApi, type PaymentNavigationParams } from '../services/api';
import { BookingPage } from '../pages/Booking/BookingPage';
import { StudentEwUsagePage } from '../pages/Student/StudentEwUsagePage';
import type { NewsItem } from '../types/management';
import { useAuth } from '../contexts/AuthContext';
import { useRealtimeRefresh } from '../utils/useRealtimeRefresh';
import { isStudentTab, type StudentTab } from '../utils/notificationRouting';
import '../styles/management.css';

interface StudentPortalProps {
  onLogout?: () => void;
  onOpenAnnouncements?: () => void;
  activeTab?: StudentTab;
  onTabChange?: (tab: StudentTab) => void;
  impersonatedUser?: import('../contexts/AuthContext').UserInfo | null;
}

export const StudentPortal: React.FC<StudentPortalProps> = ({
  onLogout,
  activeTab: controlledActiveTab,
  onTabChange,
  impersonatedUser,
}) => {
  const { currentUser: authUser } = useAuth();
  const currentUser = impersonatedUser || authUser;
  const [internalTab, setInternalTab] = useState<StudentTab>('announcements');
  const activeTab = controlledActiveTab ?? internalTab;
  const setActiveTab = (tab: StudentTab) => {
    if (onTabChange) {
      onTabChange(tab);
    } else {
      setInternalTab(tab);
    }
  };
  const [newsList, setNewsList] = useState<NewsItem[]>([]);
  const [unreadViolationCount, setUnreadViolationCount] = useState<number>(0);
  const [unreadAnnouncementsCount, setUnreadAnnouncementsCount] = useState<number>(0);
  const [unreadRequestCount, setUnreadRequestCount] = useState<number>(0);
  const [isBookingOpen, setIsBookingOpen] = useState<boolean>(false);
  const [unpaidInvoiceCount, setUnpaidInvoiceCount] = useState<number>(0);
  const [overdueInvoiceCount, setOverdueInvoiceCount] = useState<number>(0);
  const [paymentNavParams, setPaymentNavParams] = useState<PaymentNavigationParams | null>(null);
  const [submitRequestInitialType, setSubmitRequestInitialType] = useState<'BedTransfer' | 'Checkout' | 'Complaint' | 'Others' | undefined>(undefined);

  // Nếu URL có query param ?invoiceId=... hoặc ?sourceType=...&sourceId=... hoặc sự kiện điều hướng thanh toán -> tự mở tab payment
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const search = new URLSearchParams(window.location.search);
    const invId = Number(search.get('invoiceId') || 0);
    const srcType = search.get('sourceType') || undefined;
    const srcId = Number(search.get('sourceId') || 0);
    const autoOpenQr = search.get('autoOpenQr') === '1';
    if (invId > 0 || (srcType && srcId > 0) || window.location.pathname.includes('/payment')) {
      setPaymentNavParams({
        invoiceId: invId > 0 ? invId : undefined,
        sourceType: srcType,
        sourceId: srcId > 0 ? srcId : undefined,
        autoOpenQr,
      });
      setActiveTab('payment');
    }

    const handleNavigatePayment = (e: Event) => {
      const custom = e as CustomEvent<PaymentNavigationParams>;
      setPaymentNavParams(custom.detail || null);
      setActiveTab('payment');
    };
    window.addEventListener('fud:navigate-payment', handleNavigatePayment);
    return () => window.removeEventListener('fud:navigate-payment', handleNavigatePayment);
  }, []);

  // Kiểm tra thời gian mở cổng đặt phòng (Booking)
  const checkBooking = useCallback(async () => {
    try {
      const elig = await bookingApi.getEligibility();
      setIsBookingOpen(elig.isBookingPeriodOpen);
    } catch {
      setIsBookingOpen(false);
    }
  }, []);

  useEffect(() => {
    if (!currentUser?.id) return;
    void checkBooking();
  }, [currentUser?.id, checkBooking]);

  // Tải danh sách thông báo tin tức KTX
  const loadNews = useCallback(async () => {
    try {
      const data = await newsApi.getPublished();
      const mapped = data.map((item: any) => ({
        ...item,
        status: 'Published' as const,
      }));
      setNewsList(mapped);

      // Kiểm tra xem có tin tức mới (chưa xem)
      const lastSeenNewsTime = Number(localStorage.getItem(`lastSeenNews_${currentUser?.id || 'guest'}`) || 0);
      if (data.length > 0) {
        const unreadNews = data.filter((item: any) => {
          const newsDate = new Date(item.createdTime || item.publishDate || 0).getTime();
          return !lastSeenNewsTime || newsDate > lastSeenNewsTime;
        });
        setUnreadAnnouncementsCount(unreadNews.length);
      } else {
        setUnreadAnnouncementsCount(0);
      }
    } catch (err) {
      console.error('Không thể tải tin tức:', err);
    }
  }, [currentUser?.id]);

  useEffect(() => {
    void loadNews();
  }, [loadNews]);

  const currentUserId = currentUser?.id;

  // Kiểm tra thông báo vi phạm mới, cập nhật đơn từ và hóa đơn cần thanh toán
  const checkBadges = useCallback(async () => {
    try {
      const [notices, requests, invoiceSummary] = await Promise.all([
        violationApi.getStudentNotices().catch(() => []),
        requestApi.getMyRequests().catch(() => []),
        paymentApi.getUnpaidInvoices().catch(() => null),
      ]);

      if (invoiceSummary) {
        const actionable = (invoiceSummary.items || []).filter(
          (i) => i.status === 'Unpaid' || i.status === 'Overdue' || i.status === 'Processing'
        ).length;
        setUnpaidInvoiceCount(actionable);
        setOverdueInvoiceCount(invoiceSummary.overdueCount || 0);
      }

      // Thông báo vi phạm: Có biên bản vi phạm mới (Recorded) và chưa đọc
      const lastSeenNoticeTime = localStorage.getItem(`lastSeenNotice_${currentUserId || 'guest'}`);
      const unhandledNotices = notices.filter((n: any) => {
        if (n.status !== 'Recorded') return false;
        const time = new Date(n.createdTime || n.occurrenceTime || 0).getTime();
        return !lastSeenNoticeTime || time > Number(lastSeenNoticeTime);
      });
      setUnreadViolationCount(unhandledNotices.length);

      // Đơn từ: Đếm đơn đang chờ xét duyệt (Pending) hoặc đơn đã duyệt/từ chối chưa xem chi tiết
      const lastSeenReqTime = Number(localStorage.getItem(`lastSeenReq_${currentUserId || 'guest'}`) || 0);
      const pendingOrUnread = requests.filter((r: any) => {
        if (r.status === 'Pending') return true;
        if (r.status === 'Approved' || r.status === 'Rejected') {
          const time = new Date(r.processedTime || r.createdTime).getTime();
          return !lastSeenReqTime || time > lastSeenReqTime;
        }
        return false;
      });
      setUnreadRequestCount(pendingOrUnread.length);
    } catch (err) {
      console.error('Lỗi khi kiểm tra thông báo sidebar:', err);
    }
  }, [currentUserId]);

  useEffect(() => {
    if (!currentUser?.id) return;
    void checkBadges();
  }, [currentUser?.id, activeTab, checkBadges]);

  useRealtimeRefresh(
    ['Violation', 'Request', 'Invoice', 'Booking', 'Keeping'],
    checkBadges,
    { enabled: Boolean(currentUser?.id), fallbackPollingMs: 30000 }
  );

  useRealtimeRefresh(['News'], loadNews, {
    enabled: Boolean(currentUser?.id),
    refreshOnReconnect: false,
  });

  useEffect(() => {
    const onBadgesUpdated = () => { void checkBadges(); };
    window.addEventListener('fud:badges-updated', onBadgesUpdated);
    return () => window.removeEventListener('fud:badges-updated', onBadgesUpdated);
  }, [checkBadges]);

  const handleTabSelect = (tabId: string) => {
    if (isStudentTab(tabId)) {
      setActiveTab(tabId);
    }
    if (tabId === 'announcements') {
      setUnreadAnnouncementsCount(0);
      localStorage.setItem(`lastSeenNews_${currentUser?.id || 'guest'}`, Date.now().toString());
    } else if (tabId === 'request-list') {
      setUnreadRequestCount(0);
      localStorage.setItem(`lastSeenReq_${currentUser?.id || 'guest'}`, Date.now().toString());
    } else if (tabId === 'notices') {
      setUnreadViolationCount(0);
      localStorage.setItem(`lastSeenNotice_${currentUser?.id || 'guest'}`, Date.now().toString());
    }
  };

  // Menu bên trái dành cho Sinh viên
  const sidebarSections: SidebarSection[] = [
    {
      label: 'THÔNG BÁO & TIN TỨC',
      items: [
        { id: 'announcements', name: 'Bảng tin KTX', badgeCount: unreadAnnouncementsCount },
      ],
    },
    {
      label: 'HỒ SƠ CÁ NHÂN',
      items: [
        { id: 'profile', name: 'Thông tin sinh viên' },
      ],
    },
    {
      label: 'NỘI TRÚ & PHÒNG Ở',
      items: [
        { id: 'keeping', name: 'Giữ phòng kỳ tiếp' },
        { id: 'booking', name: 'Đặt phòng KTX', showBadgeDot: isBookingOpen },
        {
          id: 'payment',
          name: 'Thanh toán hóa đơn',
          badgeCount: unpaidInvoiceCount,
          pill:
            overdueInvoiceCount > 0
              ? { count: overdueInvoiceCount, label: 'quá hạn', color: '#EF4444' }
              : unpaidInvoiceCount > 0
              ? { count: unpaidInvoiceCount, label: 'chờ trả', color: '#F59E0B' }
              : undefined,
        },
        { id: 'residency-history', name: 'Lịch sử lưu trú' },
        { id: 'checkin-records', name: 'Biên bản nhận phòng' },
        { id: 'student-ew', name: 'Điện nước & Định mức' },
      ],
    },
    {
      label: 'ĐƠN TỪ & YÊU CẦU',
      items: [
        { id: 'request-list', name: 'Danh sách đơn từ', badgeCount: unreadRequestCount },
        { id: 'submit-request', name: 'Gửi đơn yêu cầu' },
      ],
    },
    {
      label: 'KỶ LUẬT & NỘI QUY',
      items: [
        { id: 'notices', name: 'Thông báo vi phạm', badgeCount: unreadViolationCount },
        { id: 'history', name: 'Lịch sử vi phạm' },
      ],
    },
  ];

  return (
    <div className="manager-shell" style={{ display: 'flex', width: '100%', minHeight: 'calc(100vh - 64px)' }}>
      {/* Sidebar */}
      <SharedSidebar
        roleBadge="STUDENT"
        roleBadgeColor={{ bg: '#C2410C', text: '#FFFFFF' }}
        title="Cổng Sinh Viên"
        subText={currentUser?.fullName || 'Sinh viên KTX'}
        sections={sidebarSections}
        activeId={activeTab}
        onSelect={handleTabSelect}
        onLogout={onLogout}
      />

      {/* Main Content Area */}
      <main className="manager-content" style={{ flex: 1, backgroundColor: '#FFF1F2', overflowY: 'auto' }}>
        {currentUser?.accountStatus === 'Suspended' && (
          <div
            style={{
              margin: '20px 32px 0',
              padding: '16px 20px',
              backgroundColor: '#FEF2F2',
              border: '1px solid #F87171',
              borderRadius: '10px',
              color: '#991B1B',
              display: 'flex',
              alignItems: 'center',
              gap: '14px',
            }}
          >
            <span style={{ fontSize: '24px' }}></span>
            <div>
              <div style={{ fontWeight: 700, fontSize: '15px', marginBottom: '2px' }}>
                Tài khoản đang trong diện ĐÌNH CHỈ NỘI TRÚ
              </div>
              <div style={{ fontSize: '13px', lineHeight: 1.5 }}>
                {currentUser?.suspensionReason || 'Bạn đã bị đình chỉ nội trú do vi phạm quy chế KTX.'}{' '}
                <strong>Hệ thống đã khóa quyền Book phòng, giữ phòng và toàn bộ chức năng gửi đơn yêu cầu (Request).</strong> Chỉ khi Ban Quản lý mở lại tài khoản bạn mới có thể thực hiện thao tác.
              </div>
            </div>
          </div>
        )}

        {activeTab === 'booking' && (
          <BookingPage onGoToRequests={() => setActiveTab('request-list')} />
        )}

        {activeTab === 'notices' && (
          <StudentViolationNoticesPage
            onGoToAppeal={() => {
              setSubmitRequestInitialType('Complaint');
              setActiveTab('submit-request');
            }}
          />
        )}

        {activeTab === 'history' && <StudentViolationHistoryPage />}

        {activeTab === 'request-list' && (
          <StudentRequestListPage
            onGoToSubmit={() => {
              setSubmitRequestInitialType(undefined);
              setActiveTab('submit-request');
            }}
          />
        )}

        {activeTab === 'submit-request' && (
          <SubmitRequestPage
            initialRequestType={submitRequestInitialType}
            onSubmitted={() => {
              setSubmitRequestInitialType(undefined);
              setActiveTab('request-list');
            }}
          />
        )}

        {activeTab === 'keeping' && <StudentKeepingPage />}

        {activeTab === 'payment' && (
          <ChoosePaidItemPage
            navigationParams={paymentNavParams}
            onClearNavigationParams={() => setPaymentNavParams(null)}
            onGoToResidencyHistory={() => setActiveTab('residency-history')}
            onGoToRequests={() => setActiveTab('request-list')}
            onGoToBooking={() => setActiveTab('booking')}
            onGoToKeeping={() => setActiveTab('keeping')}
            onInvoicesUpdated={() => {
              void checkBadges();
            }}
          />
        )}

        {activeTab === 'residency-history' && (
          <StudentResidencyHistoryPage
            onOpenCheckinRecords={() => setActiveTab('checkin-records')}
            onBackToProfile={() => setActiveTab('profile')}
          />
        )}

        {activeTab === 'checkin-records' && (
          <StudentCheckinRecordsPage onBackToProfile={() => setActiveTab('profile')} />
        )}

        {activeTab === 'student-ew' && <StudentEwUsagePage />}

        {/* Xem trực tiếp Bảng tin Thông báo ngay bên trong StudentPortal */}
        {activeTab === 'announcements' && (
          <AnnouncementsPage
            newsList={newsList}
            onBackToHome={() => setActiveTab('profile')}
          />
        )}

        {activeTab === 'profile' && (
          <div style={{ padding: '24px 32px' }}>
            <div style={{ marginBottom: 20 }}>
              <h1 style={{ fontSize: '24px', fontWeight: 700, margin: '0 0 6px', color: '#0F172A' }}>
                Hồ sơ sinh viên
              </h1>
              <p style={{ color: '#64748B', fontSize: '13px', margin: 0 }}>
                Thông tin sinh viên nội trú ký túc xá Đại học FPT
              </p>
            </div>

            <div
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: '12px',
                border: '1px solid #E2E8F0',
                padding: '24px',
                maxWidth: '700px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: 20 }}>
                <div
                  style={{
                    width: '60px',
                    height: '60px',
                    borderRadius: '50%',
                    backgroundColor: '#FFF7ED',
                    color: '#EA580C',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: 'inset 0 0 0 1px #FDBA74',
                  }}
                >
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
                    <path d="M6 12v5c3 3 9 3 12 0v-5" />
                  </svg>
                </div>
                <div>
                  <h2 style={{ fontSize: '20px', fontWeight: 700, margin: '0 0 4px', color: '#0F172A' }}>
                    {currentUser?.fullName || 'Sinh viên KTX'}
                  </h2>
                  <span
                    style={{
                      display: 'inline-block',
                      padding: '3px 10px',
                      borderRadius: '9999px',
                      backgroundColor: '#FFF7ED',
                      color: '#C2410C',
                      fontSize: '11px',
                      fontWeight: 700,
                    }}
                  >
                    SINH VIÊN NỘI TRÚ
                  </span>
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '12px',
                  backgroundColor: '#F8FAFC',
                  padding: '16px',
                  borderRadius: '10px',
                  fontSize: '13px',
                  lineHeight: 1.8,
                  marginBottom: 20,
                }}
              >
                <div><strong>Mã sinh viên (MSSV):</strong> {currentUser?.code || 'SE...'}</div>
                <div><strong>Email FPT:</strong> {currentUser?.email || '—'}</div>
                <div><strong>Họ và tên:</strong> {currentUser?.fullName || '—'}</div>
                <div><strong>Vai trò hệ thống:</strong> Sinh viên (Student)</div>
              </div>

              {isBookingOpen && (
                <div
                  style={{
                    marginBottom: 20,
                    padding: '16px 20px',
                    backgroundColor: '#FFF7ED',
                    border: '1.5px solid #F97316',
                    borderRadius: '10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '15px', color: '#9A3412', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span>🛏️</span> Cổng Đặt phòng KTX đang mở!
                    </div>
                    <div style={{ fontSize: '13px', color: '#C2410C', marginTop: 2 }}>
                      Đang trong thời gian đăng ký chỗ ở Ký túc xá cho học kỳ mới.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('booking')}
                    style={{
                      padding: '10px 20px',
                      backgroundColor: '#EA580C',
                      color: '#FFFFFF',
                      border: 'none',
                      borderRadius: '8px',
                      fontSize: '14px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      boxShadow: '0 2px 8px rgba(234, 88, 12, 0.35)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <span>🛏️</span> Booking now
                  </button>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <button
                  type="button"
                  onClick={() => handleTabSelect('notices')}
                  style={{
                    padding: '12px 16px',
                    backgroundColor: '#EA580C',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  Xem Thông báo vi phạm
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('history')}
                  style={{
                    padding: '12px 16px',
                    backgroundColor: '#F1F5F9',
                    color: '#0F172A',
                    border: '1px solid #CBD5E1',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  Xem Lịch sử vi phạm
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginTop: 12 }}>
                <button
                  type="button"
                  onClick={() => setActiveTab('booking')}
                  style={{
                    padding: '12px 16px',
                    backgroundColor: isBookingOpen ? '#EA580C' : '#FFF7ED',
                    color: isBookingOpen ? '#FFFFFF' : '#C2410C',
                    border: isBookingOpen ? 'none' : '1px solid #FDBA74',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                  }}
                >
                  <span>🛏️</span> {isBookingOpen ? 'Booking now (Đang mở)' : 'Đặt phòng KTX'}
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('residency-history')}
                  style={{
                    padding: '12px 16px',
                    backgroundColor: '#FFF7ED',
                    color: '#C2410C',
                    border: '1px solid #FDBA74',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                  }}
                >
                  <span>🏠</span> Xem Lịch sử lưu trú
                </button>
              </div>

              <div style={{ marginTop: 12 }}>
                <button
                  type="button"
                  onClick={() => setActiveTab('checkin-records')}
                  style={{
                    width: '100%',
                    padding: '12px 16px',
                    backgroundColor: '#FFF7ED',
                    color: '#C2410C',
                    border: '1px solid #FDBA74',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                  }}
                >
                  <span>📋</span> Xem Biên bản nhận phòng
                </button>
              </div>

              <div style={{ marginTop: 12 }}>
                <button
                  type="button"
                  onClick={() => setActiveTab('payment')}
                  style={{
                    width: '100%',
                    padding: '12px 16px',
                    backgroundColor: overdueInvoiceCount > 0 ? '#FEF2F2' : '#FFF7ED',
                    color: overdueInvoiceCount > 0 ? '#B91C1C' : '#C2410C',
                    border: `1px solid ${overdueInvoiceCount > 0 ? '#FCA5A5' : '#FDBA74'}`,
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                  }}
                >
                  <span>💳</span> Thanh toán hóa đơn & Công nợ KTX
                  {unpaidInvoiceCount > 0 ? ` (${unpaidInvoiceCount} hóa đơn)` : ''}
                </button>
              </div>

              <div style={{ marginTop: 12 }}>
                <button
                  type="button"
                  onClick={() => setActiveTab('student-ew')}
                  style={{
                    width: '100%',
                    padding: '12px 16px',
                    backgroundColor: '#EFF6FF',
                    color: '#1D4ED8',
                    border: '1px solid #BFDBFE',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                  }}
                >
                  <span></span> Xem Điện nước & Phí phụ trội
                </button>
              </div>

              <div style={{ marginTop: 12 }}>
                <button
                  type="button"
                  onClick={() => setActiveTab('announcements')}
                  style={{
                    width: '100%',
                    padding: '10px 16px',
                    backgroundColor: '#FFFFFF',
                    color: '#475569',
                    border: '1px solid #CBD5E1',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Xem bảng tin thông báo KTX
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

