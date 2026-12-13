import React, { useState, useCallback, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { checkinApi, requestApi } from '../services/api';
import { useRealtimeRefresh } from '../utils/useRealtimeRefresh';
import { RecordViolationPage } from '../pages/Violations/RecordViolationPage';
import { ViolationListPage } from '../pages/Violations/ViolationListPage';
import { GuardCheckinPage } from '../pages/Checkin/GuardCheckinPage';
import { GuardBedTransferPage } from '../pages/Requests/GuardBedTransferPage';
import { EwManagement } from '../pages/FacilityManagement/EwManagement';
import { RoomManagement } from '../pages/FacilityManagement/RoomManagement';
import { SharedSidebar, type SidebarSection } from './SharedSidebar';
import type { GuardTab } from '../utils/notificationRouting';

interface GuardPortalProps {
  onLogout: () => void;
  activeTab?: GuardTab;
  onTabChange?: (tab: GuardTab) => void;
}

export const GuardPortal: React.FC<GuardPortalProps> = ({
  activeTab: controlledActiveTab,
  onTabChange,
}) => {
  const { currentUser } = useAuth();
  const [internalTab, setInternalTab] = useState<GuardTab>('checkin');
  const activeTab = controlledActiveTab ?? internalTab;
  const setActiveTab = (tab: GuardTab) => {
    if (onTabChange) {
      onTabChange(tab);
    } else {
      setInternalTab(tab);
    }
  };
  const [pendingCheckinCount, setPendingCheckinCount] = useState<number>(0);
  const [pendingGuardConfirmCount, setPendingGuardConfirmCount] = useState<number>(0);
  const [pendingTransferCount, setPendingTransferCount] = useState<number>(0);
  const [badgeSyncError, setBadgeSyncError] = useState<boolean>(false);

  const checkGuardBadges = useCallback(async () => {
    try {
      const results = await Promise.allSettled([
        checkinApi.getPendingStudents(),
        checkinApi.getHistory(),
        requestApi.getGuardTransferTasks(),
        requestApi.getGuardCheckoutTasks(),
      ]);

      const [pendingRes, historyRes, transferRes, checkoutRes] = results;
      const anyFailed = results.some((r) => r.status === 'rejected');
      setBadgeSyncError(anyFailed);

      if (pendingRes.status === 'fulfilled') {
        setPendingCheckinCount(Array.isArray(pendingRes.value) ? pendingRes.value.length : 0);
      }

      if (historyRes.status === 'fulfilled') {
        const pendingConfirm = Array.isArray(historyRes.value)
          ? historyRes.value.filter(
              (h) => h.workflowStage === 'PendingGuardConfirm' || h.status === 'Pending Acceptance'
            ).length
          : 0;
        setPendingGuardConfirmCount(pendingConfirm);
      }

      if (transferRes.status === 'fulfilled' || checkoutRes.status === 'fulfilled') {
        const transferTasks = transferRes.status === 'fulfilled' ? transferRes.value : [];
        const checkoutTasks = checkoutRes.status === 'fulfilled' ? checkoutRes.value : [];
        const pendingTransfers = Array.isArray(transferTasks)
          ? transferTasks.filter((t) => !t.handoverCompleted && t.status !== 'Completed').length
          : 0;
        const pendingCheckouts = Array.isArray(checkoutTasks)
          ? checkoutTasks.filter((t) => !t.handoverCompleted && t.status !== 'Completed').length
          : 0;
        setPendingTransferCount(pendingTransfers + pendingCheckouts);
      }
    } catch {
      setBadgeSyncError(true);
    }
  }, []);

  useEffect(() => {
    if (!currentUser?.id) return;
    void checkGuardBadges();
  }, [currentUser?.id, activeTab, checkGuardBadges]);

  useRealtimeRefresh(
    ['Booking', 'Checkin', 'Request'],
    checkGuardBadges,
    { enabled: Boolean(currentUser?.id), fallbackPollingMs: 30000 }
  );

  useEffect(() => {
    const onBadgesUpdated = () => { void checkGuardBadges(); };
    window.addEventListener('fud:badges-updated', onBadgesUpdated);
    return () => window.removeEventListener('fud:badges-updated', onBadgesUpdated);
  }, [checkGuardBadges]);

  const guardSections: SidebarSection[] = [
    {
      label: 'BÀN GIAO PHÒNG',
      badgeCount: pendingCheckinCount + pendingGuardConfirmCount + pendingTransferCount,
      items: [
        { id: 'checkin', name: 'Nhận phòng', counter: 'Lập biên bản bàn giao', badgeCount: pendingCheckinCount },
        { id: 'checkin-list', name: 'Biên bản nhận phòng', counter: 'Xác nhận sau sửa chữa & In', badgeCount: pendingGuardConfirmCount },
        { id: 'bed-transfer', name: 'Trả / Chuyển giường', counter: 'Kiểm tra thiết bị & điện nước', badgeCount: pendingTransferCount },
        { id: 'bed-transfer-list', name: 'Biên bản trả / chuyển', counter: 'Tra cứu biên bản đã lập' },
      ],
    },
    {
      label: 'QUẢN LÝ PHÒNG',
      items: [
        { id: 'rooms', name: 'Tra cứu phòng', counter: 'Phòng & SV đang lưu trú' },
      ],
    },
    {
      label: 'HỒ SƠ VI PHẠM',
      items: [
        { id: 'create', name: 'Ghi nhận vi phạm', counter: 'Lập biên bản mới' },
        { id: 'list', name: 'Danh sách hồ sơ', counter: 'Xem & đối soát' },
      ],
    },
    {
      label: 'ĐIỆN & NƯỚC',
      items: [
        { id: 'ew', name: 'Nhập chỉ số điện – nước', counter: 'Chụp ảnh AI & Import' },
      ],
    },
    {
      label: 'TÀI KHOẢN',
      items: [
        { id: 'overview', name: 'Thông tin cán bộ', counter: currentUser?.code || 'GRD01' },
      ],
    },
  ];

  return (
    <div className="manager-dashboard-layout">
      {/* Sidebar chung - Phân chia theo Role Guard */}
      <SharedSidebar
        roleBadge="BẢO VỆ"
        roleBadgeColor={{ bg: '#ECFDF5', text: '#047857' }}
        title="An ninh Ký túc xá"
        subText={
          currentUser?.dormName
            ? `KTX: ${currentUser.dormName}${currentUser.code ? ` · ${currentUser.code}` : ''}`
            : currentUser?.code || 'Cổng Đội Bảo vệ'
        }
        sections={guardSections}
        activeId={activeTab}
        onSelect={(id) => setActiveTab(id as GuardTab)}
      />

      {/* Vùng nội dung chính */}
      <main className="manager-main-content">
        {badgeSyncError && (
          <div
            role="alert"
            style={{
              margin: '12px 24px 0',
              padding: '10px 14px',
              borderRadius: '8px',
              backgroundColor: '#FFFBEB',
              border: '1px solid #FCD34D',
              color: '#92400E',
              fontSize: '13px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
            }}
          >
            <span>Không thể đồng bộ đầy đủ số lượng công việc chờ xử lý mới nhất.</span>
            <button
              type="button"
              onClick={() => void checkGuardBadges()}
              style={{
                padding: '4px 12px',
                borderRadius: '6px',
                border: '1px solid #D97706',
                backgroundColor: '#FFFFFF',
                color: '#92400E',
                fontWeight: 600,
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              Thử lại
            </button>
          </div>
        )}
        {pendingGuardConfirmCount > 0 && activeTab !== 'checkin-list' && activeTab !== 'overview' && (
          <div
            role="status"
            style={{
              margin: '12px 24px 0',
              padding: '10px 14px',
              borderRadius: '8px',
              backgroundColor: '#EEF2FF',
              border: '1px solid #C7D2FE',
              color: '#312E81',
              fontSize: '13px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
            }}
          >
            <span>
              Có <strong>{pendingGuardConfirmCount}</strong> biên bản nhận phòng đã được Ban Quản lý xử lý sự cố và đang chờ Bảo vệ xác nhận hoàn tất.
            </span>
            <button
              type="button"
              onClick={() => setActiveTab('checkin-list')}
              style={{
                padding: '5px 12px',
                borderRadius: '6px',
                border: 'none',
                backgroundColor: '#4338CA',
                color: '#FFFFFF',
                fontWeight: 600,
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              Mở xác nhận ngay
            </button>
          </div>
        )}
        {activeTab === 'checkin' ? (
          <GuardCheckinPage mode="create" onNavigateHistory={() => setActiveTab('checkin-list')} />
        ) : activeTab === 'checkin-list' ? (
          <GuardCheckinPage mode="history" />
        ) : activeTab === 'bed-transfer' ? (
          <GuardBedTransferPage mode="pending" />
        ) : activeTab === 'bed-transfer-list' ? (
          <GuardBedTransferPage mode="history" />
        ) : activeTab === 'rooms' ? (
          <RoomManagement />
        ) : activeTab === 'create' ? (
          <RecordViolationPage onSuccessNavigate={() => setActiveTab('list')} />
        ) : activeTab === 'list' ? (
          <ViolationListPage />
        ) : activeTab === 'ew' ? (
          <EwManagement />
        ) : (
          <div style={{ padding: '24px 32px', maxWidth: 960, margin: '0 auto' }}>
            <div style={{ marginBottom: 20 }}>
              <h1 style={{ fontSize: '24px', fontWeight: 700, margin: '0 0 6px', color: '#0F172A' }}>
                Tổng quan ca trực Bảo vệ
              </h1>
              <p style={{ color: '#475569', fontSize: '13.5px', margin: 0 }}>
                Theo dõi đầu việc chờ xử lý trong ca và truy cập nhanh các nghiệp vụ hiện trường.
              </p>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: '14px',
                marginBottom: '20px',
              }}
            >
              <button
                type="button"
                onClick={() => setActiveTab('checkin')}
                style={{
                  textAlign: 'left',
                  padding: '16px 18px',
                  borderRadius: '12px',
                  border: '1px solid #E2E8F0',
                  backgroundColor: '#FFFFFF',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontSize: '12px', fontWeight: 600, color: '#475569', marginBottom: 6 }}>
                  Chờ lập biên bản nhận phòng
                </div>
                <div style={{ fontSize: '24px', fontWeight: 700, color: '#047857', marginBottom: 4 }}>
                  {pendingCheckinCount}
                </div>
                <div style={{ fontSize: '12px', color: '#047857', fontWeight: 600 }}>Mở Check-in →</div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('checkin-list')}
                style={{
                  textAlign: 'left',
                  padding: '16px 18px',
                  borderRadius: '12px',
                  border: pendingGuardConfirmCount > 0 ? '1px solid #A5B4FC' : '1px solid #E2E8F0',
                  backgroundColor: pendingGuardConfirmCount > 0 ? '#EEF2FF' : '#FFFFFF',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontSize: '12px', fontWeight: 600, color: '#3730A3', marginBottom: 6 }}>
                  Chờ xác nhận sau xử lý sự cố
                </div>
                <div style={{ fontSize: '24px', fontWeight: 700, color: '#3730A3', marginBottom: 4 }}>
                  {pendingGuardConfirmCount}
                </div>
                <div style={{ fontSize: '12px', color: '#3730A3', fontWeight: 600 }}>Xác nhận biên bản →</div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('bed-transfer')}
                style={{
                  textAlign: 'left',
                  padding: '16px 18px',
                  borderRadius: '12px',
                  border: '1px solid #E2E8F0',
                  backgroundColor: '#FFFFFF',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontSize: '12px', fontWeight: 600, color: '#475569', marginBottom: 6 }}>
                  Chờ kiểm tra trả / chuyển giường
                </div>
                <div style={{ fontSize: '24px', fontWeight: 700, color: '#C2410C', marginBottom: 4 }}>
                  {pendingTransferCount}
                </div>
                <div style={{ fontSize: '12px', color: '#C2410C', fontWeight: 600 }}>Kiểm tra phòng cũ →</div>
              </button>
            </div>

            <div
              style={{
                display: 'flex',
                gap: '10px',
                flexWrap: 'wrap',
                marginBottom: '24px',
              }}
            >
              <button
                type="button"
                onClick={() => setActiveTab('ew')}
                style={{
                  padding: '10px 16px',
                  borderRadius: '8px',
                  border: '1px solid #CBD5E1',
                  backgroundColor: '#FFFFFF',
                  color: '#0F172A',
                  fontWeight: 600,
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                Chụp ảnh công tơ điện – nước (AI)
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('create')}
                style={{
                  padding: '10px 16px',
                  borderRadius: '8px',
                  border: '1px solid #CBD5E1',
                  backgroundColor: '#FFFFFF',
                  color: '#0F172A',
                  fontWeight: 600,
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                Lập biên bản vi phạm mới
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('rooms')}
                style={{
                  padding: '10px 16px',
                  borderRadius: '8px',
                  border: '1px solid #CBD5E1',
                  backgroundColor: '#FFFFFF',
                  color: '#0F172A',
                  fontWeight: 600,
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                Tra cứu phòng &amp; sinh viên
              </button>
            </div>

            <div
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: '14px',
                border: '1px solid #E2E8F0',
                padding: '24px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '16px', flexWrap: 'wrap' }}>
                <div
                  style={{
                    width: '52px',
                    height: '52px',
                    borderRadius: '50%',
                    backgroundColor: '#ECFDF5',
                    color: '#047857',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  </svg>
                </div>
                <div>
                  <h2 style={{ fontSize: '18px', fontWeight: 700, margin: '0 0 4px', color: '#0F172A' }}>
                    {currentUser?.fullName || 'Cán bộ bảo vệ'}
                  </h2>
                  <p style={{ color: '#475569', fontSize: '13px', margin: 0 }}>
                    Đội an ninh trật tự &amp; vận hành Ký túc xá FUD
                  </p>
                </div>
              </div>

              <div
                style={{
                  backgroundColor: '#F8FAFC',
                  borderRadius: '10px',
                  padding: '14px 18px',
                  fontSize: '13px',
                  lineHeight: 1.8,
                  color: '#334155',
                }}
              >
                <div><strong>Mã cán bộ:</strong> {currentUser?.code || 'Chưa cập nhật'}</div>
                <div><strong>Email công vụ:</strong> {currentUser?.email || 'Chưa cập nhật'}</div>
                {currentUser?.dormName && (
                  <div><strong>KTX phụ trách:</strong> {currentUser.dormName}</div>
                )}
                <div><strong>Ca trực:</strong> Toàn thời gian ký túc xá</div>
                <div>
                  <strong>Nhiệm vụ chính:</strong> Bàn giao nhận phòng (Check-in), kiểm tra trả phòng / chuyển giường, ghi chỉ số điện – nước, tuần tra &amp; lập biên bản vi phạm
                </div>
              </div>
            </div>

            <div
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: '14px',
                border: '1px solid #E2E8F0',
                padding: '20px 24px',
                marginTop: '16px',
              }}
            >
              <h2 style={{ fontSize: '16px', fontWeight: 700, margin: '0 0 10px', color: '#0F172A' }}>
                Hướng dẫn thao tác nhanh trong ca trực
              </h2>
              <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '13px', lineHeight: 1.75, color: '#334155' }}>
                <li>
                  <strong>Nhận phòng &amp; Bàn giao:</strong> Nếu phòng có thiết bị hư hỏng/thiếu, lập biên bản để chuyển Ban Quản lý xử lý sự cố; sau khi sửa xong, vào mục <em>Biên bản nhận phòng</em> bấm <strong>Xác nhận hoàn tất</strong>.
                </li>
                <li>
                  <strong>Trả phòng &amp; Chuyển giường:</strong> Kiểm tra hiện trạng thiết bị, chụp/nhập chỉ số điện nước cuối với sự chứng kiến 3 bên (trừ đơn hết hạn lưu trú); Ban Quản lý sẽ áp mức bồi thường nếu có hư hỏng.
                </li>
                <li>
                  <strong>Ghi chỉ số điện – nước:</strong> Mở tab <em>Chụp ảnh công tơ (AI)</em>, chụp rõ dãy số từng đồng hồ và đối chiếu lại số AI đọc trước khi bấm <strong>Lưu &amp; sang Block tiếp theo</strong>.
                </li>
                <li>
                  <strong>Ghi nhận vi phạm:</strong> Chọn đúng Block/Phòng, tích ít nhất 1 sinh viên liên quan, nhập mô tả và đính kèm tối thiểu 1 ảnh minh chứng rõ nét.
                </li>
              </ul>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
