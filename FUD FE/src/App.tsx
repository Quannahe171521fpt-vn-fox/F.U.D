import { useCallback, useEffect, useRef, useState } from 'react';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { LoginModal } from './components/LoginModal';
import { NotificationDetailModal } from './components/NotificationDetailModal';
import {
  NotificationToast,
  type ToastNotificationPayload,
} from './components/NotificationToast';
import { AdminPortal } from './role portal/AdminPortal';
import { GuardPortal } from './role portal/GuardPortal';
import { StudentPortal } from './role portal/StudentPortal';
import { useAuth } from './contexts/AuthContext';
import type { UserInfo } from './contexts/AuthContext';
import { clearSessionStorage } from './services/sessionManager';
// Pages split into dedicated folders
import { HomePage } from './pages/Homepage/HomePage';
import { ManagerPortal } from './role portal/ManagerPortal';
import { AnnouncementsPage } from './pages/Announcements/AnnouncementsPage';
import { NotificationsPage } from './pages/Notifications/NotificationsPage';
import { ImpersonationBanner } from './components/ImpersonationBanner';

import {
  newsApi,
  navigateToStudentPayment,
  notificationApi,
  type NotificationItem,
} from './services/api';
import {
  connectNotificationRealtime,
  disconnectNotificationRealtime,
  subscribeNotificationRealtime,
} from './services/notificationRealtime';
import { useRealtimeRefresh } from './utils/useRealtimeRefresh';
import type { NewsItem } from './types/management';
import {
  isGuardTab,
  isManagerTab,
  isStudentTab,
  resolveNotificationTarget,
  type AppView,
  type GuardTab,
  type ManagerTab,
  type StudentTab,
} from './utils/notificationRouting';

import './styles/dormitory.css';
import './styles/management.css';
import './styles/responsive.css';

function getDefaultViewForRole(role: UserInfo['primaryRole']): AppView {
  if (role === 'Admin') return 'admin';
  if (role === 'Guard') return 'guard';
  if (role === 'Manager') return 'management';
  return 'student';
}

function getDefaultPortalTabs(): { guard: GuardTab; management: ManagerTab; student: StudentTab } {
  const savedGuardTab = typeof localStorage !== 'undefined' ? localStorage.getItem('fud_guardTab') : null;
  const savedManagerTab = typeof localStorage !== 'undefined' ? localStorage.getItem('fud_managerTab') : null;
  const savedStudentTab = typeof localStorage !== 'undefined' ? localStorage.getItem('fud_studentTab') : null;
  return {
    guard: savedGuardTab && isGuardTab(savedGuardTab) ? savedGuardTab : 'checkin',
    management: savedManagerTab && isManagerTab(savedManagerTab) ? savedManagerTab : 'terms',
    student: savedStudentTab && isStudentTab(savedStudentTab) ? savedStudentTab : 'profile',
  };
}

export function App() {
  const {
    currentUser,
    isLoading,
    logout: authLogout,
    sessionMessage,
    clearSessionMessage,
    impersonation,
    isImpersonating,
    stopImpersonation,
  } = useAuth();

  const [isLoginOpen, setIsLoginOpen] = useState(false);

  const userRole: 'guest' | 'student' | 'manager' = !currentUser
    ? 'guest'
    : currentUser.primaryRole === 'Student'
      ? 'student'
      : 'manager';
  // Main views: home, announcements, management (Ban Quản lý), admin (Quản trị viên), guard (Đội Bảo vệ), student (Sinh viên), notifications (Tất cả thông báo)
  const [currentView, setCurrentView] = useState<AppView>('home');
  const [previousView, setPreviousView] = useState<AppView | null>(null);
  const [bellSyncKey, setBellSyncKey] = useState(0);
  const [pageSyncKey, setPageSyncKey] = useState(0);
  const [activeToast, setActiveToast] = useState<ToastNotificationPayload | null>(null);
  const [toastSelectedItem, setToastSelectedItem] = useState<NotificationItem | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState('room-4');
  const [portalTabs, setPortalTabs] = useState(getDefaultPortalTabs);
  const stickyChromeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = stickyChromeRef.current;
    if (!el || typeof document === 'undefined') return;
    const syncHeaderHeight = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      if (h > 0) {
        document.documentElement.style.setProperty('--app-header-height', `${h}px`);
      }
    };
    syncHeaderHeight();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(syncHeaderHeight);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', syncHeaderHeight);
    return () => window.removeEventListener('resize', syncHeaderHeight);
  }, [isImpersonating, currentUser]);

  const effectiveNotificationRole: UserInfo['primaryRole'] | undefined = isImpersonating
    ? 'Student'
    : currentUser?.primaryRole;
  const canUseNotificationRealtime = Boolean(
    !isLoading &&
      currentUser?.id &&
      effectiveNotificationRole &&
      effectiveNotificationRole !== 'Admin'
  );
  const realtimeSessionKey = canUseNotificationRealtime
    ? isImpersonating && impersonation?.student?.id
      ? `imp:${impersonation.student.id}:${impersonation.token.slice(-12)}`
      : `std:${currentUser!.id}`
    : null;

  useEffect(() => {
    if (!realtimeSessionKey) {
      void disconnectNotificationRealtime();
      return;
    }

    void connectNotificationRealtime(realtimeSessionKey);
    return () => {
      void disconnectNotificationRealtime();
    };
  }, [realtimeSessionKey]);

  useEffect(() => {
    if (!canUseNotificationRealtime) return;

    return subscribeNotificationRealtime({
      onReceiveNotification: (item) => {
        setActiveToast({
          id: `item-${item.id}-${Date.now()}`,
          item,
          title: item.title,
          content: item.content,
          referenceType: item.referenceType,
        });
      },
      onNotificationsChanged: (summary) => {
        setActiveToast({
          id: `bulk-${Date.now()}`,
          title: summary.title,
          content: summary.content,
          referenceType: summary.referenceType,
        });
      },
    });
  }, [canUseNotificationRealtime]);

  const resetPortalTabs = () => {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('fud_guardTab');
      localStorage.removeItem('fud_managerTab');
      localStorage.removeItem('fud_studentTab');
    }
    setPortalTabs({
      guard: 'checkin',
      management: 'terms',
      student: 'profile',
    });
  };

  // Published news list for student Announcements page from Database
  const [publicNews, setPublicNews] = useState<NewsItem[]>([]);

  const fetchPublicNews = useCallback(async () => {
    try {
      const data = await newsApi.getPublished();
      if (data && data.length > 0) {
        const mapped: NewsItem[] = data.map((n: any) => ({
          id: n.id,
          title: n.title,
          content: n.content,
          status: 'Published',
          publishedDate: n.publishedTime
            ? new Date(n.publishedTime).toLocaleDateString('vi-VN')
            : null,
          attachments: n.attachments?.map((a: any) => ({
            name: a.fileName || 'Tài liệu đính kèm',
            size: a.fileSize || '1.0 MB',
            type: a.fileType || 'pdf',
          })) || [],
        }));
        setPublicNews(mapped);
      }
    } catch (e) {
      console.warn('Could not load public news from API, using fallback data', e);
    }
  }, []);

  useEffect(() => {
    void fetchPublicNews();
  }, [currentView, fetchPublicNews]);

  useRealtimeRefresh(['News'], fetchPublicNews, {
    enabled: canUseNotificationRealtime,
  });

  useEffect(() => {
    if (isLoading) return; // QUAN TRỌNG: Giữ nguyên view và role trong lúc AuthContext đang xác thực phiên khi vừa F5

    if (currentUser) {
      const role = currentUser.primaryRole;
      if (role === 'Admin') {
        setCurrentView(prev => (prev !== 'admin' ? 'admin' : prev));
      } else if (role === 'Guard') {
        setCurrentView(prev => (prev !== 'guard' && prev !== 'notifications' ? 'guard' : prev));
      } else if (role === 'Manager') {
        if (!isImpersonating) {
          setCurrentView(prev => (prev !== 'management' && prev !== 'notifications' ? 'management' : prev));
        }
      } else {
        setCurrentView(prev => (prev !== 'student' && prev !== 'notifications' ? 'student' : prev));
      }
    } else {
      setCurrentView(prev => (prev !== 'home' && prev !== 'announcements' ? 'home' : prev));
    }
  }, [currentUser, isLoading, isImpersonating]);

  useEffect(() => {
    const onSessionExpired = () => {
      setCurrentView('home');
      setPreviousView(null);
      resetPortalTabs();
    };
    window.addEventListener('UDM:session-expired', onSessionExpired);
    return () => window.removeEventListener('UDM:session-expired', onSessionExpired);
  }, []);

  const scrollToSection = (sectionId: string) => {
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleSelectRoom = (roomId: string) => {
    setSelectedRoomId(roomId);
    scrollToSection('registration-guide');
  };

  const handleLoginSuccess = (user: UserInfo) => {
    clearSessionMessage();
    resetPortalTabs();
    setPreviousView(null);
    // Điều hướng trực tiếp theo role ngay khi login thành công
    setCurrentView(getDefaultViewForRole(user.primaryRole));
  };

  const handleExitImpersonation = () => {
    stopImpersonation();
    setCurrentView('management');
    setPortalTabs((prev) => ({ ...prev, management: 'impersonate', student: 'profile' }));
  };

  useEffect(() => {
    if (isImpersonating) {
      setPortalTabs((prev) => ({ ...prev, student: 'profile' }));
    }
  }, [isImpersonating]);

  const handleLogout = async () => {
    if (isImpersonating) {
      handleExitImpersonation();
      return;
    }
    await authLogout();
    setCurrentView('home');
    setPreviousView(null);
    clearSessionStorage();
    resetPortalTabs();
  };

  const handleNavigateFromNotification = (item: NotificationItem) => {
    if (!currentUser || !effectiveNotificationRole) return;
    const target = resolveNotificationTarget(effectiveNotificationRole, item.referenceType);
    if (!target) return;

    setPreviousView(null);
    if (target.role === 'Guard') {
      setCurrentView('guard');
      setPortalTabs((prev) => ({ ...prev, guard: target.tabId }));
    } else if (target.role === 'Manager') {
      setCurrentView('management');
      setPortalTabs((prev) => ({ ...prev, management: target.tabId }));
    } else {
      if (target.tabId === 'payment') {
        const refInvoiceId = Number(item.referenceId || 0);
        if (refInvoiceId > 0) {
          navigateToStudentPayment({ invoiceId: refInvoiceId });
        }
      }
      setCurrentView('student');
      if (typeof localStorage !== 'undefined' && !isImpersonating) {
        localStorage.setItem('fud_studentTab', target.tabId);
      }
      setPortalTabs((prev) => ({ ...prev, student: target.tabId }));
    }
  };

  const handleOpenAllNotifications = useCallback(() => {
    if (!currentUser || effectiveNotificationRole === 'Admin') return;
    setPreviousView((prev) => (currentView !== 'notifications' ? currentView : prev));
    setCurrentView('notifications');
  }, [currentUser, effectiveNotificationRole, currentView]);

  const handleDismissToast = useCallback(() => {
    setActiveToast(null);
  }, []);

  const handleCloseToastModal = useCallback(() => {
    setToastSelectedItem(null);
  }, []);

  const handleOpenToast = useCallback(
    async (toast: ToastNotificationPayload) => {
      setActiveToast(null);

      if (!toast.item) {
        handleOpenAllNotifications();
        return;
      }

      const item = toast.item;
      setToastSelectedItem(item);

      if (item.readFlag || item.id <= 0) return;

      try {
        const res = await notificationApi.markAsRead(item.id);
        setToastSelectedItem((prev) =>
          prev && prev.id === item.id
            ? { ...prev, readFlag: res.readFlag, readTime: res.readTime ?? prev.readTime }
            : prev
        );
        setBellSyncKey((k) => k + 1);
        setPageSyncKey((k) => k + 1);
      } catch {
        // Giữ modal mở ngay cả khi cập nhật trạng thái đọc tạm thời lỗi
      }
    },
    [handleOpenAllNotifications]
  );

  const handleBackFromNotifications = () => {
    const fallback = currentUser ? getDefaultViewForRole(currentUser.primaryRole) : 'home';
    const target =
      previousView && previousView !== 'notifications'
        ? previousView
        : fallback;
    setPreviousView(null);
    setCurrentView(target);
  };

  const isRestoringSession = isLoading;
  const effectiveView: AppView = (() => {
    if (!currentUser) {
      return currentView === 'announcements' ? 'announcements' : 'home';
    }
    const role = currentUser.primaryRole;
    if (currentView === 'announcements') {
      return 'announcements';
    }
    if (currentView === 'notifications') {
      return role !== 'Admin' ? 'notifications' : getDefaultViewForRole(role);
    }
    if (currentView === 'admin') {
      return role === 'Admin' ? 'admin' : getDefaultViewForRole(role);
    }
    if (currentView === 'guard') {
      return role === 'Guard' ? 'guard' : getDefaultViewForRole(role);
    }
    if (currentView === 'management') {
      return role === 'Manager' ? 'management' : getDefaultViewForRole(role);
    }
    if (currentView === 'student') {
      return role === 'Student' || isImpersonating ? 'student' : getDefaultViewForRole(role);
    }
    return getDefaultViewForRole(role);
  })();

  return (
    <div className="dormitory-page-wrapper">
      <div ref={stickyChromeRef} className="app-sticky-chrome">
        {/* 0. Impersonation Banner cảnh báo khi Manager đang hỗ trợ sinh viên */}
        <ImpersonationBanner onExit={handleExitImpersonation} />

        {/* 1. Navigation Header */}
        <Navbar
          onOpenLogin={() => setIsLoginOpen(true)}
          onNavigate={scrollToSection}
          currentRole={isImpersonating ? 'student' : userRole}
          currentView={isImpersonating ? 'student' : effectiveView}
          onChangeView={setCurrentView}
          onLogout={isImpersonating ? handleExitImpersonation : handleLogout}
          onNavigateNotification={handleNavigateFromNotification}
          onOpenAllNotifications={handleOpenAllNotifications}
          notificationSyncKey={bellSyncKey}
          onNotificationsChanged={() => setPageSyncKey((k) => k + 1)}
        />
      </div>

      {sessionMessage && !currentUser && !isLoading && (
        <div
          role="alert"
          style={{
            background: '#F0F9FF',
            borderBottom: '1px solid #7DD3FC',
            color: '#0369A1',
            padding: '12px 24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '16px',
            flexWrap: 'wrap',
            fontSize: '14px',
          }}
        >
          <span>{sessionMessage}</span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              onClick={() => setIsLoginOpen(true)}
              style={{
                background: '#0369A1',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '6px',
                padding: '6px 12px',
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              Đăng nhập lại
            </button>
            <button
              type="button"
              onClick={clearSessionMessage}
              style={{
                background: 'transparent',
                color: '#0369A1',
                border: '1px solid #7DD3FC',
                borderRadius: '6px',
                padding: '6px 12px',
                cursor: 'pointer',
              }}
            >
              Đóng
            </button>
          </div>
        </div>
      )}

      {isRestoringSession && (
        <main
          style={{
            minHeight: '60vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#475569',
            fontSize: '15px',
          }}
        >
          Đang kiểm tra phiên đăng nhập...
        </main>
      )}

      {/* VIEW 0: Admin Portal (Trang quản trị hệ thống dành riêng cho Admin) */}
      {!isRestoringSession && effectiveView === 'admin' && (
        <AdminPortal onLogout={handleLogout} />
      )}

      {/* VIEW 0.5: Guard Portal (Trang nghiệp vụ dành riêng cho Bảo vệ) */}
      {!isRestoringSession && effectiveView === 'guard' && (
        <GuardPortal
          onLogout={handleLogout}
          activeTab={portalTabs.guard}
          onTabChange={(tab) => {
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem('fud_guardTab', tab);
            }
            setPortalTabs((prev) => ({ ...prev, guard: tab }));
          }}
        />
      )}

      {/* VIEW 1: Dedicated Management Portal with Sidebar (Ban Quản lý) */}
      {!isRestoringSession && effectiveView === 'management' && !isImpersonating && (
        <ManagerPortal
          activeTab={portalTabs.management}
          onTabChange={(tab) => setPortalTabs((prev) => ({ ...prev, management: tab }))}
        />
      )}

      {/* VIEW 1.5: Student Portal (Cổng Sinh viên: Normal hoặc Impersonation) */}
      {!isRestoringSession &&
        (effectiveView === 'student' ||
          (isImpersonating && effectiveView !== 'notifications' && effectiveView !== 'announcements')) && (
          <StudentPortal
            onLogout={isImpersonating ? handleExitImpersonation : handleLogout}
            impersonatedUser={isImpersonating ? impersonation?.student : null}
            onOpenAnnouncements={() => setCurrentView('announcements')}
            activeTab={portalTabs.student}
            onTabChange={(tab) => {
              if (typeof localStorage !== 'undefined' && !isImpersonating) {
                localStorage.setItem('fud_studentTab', tab);
              }
              setPortalTabs((prev) => ({ ...prev, student: tab }));
            }}
          />
        )}

      {/* VIEW 1.8: All Notifications Page (Student, Manager, Guard) */}
      {!isRestoringSession &&
        effectiveView === 'notifications' &&
        currentUser &&
        effectiveNotificationRole &&
        effectiveNotificationRole !== 'Admin' && (
          <NotificationsPage
            userRole={effectiveNotificationRole}
            syncKey={pageSyncKey}
            onBack={handleBackFromNotifications}
            onNavigateTarget={handleNavigateFromNotification}
            onNotificationsChanged={() => setBellSyncKey((k) => k + 1)}
          />
        )}

      {/* VIEW 2: Dedicated Announcements Page */}
      {!isRestoringSession && effectiveView === 'announcements' && (
        <main>
          <AnnouncementsPage
            newsList={publicNews}
            onBackToHome={() => setCurrentView(currentUser ? getDefaultViewForRole(currentUser.primaryRole) : 'home')}
          />
        </main>
      )}

      {/* VIEW 3: Homepage Page in Homepage folder */}
      {!isRestoringSession && effectiveView === 'home' && (
        <HomePage
          selectedRoomId={selectedRoomId}
          onSelectRoom={handleSelectRoom}
          onNavigateToSection={scrollToSection}
          onOpenAnnouncements={() => setCurrentView('announcements')}
        />
      )}

      {/* Footer is only rendered on Homepage & Announcements, keeping Portals & Notifications layout clean without line cuts */}
      {!isRestoringSession && (effectiveView === 'home' || effectiveView === 'announcements') && (
        <Footer onNavigate={(sec) => {
          if (effectiveView !== 'home') {
            setCurrentView('home');
            setTimeout(() => scrollToSection(sec), 100);
          } else {
            scrollToSection(sec);
          }
        }} />
      )}

      {/* Login Modal */}
      <LoginModal
        isOpen={isLoginOpen}
        onClose={() => setIsLoginOpen(false)}
        onLoginSuccess={handleLoginSuccess}
      />

      {/* Realtime Notification Toast & Detail Modal */}
      {canUseNotificationRealtime && activeToast && (
        <NotificationToast
          key={activeToast.id}
          toast={activeToast}
          onDismiss={handleDismissToast}
          onOpen={(toast) => void handleOpenToast(toast)}
        />
      )}

      <NotificationDetailModal
        item={canUseNotificationRealtime ? toastSelectedItem : null}
        userRole={effectiveNotificationRole}
        onClose={handleCloseToastModal}
        onNavigateTarget={handleNavigateFromNotification}
      />
    </div>
  );
}

export default App;

