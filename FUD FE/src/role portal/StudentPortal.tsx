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
import {
  newsApi,
  violationApi,
  requestApi,
  bookingApi,
  keepingApi,
  residencyApi,
  paymentApi,
  type PaymentNavigationParams,
  type KeepingEligibility,
  type ResidencyHistoryItem,
} from '../services/api';
import { BookingPage } from '../pages/Booking/BookingPage';
import { StudentEwUsagePage } from '../pages/Student/StudentEwUsagePage';
import type { NewsItem } from '../types/management';
import { useAuth } from '../contexts/AuthContext';
import { useRealtimeRefresh } from '../utils/useRealtimeRefresh';
import { isStudentTab, type StudentTab } from '../utils/notificationRouting';
import { DormRulesAndHelpModal } from '../components/DormRulesAndHelpModal';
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
  const [internalTab, setInternalTab] = useState<StudentTab>('profile');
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
  const [keepingSummary, setKeepingSummary] = useState<KeepingEligibility | null>(null);
  const [currentStayItem, setCurrentStayItem] = useState<ResidencyHistoryItem | null>(null);
  const [unpaidInvoiceCount, setUnpaidInvoiceCount] = useState<number>(0);
  const [overdueInvoiceCount, setOverdueInvoiceCount] = useState<number>(0);
  const [totalOutstandingAmount, setTotalOutstandingAmount] = useState<number>(0);
  const [paymentNavParams, setPaymentNavParams] = useState<PaymentNavigationParams | null>(null);
  const [submitRequestInitialType, setSubmitRequestInitialType] = useState<'BedTransfer' | 'Checkout' | 'Complaint' | 'Others' | undefined>(undefined);
  const [portalSyncError, setPortalSyncError] = useState<string | null>(null);
  const [helpModalOpen, setHelpModalOpen] = useState<boolean>(false);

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

  // Kiểm tra cổng đặt phòng, giữ phòng và lưu trú hiện tại cho màn Tổng quan
  const checkBooking = useCallback(async () => {
    const [bookingRes, keepingRes, residencyRes] = await Promise.allSettled([
      bookingApi.getEligibility(),
      keepingApi.getEligibility(),
      residencyApi.getMyHistory(),
    ]);

    if (bookingRes.status === 'fulfilled') {
      setIsBookingOpen(bookingRes.value.isBookingPeriodOpen);
    } else {
      setIsBookingOpen(false);
    }

    if (keepingRes.status === 'fulfilled') {
      setKeepingSummary(keepingRes.value);
    } else {
      setKeepingSummary(null);
    }

    if (residencyRes.status === 'fulfilled' && Array.isArray(residencyRes.value)) {
      const activeOrReserved =
        residencyRes.value.find((r) => r.status === 'Active' || r.status === 'Reserved') ||
        residencyRes.value[0] ||
        null;
      setCurrentStayItem(activeOrReserved);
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
      setPortalSyncError(null);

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
      setPortalSyncError('Không thể đồng bộ bản tin KTX. Vui lòng thử lại.');
    }
  }, [currentUser?.id]);

  useEffect(() => {
    void loadNews();
  }, [loadNews]);

  const currentUserId = currentUser?.id;

  // Kiểm tra thông báo vi phạm mới, cập nhật đơn từ và hóa đơn cần thanh toán
  const checkBadges = useCallback(async () => {
    try {
      const [noticesRes, requestsRes, invoiceRes] = await Promise.allSettled([
        violationApi.getStudentNotices(),
        requestApi.getMyRequests(),
        paymentApi.getUnpaidInvoices(),
      ]);

      const anyFailed =
        noticesRes.status === 'rejected' ||
        requestsRes.status === 'rejected' ||
        invoiceRes.status === 'rejected';
      setPortalSyncError(
        anyFailed ? 'Một số dữ liệu thông báo hoặc công nợ chưa đồng bộ được. Vui lòng thử lại.' : null
      );

      if (invoiceRes.status === 'fulfilled' && invoiceRes.value) {
        const invoiceSummary = invoiceRes.value;
        const actionable = (invoiceSummary.items || []).filter(
          (i) => i.status === 'Unpaid' || i.status === 'Overdue' || i.status === 'Processing'
        ).length;
        setUnpaidInvoiceCount(actionable);
        setOverdueInvoiceCount(invoiceSummary.overdueCount || 0);
        setTotalOutstandingAmount(invoiceSummary.totalOutstanding || 0);
      }

      if (noticesRes.status === 'fulfilled') {
        const notices = noticesRes.value;
        // Thông báo vi phạm: Có biên bản vi phạm mới (Recorded) và chưa đọc
        const lastSeenNoticeTime = localStorage.getItem(`lastSeenNotice_${currentUserId || 'guest'}`);
        const unhandledNotices = notices.filter((n: any) => {
          if (n.status !== 'Recorded') return false;
          const time = new Date(n.createdTime || n.occurrenceTime || 0).getTime();
          return !lastSeenNoticeTime || time > Number(lastSeenNoticeTime);
        });
        setUnreadViolationCount(unhandledNotices.length);
      }

      if (requestsRes.status === 'fulfilled') {
        const requests = requestsRes.value;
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
      }
    } catch (err) {
      console.error('Lỗi khi kiểm tra thông báo sidebar:', err);
      setPortalSyncError('Không thể kiểm tra trạng thái thông báo và hóa đơn.');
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

  const markAnnouncementsViewed = useCallback(() => {
    setUnreadAnnouncementsCount(0);
    localStorage.setItem(`lastSeenNews_${currentUser?.id || 'guest'}`, Date.now().toString());
  }, [currentUser?.id]);

  const markRequestsViewed = useCallback(() => {
    localStorage.setItem(`lastSeenReq_${currentUser?.id || 'guest'}`, Date.now().toString());
    void checkBadges();
  }, [currentUser?.id, checkBadges]);

  const markNoticesViewed = useCallback(() => {
    setUnreadViolationCount(0);
    localStorage.setItem(`lastSeenNotice_${currentUser?.id || 'guest'}`, Date.now().toString());
  }, [currentUser?.id]);

  const handleTabSelect = (tabId: string) => {
    if (isStudentTab(tabId)) {
      setActiveTab(tabId);
    }
  };

  // Menu bên trái dành cho Sinh viên (4 nhóm, mỗi nhóm ≤ 4 mục)
  const sidebarSections: SidebarSection[] = [
    {
      label: 'TỔNG QUAN & TIN TỨC',
      items: [
        {
          id: 'profile',
          name: 'Tổng quan & Hồ sơ',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
          ),
        },
        {
          id: 'announcements',
          name: 'Bảng tin KTX',
          badgeCount: unreadAnnouncementsCount,
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
          ),
        },
      ],
    },
    {
      label: 'PHÒNG Ở & CƯ TRÚ',
      items: [
        {
          id: 'keeping',
          name: 'Giữ phòng kỳ tiếp',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
          ),
        },
        {
          id: 'booking',
          name: 'Đặt phòng KTX',
          showBadgeDot: isBookingOpen,
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 4v16" />
              <path d="M2 8h18a2 2 0 0 1 2 2v10" />
              <path d="M2 17h20" />
              <path d="M6 8v9" />
            </svg>
          ),
        },
        {
          id: 'residency-history',
          name: 'Lịch sử lưu trú',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
              <polyline points="9 22 9 12 15 12 15 22" />
            </svg>
          ),
        },
        {
          id: 'checkin-records',
          name: 'Biên bản',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <polyline points="9 15 11 17 15 13" />
            </svg>
          ),
        },
      ],
    },
    {
      label: 'TÀI CHÍNH & ĐIỆN NƯỚC',
      items: [
        {
          id: 'payment',
          name: 'Thanh toán hóa đơn',
          pill:
            overdueInvoiceCount > 0
              ? { count: overdueInvoiceCount, label: 'quá hạn', color: '#B91C1C', textColor: '#FFFFFF' }
              : unpaidInvoiceCount > 0
              ? { count: unpaidInvoiceCount, label: 'chờ trả', color: '#F59E0B', textColor: '#0F172A' }
              : undefined,
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="1" y="4" width="22" height="16" rx="2" ry="2" />
              <line x1="1" y1="10" x2="23" y2="10" />
            </svg>
          ),
        },
        {
          id: 'student-ew',
          name: 'Điện nước & Định mức',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
            </svg>
          ),
        },
      ],
    },
    {
      label: 'ĐƠN TỪ & KỶ LUẬT',
      items: [
        {
          id: 'request-list',
          name: 'Danh sách đơn từ',
          badgeCount: unreadRequestCount,
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <line x1="8" y1="6" x2="21" y2="6" />
              <line x1="8" y1="12" x2="21" y2="12" />
              <line x1="8" y1="18" x2="21" y2="18" />
              <line x1="3" y1="6" x2="3.01" y2="6" />
              <line x1="3" y1="12" x2="3.01" y2="12" />
              <line x1="3" y1="18" x2="3.01" y2="18" />
            </svg>
          ),
        },
        {
          id: 'submit-request',
          name: 'Gửi đơn yêu cầu',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
            </svg>
          ),
        },
        {
          id: 'notices',
          name: 'Thông báo vi phạm',
          badgeCount: unreadViolationCount,
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          ),
        },
        {
          id: 'history',
          name: 'Lịch sử vi phạm',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
          ),
        },
      ],
    },
  ];

  return (
    <div className="manager-shell" style={{ display: 'flex', width: '100%', minHeight: 'calc(100vh - var(--app-header-height, 65px))' }}>
      {/* Sidebar */}
      <SharedSidebar
        roleBadge="SINH VIÊN"
        roleBadgeColor={{ bg: '#C2410C', text: '#FFFFFF' }}
        title="Cổng Sinh Viên"
        subText={currentUser?.fullName || 'Sinh viên KTX'}
        sections={sidebarSections}
        activeId={activeTab}
        onSelect={handleTabSelect}
        onLogout={onLogout}
        footerContent={
          <button
            type="button"
            onClick={() => setHelpModalOpen(true)}
            style={{
              width: '100%',
              padding: '10px 12px',
              borderRadius: '8px',
              border: '1px solid #334155',
              backgroundColor: '#1E293B',
              color: '#F8FAFC',
              fontSize: '13px',
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
            Trợ giúp &amp; Nội quy KTX
          </button>
        }
      />

      {/* Main Content Area */}
      <main className="manager-content" style={{ flex: 1, backgroundColor: '#F8FAFC', overflowY: 'auto' }}>
        {portalSyncError && (
          <div
            role="status"
            style={{
              margin: '16px 32px 0',
              padding: '10px 16px',
              backgroundColor: '#FEF2F2',
              border: '1px solid #FCA5A5',
              borderRadius: '8px',
              color: '#991B1B',
              fontSize: '13px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
            }}
          >
            <span>{portalSyncError}</span>
            <button
              type="button"
              onClick={() => {
                void loadNews();
                void checkBadges();
              }}
              style={{
                padding: '5px 12px',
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
              alignItems: 'flex-start',
              gap: '14px',
              flexWrap: 'wrap',
            }}
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              style={{ flexShrink: 0, marginTop: 2 }}
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <div style={{ flex: 1, minWidth: 220 }}>
              <div style={{ fontWeight: 700, fontSize: '15px', marginBottom: '2px' }}>
                Tài khoản đang trong diện ĐÌNH CHỈ NỘI TRÚ
              </div>
              <div style={{ fontSize: '13px', lineHeight: 1.5 }}>
                {currentUser?.suspensionReason || 'Bạn đã bị đình chỉ nội trú do vi phạm quy chế KTX.'}{' '}
                <strong>Hệ thống đã khóa quyền đặt phòng, giữ phòng và toàn bộ chức năng gửi đơn yêu cầu (Request).</strong>{' '}
                Vui lòng liên hệ trực tiếp Văn phòng Ban Quản lý KTX để được hướng dẫn xử lý và mở lại tài khoản.
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
                {activeTab !== 'notices' && (
                  <button
                    type="button"
                    onClick={() => handleTabSelect('notices')}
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
                    Xem thông báo vi phạm
                  </button>
                )}
                {activeTab !== 'history' && (
                  <button
                    type="button"
                    onClick={() => handleTabSelect('history')}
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
                    Xem lịch sử vi phạm
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'booking' && (
          <BookingPage onGoToRequests={() => setActiveTab('request-list')} />
        )}

        {activeTab === 'notices' && (
          <StudentViolationNoticesPage
            unreadCount={unreadViolationCount}
            onMarkViewed={markNoticesViewed}
            onGoToAppeal={() => {
              setSubmitRequestInitialType('Complaint');
              handleTabSelect('submit-request');
            }}
          />
        )}

        {activeTab === 'history' && <StudentViolationHistoryPage />}

        {activeTab === 'request-list' && (
          <StudentRequestListPage
            unreadCount={unreadRequestCount}
            onMarkViewed={markRequestsViewed}
            onGoToSubmit={() => {
              setSubmitRequestInitialType(undefined);
              handleTabSelect('submit-request');
            }}
          />
        )}

        {activeTab === 'submit-request' && (
          <SubmitRequestPage
            initialRequestType={submitRequestInitialType}
            onSubmitted={() => {
              setSubmitRequestInitialType(undefined);
              handleTabSelect('request-list');
            }}
          />
        )}

        {activeTab === 'keeping' && <StudentKeepingPage />}

        {activeTab === 'payment' && (
          <ChoosePaidItemPage
            navigationParams={paymentNavParams}
            onClearNavigationParams={() => setPaymentNavParams(null)}
            onGoToResidencyHistory={() => handleTabSelect('residency-history')}
            onGoToRequests={() => handleTabSelect('request-list')}
            onInvoicesUpdated={() => {
              void checkBadges();
            }}
          />
        )}

        {activeTab === 'residency-history' && (
          <StudentResidencyHistoryPage
            onOpenCheckinRecords={() => handleTabSelect('checkin-records')}
            onBackToProfile={() => handleTabSelect('profile')}
          />
        )}

        {activeTab === 'checkin-records' && (
          <StudentCheckinRecordsPage onBackToProfile={() => handleTabSelect('profile')} />
        )}

        {activeTab === 'student-ew' && <StudentEwUsagePage />}

        {/* Xem trực tiếp Bảng tin Thông báo ngay bên trong StudentPortal */}
        {activeTab === 'announcements' && (
          <AnnouncementsPage
            newsList={newsList}
            unreadCount={unreadAnnouncementsCount}
            onMarkViewed={markAnnouncementsViewed}
            onBackToHome={() => handleTabSelect('profile')}
          />
        )}

        {activeTab === 'profile' && (
          <div style={{ padding: '24px 32px', maxWidth: '1120px' }}>
            <div style={{ marginBottom: 20 }}>
              <h1 style={{ fontSize: '24px', fontWeight: 700, margin: '0 0 6px', color: '#0F172A' }}>
                Tổng quan &amp; Hồ sơ sinh viên
              </h1>
              <p style={{ color: '#475569', fontSize: '13px', margin: 0 }}>
                Theo dõi chỗ ở nội trú, công nợ, đơn từ và thông tin sinh viên tại Ký túc xá Đại học FPT
              </p>
            </div>

            {/* Khối thông tin định danh sinh viên */}
            <div
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: '12px',
                border: '1px solid #E2E8F0',
                padding: '20px 24px',
                marginBottom: 16,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '16px', paddingBottom: 16, borderBottom: '1px solid #F1F5F9', flexWrap: 'wrap' }}>
                <div
                  style={{
                    width: '54px',
                    height: '54px',
                    borderRadius: '50%',
                    backgroundColor: '#FFF7ED',
                    color: '#C2410C',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '1px solid #FDBA74',
                    flexShrink: 0,
                  }}
                >
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
                    <path d="M6 12v5c3 3 9 3 12 0v-5" />
                  </svg>
                </div>
                <div style={{ flex: 1, minWidth: 200 }}>
                  <h2 style={{ fontSize: '19px', fontWeight: 700, margin: '0 0 4px', color: '#0F172A' }}>
                    {currentUser?.fullName || 'Sinh viên KTX'}
                  </h2>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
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
                    <span
                      style={{
                        display: 'inline-block',
                        padding: '3px 10px',
                        borderRadius: '9999px',
                        backgroundColor: currentUser?.accountStatus === 'Suspended' ? '#FEE2E2' : '#DCFCE7',
                        color: currentUser?.accountStatus === 'Suspended' ? '#B91C1C' : '#15803D',
                        fontSize: '11px',
                        fontWeight: 700,
                      }}
                    >
                      {currentUser?.accountStatus === 'Suspended' ? 'Đình chỉ nội trú' : 'Đang hoạt động'}
                    </span>
                  </div>
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: '10px 20px',
                  paddingTop: 14,
                  fontSize: '13px',
                  color: '#334155',
                  lineHeight: 1.6,
                }}
              >
                <div><strong>Mã sinh viên (MSSV):</strong> {currentUser?.code || 'SE...'}</div>
                <div><strong>Email FPT:</strong> {currentUser?.email || '—'}</div>
                <div><strong>Họ và tên:</strong> {currentUser?.fullName || '—'}</div>
                <div><strong>Vai trò hệ thống:</strong> Sinh viên</div>
              </div>
            </div>

            {/* Lưới 4 thẻ trạng thái theo ngữ cảnh */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                gap: '16px',
              }}
            >
              {/* Thẻ 1: Chỗ ở nội trú & Đăng ký phòng */}
              <section
                style={{
                  backgroundColor: '#FFFFFF',
                  borderRadius: '12px',
                  border: isBookingOpen || keepingSummary?.eligible ? '1.5px solid #FDBA74' : '1px solid #E2E8F0',
                  padding: '20px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 14,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                    <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#0F172A' }}>
                      Chỗ ở &amp; Đăng ký phòng
                    </h3>
                    {(isBookingOpen || keepingSummary?.eligible) && (
                      <span style={{ padding: '2px 8px', borderRadius: '9999px', backgroundColor: '#FFF7ED', color: '#C2410C', fontSize: '11px', fontWeight: 700 }}>
                        Đang mở cổng
                      </span>
                    )}
                  </div>

                  {keepingSummary?.currentStay ? (
                    <div style={{ fontSize: '13px', color: '#334155', lineHeight: 1.65 }}>
                      <div>
                        <strong>Phòng {keepingSummary.currentStay.roomNumber}</strong> · Giường {keepingSummary.currentStay.bedCode}
                      </div>
                      <div style={{ color: '#475569' }}>
                        {keepingSummary.currentStay.dormName} — {keepingSummary.currentStay.blockName}
                      </div>
                      <div style={{ color: '#475569' }}>Học kỳ: {keepingSummary.currentStay.currentTerm}</div>
                    </div>
                  ) : currentStayItem ? (
                    <div style={{ fontSize: '13px', color: '#334155', lineHeight: 1.65 }}>
                      <div>
                        <strong>Phòng {currentStayItem.roomNumber}</strong> · Giường {currentStayItem.bedCode}
                      </div>
                      <div style={{ color: '#475569' }}>
                        {currentStayItem.dormName} — {currentStayItem.blockName || currentStayItem.blockCode}
                      </div>
                      <div style={{ color: '#475569' }}>
                        {currentStayItem.termName} ({currentStayItem.status === 'Active' ? 'Đang lưu trú' : currentStayItem.status === 'Reserved' ? 'Đã giữ chỗ' : 'Lưu trú gần nhất'})
                      </div>
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: '13px', color: '#475569', lineHeight: 1.6 }}>
                      {isBookingOpen
                        ? 'Cổng đăng ký chỗ ở KTX học kỳ mới đang mở.'
                        : 'Bạn chưa có đợt lưu trú đang hoạt động trong kỳ này.'}
                    </p>
                  )}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {keepingSummary?.eligible ? (
                    <button
                      type="button"
                      onClick={() => handleTabSelect('keeping')}
                      style={{
                        flex: '1 1 auto',
                        padding: '9px 14px',
                        backgroundColor: '#C2410C',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '8px',
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Giữ phòng kỳ tiếp
                    </button>
                  ) : isBookingOpen ? (
                    <button
                      type="button"
                      onClick={() => handleTabSelect('booking')}
                      style={{
                        flex: '1 1 auto',
                        padding: '9px 14px',
                        backgroundColor: '#C2410C',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '8px',
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Đặt phòng ngay
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => handleTabSelect('residency-history')}
                    style={{
                      flex: '1 1 auto',
                      padding: '9px 14px',
                      backgroundColor: '#F1F5F9',
                      color: '#0F172A',
                      border: '1px solid #CBD5E1',
                      borderRadius: '8px',
                      fontSize: '13px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Lịch sử lưu trú
                  </button>
                </div>
              </section>

              {/* Thẻ 2: Hóa đơn & Công nợ */}
              <section
                style={{
                  backgroundColor: '#FFFFFF',
                  borderRadius: '12px',
                  border: overdueInvoiceCount > 0 ? '1.5px solid #FCA5A5' : unpaidInvoiceCount > 0 ? '1.5px solid #FDBA74' : '1px solid #E2E8F0',
                  padding: '20px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 14,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                    <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#0F172A' }}>
                      Hóa đơn &amp; Điện nước
                    </h3>
                    {overdueInvoiceCount > 0 ? (
                      <span style={{ padding: '2px 8px', borderRadius: '9999px', backgroundColor: '#FEE2E2', color: '#B91C1C', fontSize: '11px', fontWeight: 700 }}>
                        {overdueInvoiceCount} quá hạn
                      </span>
                    ) : unpaidInvoiceCount > 0 ? (
                      <span style={{ padding: '2px 8px', borderRadius: '9999px', backgroundColor: '#FEF3C7', color: '#92400E', fontSize: '11px', fontWeight: 700 }}>
                        {unpaidInvoiceCount} chờ trả
                      </span>
                    ) : (
                      <span style={{ padding: '2px 8px', borderRadius: '9999px', backgroundColor: '#DCFCE7', color: '#15803D', fontSize: '11px', fontWeight: 700 }}>
                        Đã hoàn tất
                      </span>
                    )}
                  </div>

                  {unpaidInvoiceCount > 0 ? (
                    <div style={{ fontSize: '13px', color: '#334155', lineHeight: 1.65 }}>
                      <div>
                        Tổng công nợ:{' '}
                        <strong style={{ color: overdueInvoiceCount > 0 ? '#B91C1C' : '#C2410C', fontSize: '16px' }}>
                          {totalOutstandingAmount.toLocaleString('vi-VN')} VNĐ
                        </strong>
                      </div>
                      <div style={{ color: '#475569' }}>
                        {overdueInvoiceCount > 0
                          ? 'Có hóa đơn quá hạn cần thanh toán sớm để tránh khóa đặt/giữ phòng.'
                          : `Bạn đang có ${unpaidInvoiceCount} hóa đơn chờ thanh toán qua VietQR.`}
                      </div>
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: '13px', color: '#475569', lineHeight: 1.6 }}>
                      Hiện tại bạn không có hóa đơn hoặc công nợ quá hạn nào cần thanh toán.
                    </p>
                  )}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {unpaidInvoiceCount > 0 && (
                    <button
                      type="button"
                      onClick={() => handleTabSelect('payment')}
                      style={{
                        flex: '1 1 auto',
                        padding: '9px 14px',
                        backgroundColor: overdueInvoiceCount > 0 ? '#B91C1C' : '#C2410C',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '8px',
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Thanh toán ngay ({unpaidInvoiceCount})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleTabSelect('student-ew')}
                    style={{
                      flex: '1 1 auto',
                      padding: '9px 14px',
                      backgroundColor: '#F1F5F9',
                      color: '#0F172A',
                      border: '1px solid #CBD5E1',
                      borderRadius: '8px',
                      fontSize: '13px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Điện nước &amp; Định mức
                  </button>
                </div>
              </section>

              {/* Thẻ 3: Đơn từ & Kỷ luật */}
              <section
                style={{
                  backgroundColor: '#FFFFFF',
                  borderRadius: '12px',
                  border: unreadViolationCount > 0 ? '1.5px solid #FCA5A5' : '1px solid #E2E8F0',
                  padding: '20px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 14,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                    <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#0F172A' }}>
                      Đơn từ &amp; Kỷ luật
                    </h3>
                    {unreadViolationCount > 0 && (
                      <span style={{ padding: '2px 8px', borderRadius: '9999px', backgroundColor: '#FEE2E2', color: '#B91C1C', fontSize: '11px', fontWeight: 700 }}>
                        {unreadViolationCount} biên bản mới
                      </span>
                    )}
                  </div>

                  <div style={{ fontSize: '13px', color: '#475569', lineHeight: 1.65 }}>
                    <div>
                      Thông báo vi phạm mới:{' '}
                      <strong style={{ color: unreadViolationCount > 0 ? '#B91C1C' : '#0F172A' }}>
                        {unreadViolationCount}
                      </strong>
                    </div>
                    <div>
                      Đơn chờ duyệt / cập nhật:{' '}
                      <strong style={{ color: unreadRequestCount > 0 ? '#C2410C' : '#0F172A' }}>
                        {unreadRequestCount}
                      </strong>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {unreadViolationCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => handleTabSelect('notices')}
                      style={{
                        flex: '1 1 auto',
                        padding: '9px 14px',
                        backgroundColor: '#B91C1C',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '8px',
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Xem thông báo vi phạm
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleTabSelect('submit-request')}
                      style={{
                        flex: '1 1 auto',
                        padding: '9px 14px',
                        backgroundColor: '#F1F5F9',
                        color: '#0F172A',
                        border: '1px solid #CBD5E1',
                        borderRadius: '8px',
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Gửi đơn yêu cầu
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleTabSelect('request-list')}
                    style={{
                      flex: '1 1 auto',
                      padding: '9px 14px',
                      backgroundColor: '#F1F5F9',
                      color: '#0F172A',
                      border: '1px solid #CBD5E1',
                      borderRadius: '8px',
                      fontSize: '13px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Danh sách đơn từ
                  </button>
                </div>
              </section>

              {/* Thẻ 4: Bảng tin KTX mới nhất */}
              <section
                style={{
                  backgroundColor: '#FFFFFF',
                  borderRadius: '12px',
                  border: '1px solid #E2E8F0',
                  padding: '20px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 14,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                    <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#0F172A' }}>
                      Bảng tin KTX
                    </h3>
                    {unreadAnnouncementsCount > 0 && (
                      <span style={{ padding: '2px 8px', borderRadius: '9999px', backgroundColor: '#FFF7ED', color: '#C2410C', fontSize: '11px', fontWeight: 700 }}>
                        {unreadAnnouncementsCount} tin mới
                      </span>
                    )}
                  </div>

                  {newsList.length > 0 ? (
                    <ul style={{ margin: 0, paddingLeft: 18, fontSize: '13px', color: '#334155', lineHeight: 1.6 }}>
                      {newsList.slice(0, 2).map((n) => (
                        <li key={n.id} style={{ marginBottom: 4 }}>
                          {n.title}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p style={{ margin: 0, fontSize: '13px', color: '#475569', lineHeight: 1.6 }}>
                      Chưa có thông báo mới từ Ban Quản lý ký túc xá.
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleTabSelect('announcements')}
                  style={{
                    width: '100%',
                    padding: '9px 14px',
                    backgroundColor: '#F1F5F9',
                    color: '#0F172A',
                    border: '1px solid #CBD5E1',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Mở Bảng tin KTX
                </button>
              </section>
            </div>
          </div>
        )}
      </main>
      <DormRulesAndHelpModal
        isOpen={helpModalOpen}
        initialTab="rules"
        onClose={() => setHelpModalOpen(false)}
      />
    </div>
  );
};

