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
import { ManagerBookingManagement } from '../pages/Booking/ManagerBookingManagement';
import { ManagerKeepingManagement } from '../pages/Keeping/ManagerKeepingManagement';
import { ManagerCheckinManagement } from '../pages/Checkin/ManagerCheckinManagement';
import { EwManagement } from '../pages/FacilityManagement/EwManagement';
import { ImpersonateStudentPage } from '../pages/Manager/ImpersonateStudentPage';
import { SharedSidebar, type SidebarSection } from './SharedSidebar';
import type { NewsItem, EquipmentRecord, EquipmentCatalogItem } from '../types/management';
import { equipmentApi, newsApi, violationApi, requestApi, bookingApi } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useIdleAwarePolling } from '../utils/useIdleAwarePolling';
import type { ManagerTab } from '../utils/notificationRouting';

interface ManagerPortalProps {
  activeTab?: ManagerTab;
  onTabChange?: (tab: ManagerTab) => void;
}

export const ManagerPortal: React.FC<ManagerPortalProps> = ({
  activeTab: controlledActiveTab,
  onTabChange,
}) => {
  const { currentUser, logout } = useAuth();

  // Sidebar navigation tabs
  const [internalTab, setInternalTab] = useState<ManagerTab>(() => {
    return (localStorage.getItem('fud_managerTab') as any) || 'terms';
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

  // Backend state directly loaded from Database
  const [equipmentList, setEquipmentList] = useState<EquipmentRecord[]>([]);
  const [catalogList, setCatalogList] = useState<EquipmentCatalogItem[]>([]);
  const [locationList, setLocationList] = useState<string[]>([]);
  const [locationOptions, setLocationOptions] = useState<{ roomId: number; bedId?: number | null; label: string }[]>([]);
  const [newsList, setNewsList] = useState<NewsItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [pendingViolationsCount, setPendingViolationsCount] = useState(0);
  const [pendingRequestsCount, setPendingRequestsCount] = useState(0);
  const [pendingBookingsCount, setPendingBookingsCount] = useState(0);

  const currentUserId = currentUser?.id;

  // Polling thời gian thực kiểm tra biên bản vi phạm, đơn từ và đơn đặt phòng cần xử lý
  const checkPendingManagement = useCallback(async () => {
    try {
      const [viols, reqs, bookings] = await Promise.all([
        violationApi.getViolations().catch(() => []),
        requestApi.getAll({ status: 'Pending' }).catch(() => []),
        bookingApi.getManagerRequests('Pending').catch(() => []),
      ]);
      const lastSeenViolationsTime = Number(localStorage.getItem(`lastSeenManagerViols_${currentUserId || 'mgr'}`) || 0);
      const lastSeenRequestsTime = Number(localStorage.getItem(`lastSeenManagerReqs_${currentUserId || 'mgr'}`) || 0);
      const lastSeenBookingsTime = Number(localStorage.getItem(`lastSeenManagerBookings_${currentUserId || 'mgr'}`) || 0);

      // Có biên bản vi phạm mới ghi nhận cần định mức/xét duyệt VÀ mới hơn lần xem cuối
      const unhandledViols = viols.filter((v: any) => {
        if (v.status !== 'Recorded') return false;
        const time = new Date(v.occurrenceTime || 0).getTime();
        return !lastSeenViolationsTime || time > lastSeenViolationsTime;
      });
      setPendingViolationsCount(unhandledViols.length);

      // Có đơn yêu cầu đang chờ duyệt VÀ mới hơn lần xem cuối
      const pendingReqs = Array.isArray(reqs) ? reqs.filter((r: any) => {
        if (r.status !== 'Pending') return false;
        const time = new Date(r.createdTime || 0).getTime();
        return !lastSeenRequestsTime || time > lastSeenRequestsTime;
      }) : [];
      setPendingRequestsCount(pendingReqs.length);

      // Có đơn đặt phòng đang chờ duyệt VÀ mới hơn lần xem cuối
      const pendingBookings = Array.isArray(bookings) ? bookings.filter((b: any) => {
        if (b.Status !== 'Pending') return false;
        const time = new Date(b.CreatedTime || 0).getTime();
        return !lastSeenBookingsTime || time > lastSeenBookingsTime;
      }) : [];
      setPendingBookingsCount(pendingBookings.length);
    } catch (err) {
      console.error('Lỗi khi kiểm tra thông báo vi phạm/đơn từ/đặt phòng:', err);
    }
  }, [currentUserId]);

  useEffect(() => {
    if (!currentUser?.id) return;
    void checkPendingManagement();
  }, [currentUser?.id, activeTab, checkPendingManagement]);

  useEffect(() => {
    const onBadgesUpdated = () => { void checkPendingManagement(); };
    window.addEventListener('fud:badges-updated', onBadgesUpdated);
    return () => window.removeEventListener('fud:badges-updated', onBadgesUpdated);
  }, [checkPendingManagement]);

  const handleSelectTab = (id: string) => {
    setActiveTab(id as any);
    if (id === 'violations') {
      setPendingViolationsCount(0);
      localStorage.setItem(`lastSeenManagerViols_${currentUser?.id || 'mgr'}`, Date.now().toString());
    } else if (id === 'requests') {
      setPendingRequestsCount(0);
      localStorage.setItem(`lastSeenManagerReqs_${currentUser?.id || 'mgr'}`, Date.now().toString());
    } else if (id === 'bookings') {
      setPendingBookingsCount(0);
      localStorage.setItem(`lastSeenManagerBookings_${currentUser?.id || 'mgr'}`, Date.now().toString());
    }
  };

  // Fetch data from database via backend – run all in parallel
  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [eqData, cats, locs, nData] = await Promise.allSettled([
        equipmentApi.getAll({ pageSize: 10000 }),
        equipmentApi.getCatalogs(),
        equipmentApi.getLocations(),
        newsApi.getAll({ pageSize: 50 }),
      ]);

      if (eqData.status === 'fulfilled' && eqData.value?.items) {
        const mappedEquip: EquipmentRecord[] = eqData.value.items.map((e: any) => ({
          id: e.id,
          assetCode: e.assetCode,
          name: e.name,
          category: e.category,
          location: e.location || `Phòng ${e.roomId}`,
          condition: e.condition as 'Good' | 'Under repair' | 'Broken',
          isHidden: Boolean(e.isHidden),
          hasOpenTicket: e.hasOpenTicket,
        }));
        setEquipmentList(mappedEquip);
      }

      if (cats.status === 'fulfilled' && cats.value) {
        setCatalogList(
          cats.value.map((c: any) => ({
            id: c.id,
            category: c.category,
            name: c.name,
            inUseCount: c.inUseCount || 0,
          }))
        );
      }

      if (locs.status === 'fulfilled' && locs.value?.length > 0) {
        setLocationOptions(locs.value);
        setLocationList(locs.value.map((l: any) => l.label));
      }

      if (nData.status === 'fulfilled' && nData.value?.items) {
        const mappedNews: NewsItem[] = nData.value.items.map((n: any) => ({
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
          attachments: n.attachments?.map((a: any) => ({
            name: a.fileName || 'Tài liệu đính kèm',
            size: a.fileSize || '1.0 MB',
            type: a.fileType || 'pdf',
          })) || [],
        }));
        setNewsList(mappedNews);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Handlers for News
  const handleSaveNews = async (newsItem: NewsItem) => {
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
      await loadData();
    } catch (err: any) {
      alert(err.message || 'Lỗi khi lưu tin tức vào cơ sở dữ liệu');
      console.error(err);
    }
  };

  const handlePublishNews = async (id: number) => {
    try {
      await newsApi.publish(id);
      await loadData();
    } catch (err: any) {
      alert(err.message || 'Lỗi khi xuất bản tin tức');
      console.error(err);
    }
  };

  const handleUnpublishNews = async (id: number) => {
    try {
      await newsApi.unpublish(id);
      await loadData();
    } catch (err: any) {
      alert(err.message || 'Lỗi khi gỡ xuất bản');
      console.error(err);
    }
  };

  // Handlers for Equipment
  const handleSaveEquipment = async (record: EquipmentRecord): Promise<boolean> => {
    try {
      const matchedLoc = locationOptions.find((l) => l.label === record.location);
      const roomId = matchedLoc ? matchedLoc.roomId : 1;
      const catalog = catalogList.find((c) => c.name === record.name);
      const catalogId = catalog ? catalog.id : (catalogList[0]?.id || 1);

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
      await loadData();
      return true;
    } catch (err: any) {
      alert(err.message || 'Lỗi khi lưu thiết bị vào cơ sở dữ liệu');
      console.error(err);
      return false;
    }
  };

  const handleDeleteEquipment = async (id: number) => {
    try {
      await equipmentApi.liquidate(id);
      await loadData();
    } catch (err: any) {
      alert(err.message || 'Lỗi khi thanh lý thiết bị');
      console.error(err);
    }
  };

  const handleSaveCatalogItem = async (item: EquipmentCatalogItem): Promise<boolean> => {
    try {
      await equipmentApi.createCatalog({
        category: item.category,
        name: item.name,
      });
      await loadData();
      return true;
    } catch (err: any) {
      alert(err.message || 'Lỗi khi thêm danh mục vào cơ sở dữ liệu');
      console.error(err);
      return false;
    }
  };

  const handleDeleteCatalogItem = async (id: number) => {
    try {
      await equipmentApi.deleteCatalog(id);
      await loadData();
    } catch (err: any) {
      alert(err.message || 'Lỗi khi xóa danh mục khỏi cơ sở dữ liệu');
      console.error(err);
    }
  };

  const brokenCount = equipmentList.filter(
    (e) => e.condition === 'Broken' || e.condition === 'Under repair'
  ).length;
  const draftNewsCount = newsList.filter((n) => n.status === 'Draft').length;

  // Chia theo 3 nhóm yêu cầu: Quản trị nghiệp vụ, Ký túc xá, Quản trị violations
  const managerSections: SidebarSection[] = [
    {
      label: 'QUẢN TRỊ NGHIỆP VỤ',
      items: [
        {
          id: 'terms',
          name: 'Cấu hình học kỳ & Lịch',
          counter: 'Giữ chỗ & Đăng ký',
        },
        {
          id: 'pricing',
          name: 'Thiết lập bảng giá',
          counter: 'Theo học kỳ',
        },
        {
          id: 'news',
          name: 'Quản lý Tin tức',
          counter: `${newsList.length} bản tin`,
          pill: draftNewsCount > 0 ? { count: draftNewsCount, label: 'nháp', color: '#F59E0B' } : undefined,
        },
      ],
    },
    {
      label: 'KÝ TÚC XÁ',
      items: [
        {
          id: 'dorm',
          name: 'Quản lý KTX',
          counter: 'Ký túc xá',
        },
        {
          id: 'blocks',
          name: 'Quản lý Block',
          counter: 'Danh sách Block',
        },
        {
          id: 'rooms',
          name: 'Quản lý Phòng',
          counter: 'Phòng & SV đã Check-in',
        },
        {
          id: 'beds',
          name: 'Quản lý Giường',
          counter: 'Danh sách giường',
        },
        {
          id: 'equipment',
          name: 'Quản lý Thiết bị',
          counter: `${equipmentList.length} tài sản`,
          pill: brokenCount > 0 ? { count: brokenCount, label: 'lỗi', color: '#EF4444' } : undefined,
        },
        {
          id: 'ew',
          name: 'Điện & Nước',
          counter: 'Nhập chỉ số theo kỳ',
        },
      ],
    },
    {
      label: 'QUẢN TRỊ VI PHẠM & ĐƠN TỪ',
      badgeCount: pendingViolationsCount + pendingRequestsCount + pendingBookingsCount,
      items: [
        {
          id: 'bookings',
          name: 'Duyệt đặt phòng',
          counter: 'Đăng ký phòng mới',
          badgeCount: pendingBookingsCount,
        },
        {
          id: 'keeping',
          name: 'Duyệt giữ phòng',
          counter: 'Giữ chỗ kỳ kế tiếp',
          badgeCount: pendingBookingsCount,
        },
        {
          id: 'checkins',
          name: 'Hậu kiểm Check-in',
          counter: 'Troubleshooting & Check record',
        },
        {
          id: 'violations',
          name: 'Quản lý vi phạm',
          counter: 'Thẩm định & Xử lý biên bản',
          badgeCount: pendingViolationsCount,
        },
        {
          id: 'requests',
          name: 'Xử lý đơn yêu cầu',
          counter: 'Kháng cáo, đổi phòng, trả phòng',
          badgeCount: pendingRequestsCount,
        },
      ],
    },
    {
      label: 'HỖ TRỢ SINH VIÊN',
      items: [
        {
          id: 'impersonate',
          name: 'Đăng nhập thay SV',
          counter: 'Hỗ trợ từ xa',
        },
      ],
    },
  ];

  return (
    <div className="manager-dashboard-layout">
      {/* Sidebar dùng chung chuẩn theo từng Role */}
      <SharedSidebar
        roleBadge="BAN QUẢN LÝ"
        roleBadgeColor={{ bg: '#FFF7ED', text: '#EA580C' }}
        title="Hệ thống KTX FUD"
        subText={currentUser?.fullName ? `${currentUser.fullName} (${currentUser.code})` : 'Cổng Ban Quản lý'}
        sections={managerSections}
        activeId={activeTab}
        onSelect={handleSelectTab}
        onLogout={logout}
      />

      {/* 2. Main Content Area */}
      <main className="manager-main-content">
        {isLoading ? (
          <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>
            <p>Đang kết nối và nạp dữ liệu từ Cơ sở dữ liệu...</p>
          </div>
        ) : activeTab === 'equipment' ? (
          <EquipmentManagement
            equipmentList={equipmentList}
            catalogList={catalogList}
            locationList={locationList}
            onSaveEquipment={handleSaveEquipment}
            onDeleteEquipment={handleDeleteEquipment}
            onSaveCatalogItem={handleSaveCatalogItem}
            onDeleteCatalogItem={handleDeleteCatalogItem}
          />
        ) : activeTab === 'news' ? (
          <NewsManagement
            newsList={newsList}
            onSaveNews={handleSaveNews}
            onPublishNews={handlePublishNews}
            onUnpublishNews={handleUnpublishNews}
          />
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
        ) : activeTab === 'checkins' ? (
          <ManagerCheckinManagement />
        ) : activeTab === 'ew' ? (
          <EwManagement />
        ) : activeTab === 'impersonate' ? (
          <ImpersonateStudentPage />
        ) : (
          <ManagerViolationManagement />
        )}
      </main>
    </div>
  );
};
