import React, { useState, useEffect, useCallback } from 'react';
import { SharedSidebar, type SidebarSection } from './SharedSidebar';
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
import { ChangeStudentSignatureModal } from '../components/ChangeStudentSignatureModal';
import { usePopup } from '../components/PopupDialog';
import '../styles/management.css';

interface StudentPortalProps {
  onLogout?: () => void;
  onOpenAnnouncements?: () => void;
  activeTab?: StudentTab;
  onTabChange?: (tab: StudentTab) => void;
  impersonatedUser?: import('../contexts/AuthContext').UserInfo | null;
}

export const StudentPortal: React.FC<StudentPortalProps> = ({
  activeTab: controlledActiveTab,
  onTabChange,
  impersonatedUser,
}) => {
  const { currentUser: authUser, isImpersonating, updateCurrentUserSignatureState } = useAuth();
  const currentUser = impersonatedUser || authUser;
  const isImpersonatedView = Boolean(impersonatedUser) || isImpersonating;
  const { showAlert, popup } = usePopup();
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
  const [submitRequestInitialType, setSubmitRequestInitialType] = useState<'BedTransfer' | 'Checkout' | 'Others' | undefined>(undefined);
  const [helpModalOpen, setHelpModalOpen] = useState<boolean>(false);
  const [signatureModalOpen, setSignatureModalOpen] = useState<boolean>(false);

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
    window.addEventListener('UDM:navigate-payment', handleNavigatePayment);
    return () => window.removeEventListener('UDM:navigate-payment', handleNavigatePayment);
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
      const [noticesRes, requestsRes, invoiceRes] = await Promise.allSettled([
        violationApi.getStudentNotices(),
        requestApi.getMyRequests(),
        paymentApi.getUnpaidInvoices(),
      ]);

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
    window.addEventListener('UDM:badges-updated', onBadgesUpdated);
    return () => window.removeEventListener('UDM:badges-updated', onBadgesUpdated);
  }, [checkBadges]);

  const markAnnouncementsViewed = useCallback(() => {
    setUnreadAnnouncementsCount(0);
    localStorage.setItem(`lastSeenNews_${currentUser?.id || 'guest'}`, Date.now().toString());
  }, [currentUser?.id]);

  const markRequestsViewed = useCallback(() => {
    localStorage.setItem(`lastSeenReq_${currentUser?.id || 'guest'}`, Date.now().toString());
    void checkBadges();
  }, [currentUser?.id, checkBadges]);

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
          id: 'history',
          name: 'Lịch sử vi phạm',
          badgeCount: unreadViolationCount,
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
        roleBadgeColor={{ bg: '#0369A1', text: '#FFFFFF' }}
        title="Cổng Sinh Viên"
        subText={currentUser?.fullName || 'Sinh viên KTX'}
        sections={sidebarSections}
        activeId={activeTab}
        onSelect={handleTabSelect}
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
      <main className="manager-content" style={{ flex: 1, backgroundColor: '#F0F9FF', overflowY: 'auto' }}>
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
                <strong>Hệ thống đã khóa quyền đặt phòng, giữ phòng và chuyển giường (Bed Transfer).</strong>{' '}
                Vui lòng liên hệ trực tiếp Văn phòng Ban Quản lý KTX để được hướng dẫn xử lý và mở lại tài khoản.
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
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
            onGoToBooking={() => handleTabSelect('booking')}
            onGoToKeeping={() => handleTabSelect('keeping')}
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
          <div style={{ padding: '24px 32px', maxWidth: '1120px', margin: '0 auto' }}>
            <div style={{ marginBottom: 20 }}>
              <h1 style={{ fontSize: '24px', fontWeight: 700, margin: '0 0 6px', color: '#0F172A' }}>
                Tổng quan &amp; Hồ sơ sinh viên
              </h1>
              <p style={{ color: '#475569', fontSize: '13px', margin: 0 }}>
                Thông tin sinh viên nội trú ký túc xá Đại học UDM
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
                    backgroundColor: '#F0F9FF',
                    color: '#0369A1',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '1px solid #7DD3FC',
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
                  <span
                    style={{
                      display: 'inline-block',
                      padding: '3px 10px',
                      borderRadius: '9999px',
                      backgroundColor: '#E0F2FE',
                      color: '#0369A1',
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
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))',
                  gap: '10px 28px',
                  paddingTop: 14,
                  fontSize: '13px',
                  color: '#334155',
                  lineHeight: 1.6,
                }}
              >
                <div><strong>Mã sinh viên (MSSV):</strong> {currentUser?.code || 'SE...'}</div>
                <div><strong>Họ và tên:</strong> {currentUser?.fullName || '—'}</div>
                <div><strong>Email UDM:</strong> {currentUser?.email || '—'}</div>
                <div><strong>Vai trò hệ thống:</strong> Sinh viên</div>
              </div>

              {/* Khối mã xác nhận biên bản */}
              {(() => {
                const hasPassword = currentUser?.hasPassword !== false;
                const isDefaultSig = Boolean(currentUser?.isUsingDefaultSignature);
                const warningBadge = !hasPassword
                  ? { bg: '#FEE2E2', color: '#B91C1C', label: 'Chưa thiết lập' }
                  : isDefaultSig
                    ? { bg: '#FEF3C7', color: '#92400E', label: 'Đang dùng mặc định' }
                    : null;

                return (
                  <div
                    style={{
                      marginTop: 16,
                      paddingTop: 14,
                      borderTop: '1px solid #F1F5F9',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 14,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ flex: '1 1 320px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                        <strong style={{ fontSize: '13.5px', color: '#0F172A' }}>
                          Mã xác nhận biên bản:
                        </strong>
                        {warningBadge && (
                          <span
                            style={{
                              padding: '2px 9px',
                              borderRadius: '9999px',
                              backgroundColor: warningBadge.bg,
                              color: warningBadge.color,
                              fontSize: '11px',
                              fontWeight: 700,
                            }}
                          >
                            {warningBadge.label}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '12.5px', color: '#475569', lineHeight: 1.55 }}>
                        {isDefaultSig
                          ? 'Bạn đang sử dụng mã xác nhận mặc định. Khuyến nghị đổi sang mã xác nhận cá nhân để bảo mật khi xác nhận Nhận phòng, Chuyển giường và Trả phòng.'
                          : !hasPassword
                            ? 'Tài khoản chưa có mã xác nhận. Hãy thiết lập để xác nhận các biên bản bàn giao với Đội Bảo vệ.'
                            : 'Dùng để xác nhận biên bản Nhận phòng, Chuyển giường và Trả phòng trực tiếp với Đội Bảo vệ.'}
                      </div>
                    </div>

                    {isImpersonatedView ? (
                      <span
                        style={{
                          padding: '7px 12px',
                          borderRadius: '8px',
                          backgroundColor: '#F1F5F9',
                          color: '#64748B',
                          fontSize: '12px',
                          fontWeight: 600,
                        }}
                      >
                        Không đổi được khi đang hỗ trợ
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSignatureModalOpen(true)}
                        style={{
                          padding: '9px 16px',
                          borderRadius: '8px',
                          border: isDefaultSig || !hasPassword ? 'none' : '1px solid #0369A1',
                          backgroundColor: isDefaultSig || !hasPassword ? '#0369A1' : '#FFFFFF',
                          color: isDefaultSig || !hasPassword ? '#FFFFFF' : '#0369A1',
                          fontSize: '13px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {hasPassword ? 'Đổi mã xác nhận' : 'Thiết lập mã xác nhận'}
                      </button>
                    )}
                  </div>
                );
              })()}
            </div>

            {isBookingOpen && (
              <div
                style={{
                  marginBottom: 16,
                  padding: '16px 20px',
                  backgroundColor: '#F0F9FF',
                  border: '1.5px solid #0369A1',
                  borderRadius: '12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: '15px', color: '#0369A1', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span aria-hidden="true">🛏️</span> Cổng Đặt phòng KTX đang mở!
                  </div>
                  <div style={{ fontSize: '13px', color: '#0369A1', marginTop: 2 }}>
                    Đang trong thời gian đăng ký chỗ ở Ký túc xá cho học kỳ mới.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleTabSelect(keepingSummary?.eligible ? 'keeping' : 'booking')}
                  style={{
                    padding: '9px 16px',
                    backgroundColor: '#0369A1',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {keepingSummary?.eligible ? 'Giữ phòng kỳ tiếp' : 'Đặt phòng ngay'}
                </button>
              </div>
            )}

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))',
                gap: 16,
              }}
            >
              {/* Thẻ 1: Chỗ ở & Lưu trú hiện tại */}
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
                      Chỗ ở &amp; Lưu trú hiện tại
                    </h3>
                    {keepingSummary?.currentStay || currentStayItem ? (
                      <span style={{ padding: '2px 8px', borderRadius: '9999px', backgroundColor: '#DCFCE7', color: '#15803D', fontSize: '11px', fontWeight: 700 }}>
                        Đang cư trú
                      </span>
                    ) : (
                      <span style={{ padding: '2px 8px', borderRadius: '9999px', backgroundColor: '#F1F5F9', color: '#475569', fontSize: '11px', fontWeight: 700 }}>
                        Chưa có phòng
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
                        ? 'Bạn chưa có phòng trong kỳ này. Cổng đăng ký KTX đang mở.'
                        : 'Bạn chưa có đợt lưu trú đang hoạt động trong kỳ này.'}
                    </p>
                  )}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {(() => {
                    const hasCurrentStay = Boolean(
                      keepingSummary?.currentStay ||
                      (currentStayItem &&
                        (currentStayItem.status === 'Active' || currentStayItem.status === 'Reserved'))
                    );
                    const isKeepingPeriodOpen = Boolean(
                      keepingSummary?.eligible ||
                      (keepingSummary?.period != null &&
                        keepingSummary.reasonCode !== 'PERIOD_NOT_OPEN' &&
                        keepingSummary.reasonCode !== 'NOT_RESIDENT')
                    );

                    if (!hasCurrentStay) {
                      return (
                        <button
                          type="button"
                          onClick={() => handleTabSelect('booking')}
                          style={{
                            flex: '1 1 auto',
                            padding: '9px 14px',
                            backgroundColor: '#0369A1',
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
                      );
                    }

                    return (
                      <button
                        type="button"
                        disabled={!isKeepingPeriodOpen}
                        title={
                          isKeepingPeriodOpen
                            ? 'Mở trang giữ phòng học kỳ kế tiếp'
                            : 'Chưa tới đợt giữ phòng kỳ tiếp theo'
                        }
                        onClick={() => handleTabSelect('keeping')}
                        style={{
                          flex: '1 1 auto',
                          padding: '9px 14px',
                          backgroundColor: isKeepingPeriodOpen ? '#0369A1' : '#E2E8F0',
                          color: isKeepingPeriodOpen ? '#FFFFFF' : '#475569',
                          border: isKeepingPeriodOpen ? 'none' : '1px solid #CBD5E1',
                          borderRadius: '8px',
                          fontSize: '13px',
                          fontWeight: 600,
                          cursor: isKeepingPeriodOpen ? 'pointer' : 'not-allowed',
                        }}
                      >
                        Giữ phòng kỳ tiếp theo
                      </button>
                    );
                  })()}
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
                  border: overdueInvoiceCount > 0 ? '1.5px solid #FCA5A5' : unpaidInvoiceCount > 0 ? '1.5px solid #7DD3FC' : '1px solid #E2E8F0',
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
                        <strong style={{ color: overdueInvoiceCount > 0 ? '#B91C1C' : '#0369A1', fontSize: '16px' }}>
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
                        backgroundColor: overdueInvoiceCount > 0 ? '#B91C1C' : '#0369A1',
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
                      <strong style={{ color: unreadRequestCount > 0 ? '#0369A1' : '#0F172A' }}>
                        {unreadRequestCount}
                      </strong>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {unreadViolationCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => handleTabSelect('history')}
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
                      Xem lịch sử vi phạm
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
                      <span style={{ padding: '2px 8px', borderRadius: '9999px', backgroundColor: '#E0F2FE', color: '#0369A1', fontSize: '11px', fontWeight: 700 }}>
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
                    backgroundColor: '#0369A1',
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
      <ChangeStudentSignatureModal
        isOpen={signatureModalOpen && !isImpersonatedView}
        hasPassword={currentUser?.hasPassword !== false}
        isUsingDefaultSignature={Boolean(currentUser?.isUsingDefaultSignature)}
        onClose={() => setSignatureModalOpen(false)}
        onSuccess={(result) => {
          setSignatureModalOpen(false);
          updateCurrentUserSignatureState(result);
          void showAlert(
            'Mã xác nhận biên bản của bạn đã được cập nhật thành công.',
            { title: 'Đổi mã xác nhận thành công', variant: 'success' }
          );
        }}
      />
      {popup}
    </div>
  );
};

