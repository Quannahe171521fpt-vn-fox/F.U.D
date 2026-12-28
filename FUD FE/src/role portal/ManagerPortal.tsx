import React, { useState, useEffect, useCallback } from 'react';
import { EquipmentManagement } from '../pages/FacilityManagement/EquipmentManagement';
import { NewsManagement } from '../pages/FacilityManagement/NewsManagement';
import { PricingManagement } from '../pages/FacilityManagement/PricingManagement';
import { TermManagement } from '../pages/FacilityManagement/TermManagement/TermManagement';
import { DormManagement } from '../pages/FacilityManagement/DormManagement';
import { BlockManagement } from '../pages/FacilityManagement/BlockManagement';
import { RoomManagement } from '../pages/FacilityManagement/RoomManagement';
import { BedManagement } from '../pages/FacilityManagement/BedManagement';
import { ManagerViolationManagement } from '../pages/Violations/ManagerViolationManagement';
import { ManagerRequestManagement } from '../pages/Requests/ManagerRequestManagement';
import { ManagerCheckoutManagement } from '../pages/Requests/ManagerCheckoutManagement';
import { ManagerBookingManagement } from '../pages/Booking/ManagerBookingManagement';
import { ManagerKeepingManagement } from '../pages/Keeping/ManagerKeepingManagement';
import { ManagerCheckinManagement } from '../pages/Checkin/ManagerCheckinManagement';
import { EwManagement } from '../pages/FacilityManagement/EwManagement';
import { ImpersonateStudentPage } from '../pages/Manager/ImpersonateStudentPage';
import {
  AlertTriangleIcon,
  BedIcon,
  BoltIcon,
  BuildingIcon,
  CalendarIcon,
  CheckSquareIcon,
  ClipboardCheckIcon,
  DoorIcon,
  FileTextIcon,
  KeyIcon,
  LayersIcon,
  LogOutIcon,
  NewspaperIcon,
  TagIcon,
  UserCheckIcon,
  WrenchIcon,
} from '../components/Icons';
import { SharedSidebar, type SidebarSection } from './SharedSidebar';
import type { NewsItem, EquipmentRecord, EquipmentCatalogItem } from '../types/management';
import { equipmentApi, newsApi, violationApi, requestApi, bookingApi, keepingManagerApi, checkinApi } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { usePopup } from '../components/PopupDialog';
import { useRealtimeRefresh } from '../utils/useRealtimeRefresh';
import type { ManagerTab } from '../utils/notificationRouting';

interface ManagerPortalProps {
  activeTab?: ManagerTab;
  onTabChange?: (tab: ManagerTab) => void;
}

export const ManagerPortal: React.FC<ManagerPortalProps> = ({
  activeTab: controlledActiveTab,
  onTabChange,
}) => {
  const { currentUser } = useAuth();
  const { showAlert, popup } = usePopup();

  // Sidebar navigation tabs
  const [internalTab, setInternalTab] = useState<ManagerTab>(() => {
    const saved = localStorage.getItem('fud_managerTab');
    return (saved as ManagerTab) || 'terms';
  });
  const activeTab = controlledActiveTab ?? internalTab;
  const setActiveTab = (tab: ManagerTab) => {
    if (onTabChange) {
      onTabChange(tab);
    } else {
      setInternalTab(tab);
    }
  };
  const [pricingTargetTermId, setPricingTargetTermId] = useState<number | null>(null);
  const handleGoToPricing = (termId: number) => {
    setPricingTargetTermId(termId);
    setActiveTab('pricing');
  };

  useEffect(() => {
    localStorage.setItem('fud_managerTab', activeTab);
  }, [activeTab]);

  // Backend state directly loaded from Database (lazy-loaded per tab)
  const [equipmentList, setEquipmentList] = useState<EquipmentRecord[]>([]);
  const [catalogList, setCatalogList] = useState<EquipmentCatalogItem[]>([]);
  const [locationList, setLocationList] = useState<string[]>([]);
  const [locationOptions, setLocationOptions] = useState<{ roomId: number; bedId?: number | null; label: string; dormName?: string; blockCode?: string; isOccupied?: boolean }[]>([]);
  const [equipmentLoaded, setEquipmentLoaded] = useState(false);
  const [equipmentError, setEquipmentError] = useState<string | null>(null);

  const [newsList, setNewsList] = useState<NewsItem[]>([]);
  const [newsLoaded, setNewsLoaded] = useState(false);
  const [newsError, setNewsError] = useState<string | null>(null);

  const [pendingViolationsCount, setPendingViolationsCount] = useState(0);
  const [pendingRequestsCount, setPendingRequestsCount] = useState(0);
  const [pendingBookingsCount, setPendingBookingsCount] = useState(0);
  const [pendingKeepingCount, setPendingKeepingCount] = useState(0);
  const [pendingExpiredCheckoutsCount, setPendingExpiredCheckoutsCount] = useState(0);
  const [pendingCheckinsCount, setPendingCheckinsCount] = useState(0);
  const [badgeSyncError, setBadgeSyncError] = useState(false);

  // Kiểm tra số lượng mục chưa xử lý thực tế (đồng bộ realtime qua SignalR & sự kiện xử lý cục bộ)
  const checkPendingManagement = useCallback(async () => {
    const results = await Promise.allSettled([
      violationApi.getViolations(),
      requestApi.getAll(),
      bookingApi.getManagerRequests('Pending'),
      keepingManagerApi.getPending(),
      checkinApi.getHistory(),
      requestApi.getExpiredStayCheckouts(),
    ]);

    const hasFailure = results.some((r) => r.status === 'rejected');
    setBadgeSyncError(hasFailure);

    const [violsRes, reqsRes, bookingsRes, keepingsRes, checkinsRes, expiredRes] = results;

    if (violsRes.status === 'fulfilled') {
      const viols = violsRes.value;
      const unhandledViols = Array.isArray(viols)
        ? viols.filter((v) => v.status === 'Recorded' && !v.finalLevel)
        : [];
      setPendingViolationsCount(unhandledViols.length);
    }

    if (reqsRes.status === 'fulfilled') {
      const reqs = reqsRes.value;
      const unhandledReqs = Array.isArray(reqs)
        ? reqs.filter((r) => {
          if (r.status === 'Pending') return true;
          if (r.status === 'Approved') {
            if (r.requestType === 'BedTransfer' && r.bedTransfer?.handover) return true;
            if (r.requestType === 'Checkout' && r.checkout?.handover) return true;
          }
          return false;
        })
        : [];
      setPendingRequestsCount(unhandledReqs.length);
    }

    if (bookingsRes.status === 'fulfilled') {
      const bookings = bookingsRes.value;
      const pendingBookings = Array.isArray(bookings)
        ? bookings.filter((b) => b.status === 'Pending')
        : [];
      setPendingBookingsCount(pendingBookings.length);
    }

    if (keepingsRes.status === 'fulfilled') {
      const keepings = keepingsRes.value;
      setPendingKeepingCount(Array.isArray(keepings) ? keepings.length : 0);
    }

    if (expiredRes.status === 'fulfilled') {
      const expiredCheckouts = expiredRes.value;
      const unhandledExpired = Array.isArray(expiredCheckouts)
        ? expiredCheckouts.filter((c) => c.checkoutState === 'ExpiredStay').length
        : 0;
      setPendingExpiredCheckoutsCount(unhandledExpired);
    }

    if (checkinsRes.status === 'fulfilled') {
      const checkins = checkinsRes.value;
      const pendingCheckins = Array.isArray(checkins)
        ? checkins.filter(
          (h) =>
            h.workflowStage === 'PendingManagerTroubleshooting' ||
            h.status === 'Draft' ||
            h.workflowStage === 'PendingManagerCheckRecord' ||
            (h.status === 'Completed' && !h.managerReviewedTime)
        )
        : [];
      setPendingCheckinsCount(pendingCheckins.length);
    }
  }, []);

  useEffect(() => {
    if (!currentUser?.id) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return checkPendingManagement();
    });
    return () => {
      active = false;
    };
  }, [currentUser?.id, checkPendingManagement]);

  useRealtimeRefresh(
    ['Booking', 'Keeping', 'Checkin', 'Violation', 'Request', 'Invoice'],
    checkPendingManagement,
    { enabled: Boolean(currentUser?.id), fallbackPollingMs: 30000 }
  );

  useEffect(() => {
    const onBadgesUpdated = () => { void checkPendingManagement(); };
    window.addEventListener('UDM:badges-updated', onBadgesUpdated);
    return () => window.removeEventListener('UDM:badges-updated', onBadgesUpdated);
  }, [checkPendingManagement]);

  const handleSelectTab = (id: string) => {
    setActiveTab(id as ManagerTab);
  };

  const loadEquipmentData = useCallback(async () => {
    const [eqData, cats, locs] = await Promise.allSettled([
      equipmentApi.getAll({ pageSize: 10000 }),
      equipmentApi.getCatalogs(),
      equipmentApi.getLocations(),
    ]);

    const anyRejected = [eqData, cats, locs].some((r) => r.status === 'rejected');
    setEquipmentError(anyRejected ? 'Không thể tải đầy đủ dữ liệu thiết bị từ máy chủ.' : null);

    if (eqData.status === 'fulfilled' && eqData.value?.items) {
      const mappedEquip: EquipmentRecord[] = eqData.value.items.map((e) => ({
        id: e.id,
        assetCode: e.assetCode,
        name: e.name,
        category: e.category,
        location: e.location || `Phòng ${e.roomId}`,
        condition: e.condition as 'Good' | 'Under repair' | 'Broken',
        catalogId: e.catalogId,
        roomId: e.roomId,
        isHidden: Boolean(e.isHidden),
        hasOpenTicket: e.hasOpenTicket,
      }));
      setEquipmentList(mappedEquip);
    }

    if (cats.status === 'fulfilled' && cats.value) {
      setCatalogList(
        cats.value.map((c: EquipmentCatalogItem) => ({
          id: c.id,
          category: c.category,
          name: c.name,
          inUseCount: c.inUseCount || 0,
        }))
      );
    }

    if (locs.status === 'fulfilled' && locs.value?.length > 0) {
      setLocationOptions(locs.value);
      setLocationList(locs.value.map((l: { roomId: number; label: string }) => l.label));
    }

    setEquipmentLoaded(true);
  }, []);

  const loadNewsData = useCallback(async () => {
    try {
      const nData = await newsApi.getAll({ pageSize: 50 });
      setNewsError(null);
      if (nData?.items) {
        interface RawNewsItem {
          id: number;
          title: string;
          content: string;
          status: string;
          publishedTime?: string | null;
          createdAt?: string | null;
          hiddenAt?: string | null;
          attachments?: { fileName?: string; fileSize?: string; fileType?: string }[];
        }
        const mappedNews: NewsItem[] = (nData.items as RawNewsItem[]).map((n) => ({
          id: n.id,
          title: n.title,
          content: n.content,
          status: n.status === 'Published' ? 'Published' : 'Draft',
          publishedDate: n.publishedTime
            ? new Date(n.publishedTime).toLocaleDateString('vi-VN')
            : null,
          createdDate: n.createdAt
            ? new Date(n.createdAt).toLocaleDateString('vi-VN')
            : (n.publishedTime ? new Date(n.publishedTime).toLocaleDateString('vi-VN') : null),
          hiddenDate: n.hiddenAt
            ? new Date(n.hiddenAt).toLocaleDateString('vi-VN')
            : null,
          attachments: n.attachments?.map((a) => ({
            name: a.fileName || 'Tài liệu đính kèm',
            size: a.fileSize || '1.0 MB',
            type: a.fileType || 'pdf',
          })) || [],
        }));
        setNewsList(mappedNews);
      }
    } catch {
      setNewsError('Không thể tải danh sách bản tin từ máy chủ.');
    } finally {
      setNewsLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'equipment' && !equipmentLoaded) {
      void Promise.resolve().then(() => loadEquipmentData());
    }
  }, [activeTab, equipmentLoaded, loadEquipmentData]);

  useEffect(() => {
    if (activeTab === 'news' && !newsLoaded) {
      void Promise.resolve().then(() => loadNewsData());
    }
  }, [activeTab, newsLoaded, loadNewsData]);

  // Handlers for News
  const handleSaveNews = async (newsItem: NewsItem): Promise<boolean> => {
    try {
      if (newsItem.id && newsItem.id < 1000000000) {
        await newsApi.update(newsItem.id, {
          title: newsItem.title,
          content: newsItem.content,
          action: newsItem.status,
        });
      } else {
        await newsApi.create({
          title: newsItem.title,
          content: newsItem.content,
          action: newsItem.status,
        });
      }
      await loadNewsData();
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi lưu tin tức vào cơ sở dữ liệu';
      void showAlert(msg, { title: 'Không thể lưu bản tin' });
      console.error(err);
      return false;
    }
  };

  const handlePublishNews = async (id: number): Promise<boolean> => {
    try {
      await newsApi.publish(id);
      await loadNewsData();
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi xuất bản tin tức';
      void showAlert(msg, { title: 'Không thể xuất bản bản tin' });
      console.error(err);
      return false;
    }
  };

  const handleUnpublishNews = async (id: number): Promise<boolean> => {
    try {
      await newsApi.unpublish(id);
      await loadNewsData();
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi gỡ xuất bản';
      void showAlert(msg, { title: 'Không thể ẩn bản tin' });
      console.error(err);
      return false;
    }
  };

  // Handlers for Equipment
  const handleSaveEquipment = async (record: EquipmentRecord): Promise<boolean> => {
    try {
      const matchedLoc = locationOptions.find((l) => l.label === record.location);
      const roomId = matchedLoc ? matchedLoc.roomId : record.roomId;
      const catalogId =
        record.catalogId || catalogList.find((c) => c.name === record.name)?.id;

      if (!roomId) {
        void showAlert('Không xác định được phòng/vị trí hợp lệ cho thiết bị này.', {
          title: 'Thiếu thông tin vị trí',
        });
        return false;
      }

      if (!catalogId) {
        void showAlert('Vui lòng chọn đúng danh mục loại thiết bị chuẩn trước khi lưu.', {
          title: 'Thiếu danh mục thiết bị',
        });
        return false;
      }

      if (record.id && record.id < 1000000000) {
        await equipmentApi.update(record.id, {
          catalogId,
          roomId,
          condition: record.condition,
        });
      } else {
        await equipmentApi.create({
          assetCode: record.assetCode,
          catalogId,
          roomId,
          condition: record.condition,
        });
      }
      await loadEquipmentData();
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi lưu thiết bị vào cơ sở dữ liệu';
      void showAlert(msg, { title: 'Không thể lưu thiết bị' });
      console.error(err);
      return false;
    }
  };

  const handleTransferEquipment = async (id: number, targetLocation: string, targetDorm?: string): Promise<boolean> => {
    try {
      const isBedTarget = targetLocation.startsWith('Giường ');
      const matchedLoc =
        locationOptions.find(
          (l) =>
            l.label === targetLocation &&
            (isBedTarget ? l.bedId != null : l.bedId == null) &&
            (!targetDorm || targetDorm === 'All' || l.dormName === targetDorm)
        ) ||
        locationOptions.find(
          (l) => l.label === targetLocation && (isBedTarget ? l.bedId != null : l.bedId == null)
        );
      if (!matchedLoc) {
        void showAlert('Không xác định được phòng/giường đích hợp lệ.', { title: 'Thiếu thông tin vị trí' });
        return false;
      }
      await equipmentApi.transfer(id, {
        targetRoomId: matchedLoc.roomId,
        targetBedId: matchedLoc.bedId ?? null,
      });
      await loadEquipmentData();
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Không thể chuyển thiết bị';
      void showAlert(msg, { title: 'Không thể chuyển thiết bị' });
      return false;
    }
  };

  const handleDeleteEquipment = async (id: number): Promise<boolean> => {
    try {
      await equipmentApi.liquidate(id);
      await loadEquipmentData();
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi ẩn thiết bị';
      void showAlert(msg, { title: 'Không thể ẩn thiết bị' });
      console.error(err);
      return false;
    }
  };

  const handleSaveCatalogItem = async (item: EquipmentCatalogItem): Promise<boolean> => {
    try {
      await equipmentApi.createCatalog({
        category: item.category,
        name: item.name,
      });
      await loadEquipmentData();
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi thêm danh mục vào cơ sở dữ liệu';
      void showAlert(msg, { title: 'Không thể thêm danh mục' });
      console.error(err);
      return false;
    }
  };

  const handleDeleteCatalogItem = async (id: number): Promise<boolean> => {
    try {
      await equipmentApi.deleteCatalog(id);
      await loadEquipmentData();
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi xóa danh mục khỏi cơ sở dữ liệu';
      void showAlert(msg, { title: 'Không thể xóa danh mục' });
      console.error(err);
      return false;
    }
  };

  const brokenCount = equipmentList.filter(
    (e) => e.condition === 'Broken' || e.condition === 'Under repair'
  ).length;
  const draftNewsCount = newsList.filter((n) => n.status === 'Draft').length;

  // Chia thành 5 nhóm nghiệp vụ (tối đa 4 mục/nhóm), ưu tiên hàng đợi vận hành hàng ngày lên đầu
  const managerSections: SidebarSection[] = [
    {
      id: 'daily-ops',
      label: 'VẬN HÀNH HÀNG NGÀY',
      defaultCollapsed: false,
      badgeCount:
        pendingBookingsCount +
        pendingKeepingCount +
        pendingCheckinsCount +
        pendingExpiredCheckoutsCount,
      items: [
        {
          id: 'bookings',
          name: 'Duyệt đặt phòng',
          icon: <CheckSquareIcon size={16} />,
          counter: 'Đăng ký phòng mới',
          badgeCount: pendingBookingsCount,
        },
        {
          id: 'keeping',
          name: 'Duyệt giữ phòng',
          icon: <KeyIcon size={16} />,
          counter: 'Giữ chỗ kỳ kế tiếp',
          badgeCount: pendingKeepingCount,
        },
        {
          id: 'checkins',
          name: 'Hậu kiểm Check-in',
          icon: <ClipboardCheckIcon size={16} />,
          counter: 'Xử lý sự cố & Xác nhận bàn giao',
          badgeCount: pendingCheckinsCount,
        },
        {
          id: 'checkouts',
          name: 'Quản lý Checkout',
          icon: <LogOutIcon size={16} />,
          counter: 'SV hết hạn lưu trú cuối kỳ',
          badgeCount: pendingExpiredCheckoutsCount,
        },
      ],
    },
    {
      id: 'student-support',
      label: 'ĐƠN TỪ & HỖ TRỢ SV',
      defaultCollapsed: false,
      badgeCount: pendingRequestsCount + pendingViolationsCount,
      items: [
        {
          id: 'requests',
          name: 'Xử lý đơn yêu cầu',
          icon: <FileTextIcon size={16} />,
          counter: 'Đổi phòng, trả phòng, kiến nghị',
          badgeCount: pendingRequestsCount,
        },
        {
          id: 'violations',
          name: 'Quản lý vi phạm',
          icon: <AlertTriangleIcon size={16} />,
          counter: 'Thẩm định & Xử lý biên bản',
          badgeCount: pendingViolationsCount,
        },
        {
          id: 'impersonate',
          name: 'Đăng nhập thay SV',
          icon: <UserCheckIcon size={16} />,
          counter: 'Hỗ trợ từ xa',
        },
      ],
    },
    {
      id: 'facilities',
      label: 'CƠ SỞ VẬT CHẤT',
      defaultCollapsed: true,
      items: [
        {
          id: 'dorm',
          name: 'Quản lý KTX',
          icon: <BuildingIcon size={16} />,
          counter: 'Ký túc xá',
        },
        {
          id: 'blocks',
          name: 'Quản lý Block',
          icon: <LayersIcon size={16} />,
          counter: 'Danh sách Block',
        },
        {
          id: 'rooms',
          name: 'Quản lý Phòng',
          icon: <DoorIcon size={16} />,
          counter: 'Phòng & SV đã Check-in',
        },
        {
          id: 'beds',
          name: 'Quản lý Giường',
          icon: <BedIcon size={16} />,
          counter: 'Danh sách giường',
        },
      ],
    },
    {
      id: 'assets-utilities',
      label: 'TÀI SẢN & ĐIỆN NƯỚC',
      defaultCollapsed: true,
      items: [
        {
          id: 'equipment',
          name: 'Quản lý Thiết bị',
          icon: <WrenchIcon size={16} />,
          counter: equipmentLoaded ? `${equipmentList.length} tài sản` : 'Quản lý tài sản & danh mục',
          pill: brokenCount > 0 ? { count: brokenCount, label: 'cần sửa', color: '#B91C1C', textColor: '#FFFFFF' } : undefined,
        },
        {
          id: 'ew',
          name: 'Điện & Nước',
          icon: <BoltIcon size={16} />,
          counter: 'Nhập chỉ số theo kỳ',
        },
      ],
    },
    {
      id: 'term-config',
      label: 'CẤU HÌNH KỲ & TIN TỨC',
      defaultCollapsed: true,
      items: [
        {
          id: 'terms',
          name: 'Cấu hình học kỳ & Lịch',
          icon: <CalendarIcon size={16} />,
          counter: 'Giữ chỗ & Đăng ký',
        },
        {
          id: 'pricing',
          name: 'Thiết lập bảng giá',
          icon: <TagIcon size={16} />,
          counter: 'Theo học kỳ',
        },
        {
          id: 'news',
          name: 'Quản lý Tin tức',
          icon: <NewspaperIcon size={16} />,
          counter: newsLoaded ? `${newsList.length} bản tin` : 'Đăng & ẩn bản tin KTX',
          pill: draftNewsCount > 0 ? { count: draftNewsCount, label: 'nháp', color: '#FEF3C7', textColor: '#78350F' } : undefined,
        },
      ],
    },
  ];

  return (
    <div className="manager-dashboard-layout">
      {popup}
      {/* Sidebar dùng chung chuẩn theo từng Role */}
      <SharedSidebar
        roleBadge="BAN QUẢN LÝ"
        roleBadgeColor={{ bg: '#0369A1', text: '#FFFFFF' }}
        title="Hệ thống KTX UDM"
        subText={currentUser?.fullName ? `${currentUser.fullName} (${currentUser.code})` : 'Cổng Ban Quản lý'}
        sections={managerSections}
        activeId={activeTab}
        onSelect={handleSelectTab}
        collapsibleSections
        searchable
      />

      {/* 2. Main Content Area */}
      <main className="manager-main-content">
        {badgeSyncError && (
          <div
            role="status"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              backgroundColor: '#FEF2F2',
              border: '1px solid #FECACA',
              color: '#991B1B',
              borderRadius: 10,
              padding: '10px 14px',
              marginBottom: 16,
              fontSize: 13,
            }}
          >
            <span>Không thể đồng bộ đầy đủ số lượng hồ sơ chờ xử lý từ máy chủ.</span>
            <button
              type="button"
              onClick={() => void checkPendingManagement()}
              style={{
                padding: '5px 12px',
                borderRadius: 6,
                border: '1px solid #F87171',
                background: '#FFFFFF',
                color: '#991B1B',
                fontWeight: 600,
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              Thử lại
            </button>
          </div>
        )}
        {activeTab === 'equipment' ? (
          !equipmentLoaded ? (
            <div style={{ padding: '2rem', textAlign: 'center', color: '#475569' }}>
              <p>Đang tải danh sách thiết bị &amp; danh mục từ cơ sở dữ liệu...</p>
            </div>
          ) : (
            <>
              {equipmentError && (
                <div role="alert" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', borderRadius: 10, padding: '10px 14px', marginBottom: 16, fontSize: 13 }}>
                  <span>{equipmentError}</span>
                  <button type="button" onClick={() => void loadEquipmentData()} style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid #F87171', background: '#FFFFFF', color: '#991B1B', fontWeight: 600 }}>Thử lại</button>
                </div>
              )}
              <EquipmentManagement
                equipmentList={equipmentList}
                catalogList={catalogList}
                locationList={locationList}
                locationOptions={locationOptions}
                occupiedLocations={locationOptions
                  .filter((l) => l.isOccupied)
                  .map((l) => `${l.dormName || 'Khác'}::${l.label}`)}
                locationDormMap={Object.fromEntries(
                  locationOptions
                    .filter((l) => l.dormName)
                    .map((l) => [l.label, l.dormName as string])
                )}
                dormLocationsMap={locationOptions.reduce<Record<string, string[]>>((acc, l) => {
                  const dorm = l.dormName || 'Khác';
                  if (!acc[dorm]) acc[dorm] = [];
                  if (!acc[dorm].includes(l.label)) acc[dorm].push(l.label);
                  return acc;
                }, {})}
                roomDormMap={Object.fromEntries(
                  locationOptions
                    .filter((l) => l.dormName)
                    .map((l) => [l.roomId, l.dormName as string])
                )}
                onSaveEquipment={handleSaveEquipment}
                onTransferEquipment={handleTransferEquipment}
                onHideEquipment={handleDeleteEquipment}
                onSaveCatalogItem={handleSaveCatalogItem}
                onDeleteCatalogItem={handleDeleteCatalogItem}
              />
            </>
          )
        ) : activeTab === 'news' ? (
          !newsLoaded ? (
            <div style={{ padding: '2rem', textAlign: 'center', color: '#475569' }}>
              <p>Đang tải danh sách bản tin từ cơ sở dữ liệu...</p>
            </div>
          ) : (
            <>
              {newsError && (
                <div role="alert" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', borderRadius: 10, padding: '10px 14px', marginBottom: 16, fontSize: 13 }}>
                  <span>{newsError}</span>
                  <button type="button" onClick={() => void loadNewsData()} style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid #F87171', background: '#FFFFFF', color: '#991B1B', fontWeight: 600 }}>Thử lại</button>
                </div>
              )}
              <NewsManagement
                newsList={newsList}
                onSaveNews={handleSaveNews}
                onPublishNews={handlePublishNews}
                onUnpublishNews={handleUnpublishNews}
              />
            </>
          )
        ) : activeTab === 'pricing' ? (
          <PricingManagement targetTermId={pricingTargetTermId} />
        ) : activeTab === 'terms' ? (
          <TermManagement onGoToPricing={handleGoToPricing} />
        ) : activeTab === 'dorm' ? (
          <DormManagement />
        ) : activeTab === 'blocks' ? (
          <BlockManagement />
        ) : activeTab === 'rooms' ? (
          <RoomManagement />
        ) : activeTab === 'beds' ? (
          <BedManagement />
        ) : activeTab === 'requests' ? (
          <ManagerRequestManagement />
        ) : activeTab === 'bookings' ? (
          <ManagerBookingManagement />
        ) : activeTab === 'keeping' ? (
          <ManagerKeepingManagement />
        ) : activeTab === 'checkouts' ? (
          <ManagerCheckoutManagement />
        ) : activeTab === 'checkins' ? (
          <ManagerCheckinManagement />
        ) : activeTab === 'ew' ? (
          <EwManagement />
        ) : activeTab === 'impersonate' ? (
          <ImpersonateStudentPage />
        ) : activeTab === 'violations' ? (
          <ManagerViolationManagement />
        ) : (
          <TermManagement onGoToPricing={handleGoToPricing} />
        )}
      </main>
    </div>
  );
};
