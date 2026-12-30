import React, { useEffect, useRef, useState } from 'react';
import {
  checkinApi,
  facilityCommonApi,
  requestApi,
  type BlockItem,
  type RoomItem,
  type RoomEquipmentCheckin,
  type TransferInspectionTaskDto,
  type CheckoutInspectionTaskDto,
} from '../../services/api';
import { formatDateTime } from '../../utils/dateUtils';
import { removeVietnameseTones } from '../../utils/textUtils';
import { useRealtimeRefresh } from '../../utils/useRealtimeRefresh';
import { MeterPhotoScanner } from '../../components/MeterPhotoScanner';
import { ImageLightboxModal } from '../../components/ImageLightboxModal';
import { InspectionConfirmationPanel } from '../../components/InspectionConfirmationPanel';
import { Pagination } from '../../components/Pagination';
import '../../styles/checkin.css';
import '../../styles/violation.css';

interface EditableTransferEquipment extends RoomEquipmentCheckin {
  itemCondition: 'Good' | 'Damaged' | 'Missing';
  description: string;
  compensationAmount: number;
}

type UnifiedInspectionTask = TransferInspectionTaskDto & {
  taskType: 'BedTransfer' | 'Checkout';
  isExpiredStayCheckout?: boolean;
};

function mapCheckoutToUnifiedTask(co: CheckoutInspectionTaskDto): UnifiedInspectionTask {
  return {
    taskType: 'Checkout',
    isExpiredStayCheckout: Boolean(co.isExpiredStayCheckout),
    requestId: co.requestId,
    requestCode: co.requestCode,
    status: co.status,
    studentId: co.studentId,
    studentName: co.studentName,
    studentCode: co.studentCode,
    studentPhone: co.studentPhone,
    fromResidencyId: co.residencyId,
    fromDormName: co.dormName,
    fromBlockName: co.blockName,
    fromRoomId: co.roomId,
    fromRoomNumber: co.roomNumber,
    fromBedId: co.bedId,
    fromBedCode: co.bedCode,
    toDormName: '',
    toBlockName: '',
    toRoomNumber: '',
    toBedCode: '',
    transferDate: co.expectedCheckOutDate,
    transferReason: co.reason,
    assignedGuardId: co.assignedGuardId,
    assignedGuardName: co.assignedGuardName,
    previousElectricityReading: co.previousElectricityReading,
    previousWaterReading: co.previousWaterReading,
    electricityUnitPrice: co.electricityUnitPrice,
    waterUnitPrice: co.waterUnitPrice,
    activeResidentCount: co.activeResidentCount,
    handoverCompleted: co.handoverCompleted,
    handover: co.handover,
    meterReadings: co.meterReadings,
  };
}

const CONDITION_LABELS: Record<'Good' | 'Damaged' | 'Missing', string> = {
  Good: 'Bình thường / Tốt',
  Damaged: 'Hư hỏng',
  Missing: 'Thiếu / Mất',
};

const PAGE_SIZE = 10;

const formatVnd = (amount?: number) =>
  amount !== undefined && amount !== null
    ? `${Number(amount).toLocaleString('vi-VN')} đ`
    : '0 đ';

interface GuardBedTransferPageProps {
  mode?: 'pending' | 'history';
}

export const GuardBedTransferPage: React.FC<GuardBedTransferPageProps> = ({ mode = 'pending' }) => {
  const [tasks, setTasks] = useState<UnifiedInspectionTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedTask, setSelectedTask] = useState<UnifiedInspectionTask | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [blocks, setBlocks] = useState<BlockItem[]>([]);
  const [rooms, setRooms] = useState<RoomItem[]>([]);
  const [selectedBlockId, setSelectedBlockId] = useState<string>('');
  const [selectedRoomId, setSelectedRoomId] = useState<string>('');
  const [searchKeyword, setSearchKeyword] = useState<string>('');

  const [equipments, setEquipments] = useState<EditableTransferEquipment[]>([]);
  const [loadingEquip, setLoadingEquip] = useState(false);

  const [currElectricity, setCurrElectricity] = useState<string>('0');
  const [currWater, setCurrWater] = useState<string>('0');
  const [elecEvidenceUrl, setElecEvidenceUrl] = useState<string>('');
  const [waterEvidenceUrl, setWaterEvidenceUrl] = useState<string>('');
  const [lightboxImage, setLightboxImage] = useState<{ url: string; title: string; subtitle?: string } | null>(null);
  const [note, setNote] = useState('');
  const [belongingsCleared, setBelongingsCleared] = useState(false);
  const [guardConfirmed, setGuardConfirmed] = useState(false);
  const [studentConfirmationToken, setStudentConfirmationToken] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [modalError, setModalError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [confirmCloseModal, setConfirmCloseModal] = useState(false);
  const modalErrorRef = useRef<HTMLDivElement | null>(null);

  const loadTasks = async (showLoadingIndicator = true) => {
    if (showLoadingIndicator) {
      setLoading(true);
      setErrorMsg('');
    }
    try {
      const [transferRes, checkoutRes] = await Promise.allSettled([
        requestApi.getGuardTransferTasks(),
        requestApi.getGuardCheckoutTasks(),
      ]);

      const transferList = transferRes.status === 'fulfilled' ? transferRes.value : [];
      const checkoutList = checkoutRes.status === 'fulfilled' ? checkoutRes.value : [];

      if (transferRes.status === 'fulfilled' || checkoutRes.status === 'fulfilled') {
        const unified: UnifiedInspectionTask[] = [
          ...checkoutList.map(mapCheckoutToUnifiedTask),
          ...transferList.map((t) => ({ ...t, taskType: 'BedTransfer' as const })),
        ];
        setTasks(unified);
      }

      if (transferRes.status === 'rejected' || checkoutRes.status === 'rejected') {
        if (showLoadingIndicator) {
          const failedReason =
            (transferRes.status === 'rejected' && transferRes.reason instanceof Error && transferRes.reason.message) ||
            (checkoutRes.status === 'rejected' && checkoutRes.reason instanceof Error && checkoutRes.reason.message) ||
            'Không thể tải đầy đủ danh sách nhiệm vụ kiểm tra trả phòng / chuyển giường.';
          setErrorMsg(failedReason);
        }
      } else {
        setErrorMsg('');
      }
    } catch (err: unknown) {
      if (showLoadingIndicator) {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể tải danh sách nhiệm vụ kiểm tra trả phòng.');
      }
    } finally {
      if (showLoadingIndicator) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    facilityCommonApi
      .getBlocks()
      .then((data) => setBlocks(data || []))
      .catch(() => setBlocks([]));
  }, []);

  useEffect(() => {
    if (!selectedBlockId) {
      setRooms([]);
      setSelectedRoomId('');
      return;
    }
    facilityCommonApi
      .getRoomsByBlock(parseInt(selectedBlockId, 10))
      .then((data) => {
        setRooms(data || []);
        setSelectedRoomId('');
      })
      .catch(() => {
        setRooms([]);
        setSelectedRoomId('');
      });
  }, [selectedBlockId]);

  useEffect(() => {
    void loadTasks(true);
  }, []);

  useRealtimeRefresh(['Request'], () => {
    void loadTasks(false);
  });

  useEffect(() => {
    setCurrentPage(1);
    setSelectedTask(null);
    setModalError('');
  }, [mode]);

  const closeModal = () => {
    if (submitting) return;
    setSelectedTask(null);
    setModalError('');
    setElecEvidenceUrl('');
    setWaterEvidenceUrl('');
    setConfirmCloseModal(false);
    setGuardConfirmed(false);
    setStudentConfirmationToken('');
  };

  const isInspectionDirty =
    Boolean(selectedTask && !selectedTask.handoverCompleted) &&
    (note.trim() !== '' ||
      belongingsCleared ||
      guardConfirmed ||
      Boolean(studentConfirmationToken) ||
      Boolean(elecEvidenceUrl) ||
      Boolean(waterEvidenceUrl) ||
      currElectricity !== String(selectedTask?.previousElectricityReading ?? 0) ||
      currWater !== String(selectedTask?.previousWaterReading ?? 0) ||
      equipments.some((e) => e.itemCondition !== 'Good' || e.description.trim() !== ''));

  const requestCloseModal = () => {
    if (submitting) return;
    if (isInspectionDirty && !confirmCloseModal) {
      setConfirmCloseModal(true);
      return;
    }
    closeModal();
  };

  useEffect(() => {
    if (!selectedTask) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        if (isInspectionDirty && !confirmCloseModal) {
          setConfirmCloseModal(true);
        } else {
          setSelectedTask(null);
          setModalError('');
          setElecEvidenceUrl('');
          setWaterEvidenceUrl('');
          setConfirmCloseModal(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedTask, submitting, isInspectionDirty, confirmCloseModal]);

  useEffect(() => {
    if (modalError) {
      requestAnimationFrame(() => {
        modalErrorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
  }, [modalError]);

  const handleSelectTask = async (task: UnifiedInspectionTask) => {
    setSelectedTask(task);
    setModalError('');
    setConfirmCloseModal(false);
    setSuccessMsg('');
    setNote('');
    setBelongingsCleared(false);
    setGuardConfirmed(false);
    setStudentConfirmationToken('');
    setCurrElectricity(String(task.previousElectricityReading ?? 0));
    setCurrWater(String(task.previousWaterReading ?? 0));
    setElecEvidenceUrl('');
    setWaterEvidenceUrl('');

    if (!task.handoverCompleted) {
      setLoadingEquip(true);
      try {
        const eqList = await checkinApi.getRoomEquipments(task.fromRoomId, task.fromBedId);
        setEquipments(
          eqList.map((eq) => {
            const cond = eq.currentCondition as string;
            const mapped: 'Good' | 'Damaged' | 'Missing' =
              cond === 'Broken' || cond === 'Damaged'
                ? 'Damaged'
                : cond === 'Missing'
                  ? 'Missing'
                  : 'Good';
            return {
              ...eq,
              itemCondition: mapped,
              description: '',
              compensationAmount: 0,
            };
          })
        );
      } catch (err: unknown) {
        setModalError(err instanceof Error ? err.message : 'Không thể tải danh mục thiết bị phòng cũ.');
        setEquipments([]);
      } finally {
        setLoadingEquip(false);
      }
    } else {
      setEquipments([]);
    }
  };

  const updateEquipField = (
    equipmentId: number,
    patch: Partial<Pick<EditableTransferEquipment, 'itemCondition' | 'description' | 'compensationAmount'>>
  ) => {
    setEquipments((prev) =>
      prev.map((item) => {
        if (item.equipmentId !== equipmentId) return item;
        const next = { ...item, ...patch };
        if (next.itemCondition === 'Good') {
          next.compensationAmount = 0;
        }
        return next;
      })
    );
  };

  const isExpiredStay = Boolean(selectedTask?.isExpiredStayCheckout);
  const needsBelongingsCheck = selectedTask?.taskType === 'Checkout' && !isExpiredStay;
  const isStudentConfirmRequired = !isExpiredStay;
  const canSubmitInspection =
    Boolean(selectedTask) &&
    !submitting &&
    !loadingEquip &&
    guardConfirmed &&
    (!isStudentConfirmRequired || Boolean(studentConfirmationToken)) &&
    (!needsBelongingsCheck || belongingsCleared);

  const handleSubmitInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTask) return;

    const elecVal = Number(currElectricity);
    const waterVal = Number(currWater);

    if (Number.isNaN(elecVal) || elecVal < selectedTask.previousElectricityReading) {
      setModalError(`Chỉ số điện hiện tại phải >= chỉ số cũ (${selectedTask.previousElectricityReading}).`);
      return;
    }
    if (Number.isNaN(waterVal) || waterVal < selectedTask.previousWaterReading) {
      setModalError(`Chỉ số nước hiện tại phải >= chỉ số cũ (${selectedTask.previousWaterReading}).`);
      return;
    }
    if (
      selectedTask.taskType === 'Checkout' &&
      !selectedTask.isExpiredStayCheckout &&
      !belongingsCleared
    ) {
      setModalError('Bắt buộc xác nhận sinh viên đã dọn sạch toàn bộ đồ đạc cá nhân trước khi nộp biên bản trả phòng.');
      return;
    }
    if (!guardConfirmed) {
      setModalError('Vui lòng nhấn nút xác nhận của Bảo vệ trước khi hoàn tất kiểm tra.');
      return;
    }
    if (!selectedTask.isExpiredStayCheckout && !studentConfirmationToken) {
      setModalError('Vui lòng để Sinh viên nhập đúng mật khẩu để xác nhận trước khi hoàn tất kiểm tra.');
      return;
    }

    setSubmitting(true);
    setModalError('');
    setSuccessMsg('');
    try {
      const commonItems = equipments.map((eq) => ({
        equipmentId: eq.equipmentId,
        itemCondition: eq.itemCondition,
        description: eq.description.trim() || undefined,
        compensationAmount: eq.itemCondition === 'Good' ? 0 : Math.max(0, Number(eq.compensationAmount) || 0),
      }));

      if (selectedTask.taskType === 'Checkout') {
        const updated = await requestApi.submitCheckoutInspection(selectedTask.requestId, {
          belongingsCleared: selectedTask.isExpiredStayCheckout ? Boolean(belongingsCleared) : true,
          guardConfirmed,
          studentConfirmationToken: selectedTask.isExpiredStayCheckout
            ? undefined
            : studentConfirmationToken,
          currentElectricityReading: elecVal,
          currentWaterReading: waterVal,
          electricityEvidenceImageUrl: elecEvidenceUrl || undefined,
          waterEvidenceImageUrl: waterEvidenceUrl || undefined,
          note: note.trim() || undefined,
          items: commonItems,
        });
        setSuccessMsg(
          `Đã lập biên bản kiểm tra trả phòng & chốt điện/nước cho đơn ${updated.requestCode}. Dữ liệu đã gửi tới Quản lý để chốt trả phòng và xuất hóa đơn.`
        );
      } else {
        const updated = await requestApi.submitTransferInspection(selectedTask.requestId, {
          guardConfirmed,
          studentConfirmationToken,
          currentElectricityReading: elecVal,
          currentWaterReading: waterVal,
          electricityEvidenceImageUrl: elecEvidenceUrl || undefined,
          waterEvidenceImageUrl: waterEvidenceUrl || undefined,
          note: note.trim() || undefined,
          items: commonItems,
        });
        setSuccessMsg(
          `Đã lập biên bản kiểm tra và chốt điện/nước cho đơn ${updated.requestCode}. Dữ liệu đã gửi tới Quản lý để phát hành hóa đơn và chuyển giường.`
        );
      }
      setSelectedTask(null);
      setModalError('');
      await loadTasks();
      window.dispatchEvent(new Event('UDM:badges-updated'));
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'Lỗi khi gửi biên bản kiểm tra.');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedBlock = blocks.find((b) => String(b.id) === selectedBlockId);
  const normalizedKeyword = removeVietnameseTones(searchKeyword.trim());

  const visibleTasks = tasks.filter((t) => {
    if (mode === 'pending' ? t.handoverCompleted : !t.handoverCompleted) {
      return false;
    }
    if (selectedBlockId && selectedBlock) {
      const matchesBlockRoom = rooms.length > 0 && rooms.some((r) => r.id === t.fromRoomId);
      const matchesBlockName =
        t.fromBlockName === selectedBlock.name ||
        (Boolean(selectedBlock.code) && t.fromBlockName === selectedBlock.code);
      if (!matchesBlockRoom && !matchesBlockName) {
        return false;
      }
    }
    if (selectedRoomId && t.fromRoomId !== Number(selectedRoomId)) {
      return false;
    }
    if (normalizedKeyword) {
      const haystack = removeVietnameseTones(
        `${t.studentCode || ''} ${t.studentName || ''} ${t.fromRoomNumber || ''} ${t.fromBedCode || ''} ${t.requestCode || ''}`
      );
      if (!haystack.includes(normalizedKeyword)) {
        return false;
      }
    }
    return true;
  });
  const totalPages = Math.max(1, Math.ceil(visibleTasks.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pagedTasks = visibleTasks.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const elecDelta = selectedTask
    ? Math.max(0, (Number(currElectricity) || 0) - selectedTask.previousElectricityReading)
    : 0;
  const waterDelta = selectedTask
    ? Math.max(0, (Number(currWater) || 0) - selectedTask.previousWaterReading)
    : 0;
  const residentDivisor = Math.max(1, selectedTask?.activeResidentCount || 1);
  const isTransferTask = selectedTask?.taskType === 'BedTransfer';
  const elecFreeQuota = isTransferTask ? (selectedTask?.electricityFreeQuota ?? 50) : 0;
  const waterFreeQuota = isTransferTask ? (selectedTask?.waterFreeQuota ?? 3) : 0;
  const elecPerStudent = elecDelta / residentDivisor;
  const waterPerStudent = waterDelta / residentDivisor;
  const elecBillable = isTransferTask
    ? Math.max(0, Math.round((elecPerStudent - elecFreeQuota) * 100) / 100)
    : elecPerStudent;
  const waterBillable = isTransferTask
    ? Math.max(0, Math.round((waterPerStudent - waterFreeQuota) * 100) / 100)
    : waterPerStudent;
  const estElecShare = selectedTask
    ? Math.round(elecBillable * (selectedTask.electricityUnitPrice || 0))
    : 0;
  const estWaterShare = selectedTask
    ? Math.round(waterBillable * (selectedTask.waterUnitPrice || 0))
    : 0;
  const damagedOrMissingCount = equipments.filter((item) => item.itemCondition !== 'Good').length;

  return (
    <div className="checkin-page-wrapper">
      <div className="checkin-header">
        <div>
          <h1>
            {mode === 'pending'
              ? 'Trả phòng & Chuyển giường'
              : 'Biên bản Trả phòng & Chuyển giường'}
          </h1>
          <p>
            {mode === 'pending'
              ? 'Kiểm tra thiết bị phòng/giường cũ, chốt chỉ số điện nước cuối với sự xác nhận của Sinh viên và Bảo vệ trước khi Quản lý xuất hóa đơn.'
              : 'Tra cứu các biên bản kiểm tra thiết bị và chốt chỉ số điện nước trả phòng / chuyển giường đã lập.'}
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => void loadTasks(true)}
          disabled={loading}
          style={{ padding: '8px 14px', borderRadius: 8, cursor: 'pointer' }}
        >
          {loading ? 'Đang tải...' : 'Làm mới'}
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          style={{
            background: '#FEF2F2',
            border: '1px solid #FECACA',
            color: '#991B1B',
            padding: '10px 14px',
            borderRadius: 8,
            marginBottom: 14,
            fontSize: 13,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => void loadTasks(true)}
            style={{
              padding: '5px 12px',
              borderRadius: 6,
              border: '1px solid #F87171',
              background: '#FFFFFF',
              color: '#991B1B',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Thử lại
          </button>
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          style={{
            background: '#ECFDF5',
            border: '1px solid #A7F3D0',
            color: '#065F46',
            padding: '10px 14px',
            borderRadius: 8,
            marginBottom: 14,
            fontSize: 13,
          }}
        >
          {successMsg}
        </div>
      )}

      <div className="checkin-filter-card">
        <div className="checkin-filter-row">
          <div>
            <label htmlFor="transfer-filter-block" className="violation-label">Block</label>
            <select
              id="transfer-filter-block"
              className="violation-select"
              value={selectedBlockId}
              onChange={(e) => {
                setSelectedBlockId(e.target.value);
                setCurrentPage(1);
              }}
            >
              <option value="">-- Tất cả các Block --</option>
              {blocks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="transfer-filter-room" className="violation-label">Phòng</label>
            <select
              id="transfer-filter-room"
              className="violation-select"
              value={selectedRoomId}
              onChange={(e) => {
                setSelectedRoomId(e.target.value);
                setCurrentPage(1);
              }}
              disabled={!selectedBlockId}
            >
              <option value="">-- Tất cả Phòng --</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  Phòng {r.roomNumber}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="transfer-filter-keyword" className="violation-label">Tìm theo MSSV, Họ tên hoặc Số phòng</label>
            <input
              id="transfer-filter-keyword"
              type="text"
              className="violation-input"
              placeholder="VD: SE170002, Hoàng Nữ Sinh, 202..."
              value={searchKeyword}
              onChange={(e) => {
                setSearchKeyword(e.target.value);
                setCurrentPage(1);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  setCurrentPage(1);
                  void loadTasks(true);
                }
              }}
            />
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setCurrentPage(1);
                void loadTasks(true);
              }}
            >
              {loading ? 'Đang tải...' : 'Tìm kiếm'}
            </button>
            {(selectedBlockId || selectedRoomId || searchKeyword.trim()) && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setSelectedBlockId('');
                  setSelectedRoomId('');
                  setSearchKeyword('');
                  setCurrentPage(1);
                }}
              >
                Đặt lại lọc
              </button>
            )}
          </div>
        </div>

        <div style={{ marginTop: 16 }}>
          <div className="violation-label">
            {mode === 'pending'
              ? `Danh sách đơn trả phòng / chuyển giường chờ kiểm tra (${visibleTasks.length})`
              : `Danh sách biên bản trả phòng / chuyển giường đã lập (${visibleTasks.length})`}
          </div>
          {loading ? (
            <p style={{ color: '#64748B', fontSize: 13 }}>Đang tải danh sách đơn được phân công...</p>
          ) : visibleTasks.length === 0 ? (
            <p style={{ color: '#64748B', fontSize: 13, margin: 0 }}>
              {mode === 'pending'
                ? 'Không có đơn trả phòng hoặc chuyển giường nào đang chờ kiểm tra theo bộ lọc hiện tại.'
                : 'Không có biên bản kiểm tra trả phòng / chuyển giường nào theo bộ lọc hiện tại.'}
            </p>
          ) : (
            <>
              <div className="checkin-pending-table-wrap">
            <table className="checkin-pending-table">
              <thead>
                <tr>
                  <th>Mã đơn / Loại</th>
                  <th>Sinh viên</th>
                  <th>Phòng / Giường kiểm tra</th>
                  <th>Đích đến / Hình thức</th>
                  <th>Ngày dự kiến</th>
                  <th>Trạng thái kiểm tra</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {pagedTasks.map((t) => {
                  const isSelected =
                    selectedTask?.requestId === t.requestId && selectedTask?.taskType === t.taskType;
                  return (
                    <tr
                      key={`${t.taskType}-${t.requestId}`}
                      className={isSelected ? 'selected-row' : undefined}
                      tabIndex={0}
                      onClick={() => handleSelectTask(t)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelectTask(t);
                        }
                      }}
                      style={{ cursor: 'pointer' }}
                    >
                      <td>
                        <div style={{ fontWeight: 600 }}>{t.requestCode}</div>
                        <span
                          style={{
                            display: 'inline-block',
                            marginTop: 3,
                            padding: '2px 7px',
                            borderRadius: 999,
                            fontSize: 11,
                            fontWeight: 700,
                            background: t.taskType === 'Checkout' ? '#F0F9FF' : '#EFF6FF',
                            color: t.taskType === 'Checkout' ? '#0284C7' : '#1D4ED8',
                            border: `1px solid ${t.taskType === 'Checkout' ? '#FDBA74' : '#BFDBFE'}`,
                          }}
                        >
                          {t.taskType === 'Checkout'
                            ? t.isExpiredStayCheckout
                              ? 'Trả phòng · Hết hạn lưu trú'
                              : 'Trả phòng KTX'
                            : 'Chuyển giường'}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{t.studentName}</div>
                        <div style={{ fontSize: 12, color: '#64748B' }}>
                          {t.studentCode} {t.studentPhone ? `· ${t.studentPhone}` : ''}
                        </div>
                      </td>
                      <td>
                        <div>
                          {t.fromDormName} · {t.fromBlockName}
                        </div>
                        <div style={{ fontSize: 12, color: '#0369A1', fontWeight: 600 }}>
                          P.{t.fromRoomNumber} - Giường {t.fromBedCode}
                        </div>
                      </td>
                      <td>
                        {t.taskType === 'Checkout' ? (
                          <div style={{ fontSize: 12, color: '#0284C7', fontWeight: 700 }}>
                            Rời KTX (Trả giường Free)
                          </div>
                        ) : (
                          <>
                            <div>{t.toDormName} · {t.toBlockName}</div>
                            <div style={{ fontSize: 12, color: '#047857', fontWeight: 600 }}>
                              P.{t.toRoomNumber} - Giường {t.toBedCode}
                            </div>
                          </>
                        )}
                      </td>
                      <td>{t.transferDate || '—'}</td>
                      <td>
                        <span className={`checkin-status-badge ${t.handoverCompleted ? 'completed' : ''}`}>
                          {t.handoverCompleted ? 'Đã kiểm tra & chốt sổ' : 'Chờ Bảo vệ kiểm tra'}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSelectTask(t);
                          }}
                          style={{
                            padding: '6px 12px',
                            borderRadius: 6,
                            border: 'none',
                            background: t.handoverCompleted ? '#E2E8F0' : '#047857',
                            color: t.handoverCompleted ? '#1E293B' : '#FFFFFF',
                            fontWeight: 600,
                            fontSize: 12,
                            cursor: 'pointer',
                          }}
                        >
                          {t.handoverCompleted
                            ? 'Xem biên bản'
                            : t.taskType === 'Checkout'
                              ? 'Kiểm tra trả phòng'
                              : 'Kiểm tra phòng cũ'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={safePage}
            totalItems={visibleTasks.length}
            pageSize={PAGE_SIZE}
            onPageChange={setCurrentPage}
            itemName={mode === 'pending' ? 'đơn kiểm tra' : 'biên bản'}
          />
          </>
        )}
        </div>
      </div>

      {selectedTask && (
        <div
          className="checkin-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="transfer-modal-title"
          onClick={requestCloseModal}
        >
          <div className="checkin-modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="checkin-modal-header">
              <div>
                <h2 id="transfer-modal-title" className="checkin-modal-title">
                  {selectedTask.handoverCompleted
                    ? selectedTask.taskType === 'Checkout'
                      ? 'Chi tiết Biên bản Kiểm tra Trả phòng'
                      : 'Chi tiết Biên bản Kiểm tra Chuyển giường'
                    : selectedTask.taskType === 'Checkout'
                      ? 'Lập Biên bản Kiểm tra Trả phòng & Chốt Điện Nước'
                      : 'Lập Biên bản Kiểm tra Phòng cũ & Chốt Điện Nước'}{' '}
                  — {selectedTask.requestCode}
                </h2>
                <p className="checkin-modal-subtitle">
                  Sinh viên: <strong>{selectedTask.studentName} ({selectedTask.studentCode})</strong> ·{' '}
                  {selectedTask.taskType === 'Checkout'
                    ? `Trả phòng P.${selectedTask.fromRoomNumber} (Giường ${selectedTask.fromBedCode})`
                    : `Rời P.${selectedTask.fromRoomNumber} (Giường ${selectedTask.fromBedCode}) sang P.${selectedTask.toRoomNumber} (Giường ${selectedTask.toBedCode})`}
                </p>
              </div>
              <button
                type="button"
                className="checkin-modal-close"
                onClick={requestCloseModal}
                disabled={submitting}
                aria-label="Đóng"
              >
                ✕
              </button>
            </div>

            {selectedTask.handoverCompleted && selectedTask.handover ? (
              <>
                <div className="checkin-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  {modalError && <div className="violation-alert violation-alert-error">{modalError}</div>}
                  <div className="guard-summary-grid" style={{ background: '#F8FAFC', padding: 14, borderRadius: 8, border: '1px solid #E2E8F0', fontSize: 13 }}>
                    <div>
                      <div style={{ color: '#64748B' }}>Mã biên bản</div>
                      <div style={{ fontWeight: 700 }}>{selectedTask.handover.handoverCode}</div>
                    </div>
                    <div>
                      <div style={{ color: '#64748B' }}>Xác nhận bàn giao</div>
                      <div style={{ fontWeight: 700, color: '#047857' }}>
                        {selectedTask.handover.studentAcceptedFlag
                          ? 'Đã đồng thuận tại chỗ'
                          : selectedTask.isExpiredStayCheckout
                            ? 'Chốt diện hết hạn lưu trú'
                            : 'Chưa xác nhận'}
                      </div>
                    </div>
                    <div>
                      <div style={{ color: '#64748B' }}>Thời gian hoàn tất</div>
                      <div style={{ fontWeight: 600 }}>{formatDateTime(selectedTask.handover.completedTime || '')}</div>
                    </div>
                    <div>
                      <div style={{ color: '#64748B' }}>Tổng tiền bồi thường</div>
                      <div style={{ fontWeight: 700, color: '#B45309' }}>{formatVnd(selectedTask.handover.totalCompensation)}</div>
                    </div>
                  </div>

                  <div>
                    <h3 style={{ fontSize: 14, marginBottom: 8 }}>Chỉ số Điện & Nước đã chốt</h3>
                    <div className="checkin-pending-table-wrap">
                      <table className="checkin-pending-table">
                        <thead>
                          <tr>
                            <th>Loại đồng hồ</th>
                            <th>Chỉ số cũ</th>
                            <th>Chỉ số chốt</th>
                            <th>Tiêu thụ phòng</th>
                            {selectedTask.taskType === 'BedTransfer' && (
                              <>
                                <th>Định mức/SV</th>
                                <th>Tính tiền/SV</th>
                              </>
                            )}
                            <th>Đơn giá</th>
                            <th>Chia {selectedTask.activeResidentCount} SV trong phòng</th>
                            <th>Ảnh công tơ</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedTask.meterReadings.map((mr) => {
                            const unit = mr.meterType === 'Electricity' ? 'kWh' : 'm³';
                            return (
                            <tr key={mr.id}>
                              <td style={{ fontWeight: 600 }}>{mr.meterType === 'Electricity' ? 'Điện (kWh)' : 'Nước (m³)'}</td>
                              <td>{mr.previousValue}</td>
                              <td style={{ fontWeight: 600 }}>{mr.currentValue}</td>
                              <td>{mr.consumption}</td>
                              {selectedTask.taskType === 'BedTransfer' && (
                                <>
                                  <td style={{ color: '#047857', fontWeight: 600 }}>{mr.freeQuota ?? 0} {unit}</td>
                                  <td>{mr.billableConsumption ?? 0} {unit}</td>
                                </>
                              )}
                              <td>{formatVnd(mr.unitPrice)}</td>
                              <td style={{ fontWeight: 700, color: '#0369A1' }}>{formatVnd(mr.studentShareCost)}</td>
                              <td>
                                {mr.evidenceImageUrl ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setLightboxImage({
                                        url: mr.evidenceImageUrl!,
                                        title: `Ảnh công tơ ${mr.meterType === 'Electricity' ? 'Điện' : 'Nước'} — P.${selectedTask.fromRoomNumber}`,
                                        subtitle: `Chỉ số: ${mr.previousValue} → ${mr.currentValue}`,
                                      })
                                    }
                                    style={{
                                      padding: '3px 9px',
                                      borderRadius: 6,
                                      border: '1px solid #BFDBFE',
                                      background: '#EFF6FF',
                                      color: '#1D4ED8',
                                      fontSize: 11,
                                      fontWeight: 600,
                                      cursor: 'pointer',
                                    }}
                                  >
                                    Xem ảnh
                                  </button>
                                ) : (
                                  <span style={{ color: '#475569' }}>—</span>
                                )}
                              </td>
                            </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div>
                    <h3 style={{ fontSize: 14, marginBottom: 8 }}>Kết quả kiểm tra thiết bị</h3>
                    <div className="checkin-pending-table-wrap">
                      <table className="checkin-pending-table">
                        <thead>
                          <tr>
                            <th>Mã TS</th>
                            <th>Tên thiết bị</th>
                            <th>Tình trạng</th>
                            <th>Ghi chú</th>
                            <th>Bồi thường</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedTask.handover.items.map((item) => (
                            <tr key={item.id}>
                              <td>{item.equipmentCode}</td>
                              <td>{item.equipmentName} ({item.category})</td>
                              <td>{CONDITION_LABELS[item.itemCondition as keyof typeof CONDITION_LABELS] || item.itemCondition}</td>
                              <td>{item.description || '—'}</td>
                              <td style={{ fontWeight: 600, color: item.compensationAmount > 0 ? '#DC2626' : '#0F172A' }}>
                                {formatVnd(item.compensationAmount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {selectedTask.handover.inspectionNote && (
                    <div style={{ fontSize: 13, background: '#F8FAFC', padding: 12, borderRadius: 8 }}>
                      <strong>Ghi chú bàn giao:</strong> {selectedTask.handover.inspectionNote}
                    </div>
                  )}
                </div>

                <div className="checkin-modal-footer">
                  <button
                    type="button"
                    onClick={closeModal}
                    style={{ padding: '9px 16px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#FFFFFF', cursor: 'pointer' }}
                  >
                    Đóng
                  </button>
                </div>
              </>
            ) : (
              <form className="checkin-modal-form" onSubmit={handleSubmitInspection}>
                <div className="checkin-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                  {modalError && (
                    <div
                      ref={modalErrorRef}
                      role="alert"
                      style={{
                        background: '#FEF2F2',
                        border: '1px solid #FECACA',
                        color: '#991B1B',
                        padding: '10px 14px',
                        borderRadius: 8,
                        fontSize: 13,
                      }}
                    >
                      {modalError}
                    </div>
                  )}

                  <div className="guard-meter-grid">
                    <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: 14 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10, color: '#0F172A' }}>
                        Chốt chỉ số Điện (P.{selectedTask.fromRoomNumber})
                      </div>
                      <div style={{ fontSize: 12, color: '#64748B', marginBottom: 8 }}>
                        Chỉ số gần nhất: <strong>{selectedTask.previousElectricityReading} kWh</strong> · Đơn giá: <strong>{formatVnd(selectedTask.electricityUnitPrice)}/kWh</strong>
                      </div>
                      <div style={{ marginBottom: 10 }}>
                        <MeterPhotoScanner
                          expectedMeterType="Electricity"
                          previousValue={selectedTask.previousElectricityReading}
                          saveEvidence
                          disabled={submitting}
                          label={`P.${selectedTask.fromRoomNumber}`}
                          existingImageUrl={elecEvidenceUrl || undefined}
                          onScanned={(res) => {
                            if (res.readingValue !== undefined) {
                              setCurrElectricity(String(res.readingValue));
                            }
                            if (res.evidenceImageUrl) {
                              setElecEvidenceUrl(res.evidenceImageUrl);
                            }
                          }}
                        />
                      </div>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                        Chỉ số điện hiện tại (kWh) <span style={{ color: '#DC2626' }}>*</span>
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={selectedTask.previousElectricityReading}
                        value={currElectricity}
                        onChange={(e) => setCurrElectricity(e.target.value)}
                        required
                        style={{ width: '100%', padding: '8px 10px', borderRadius: 6, border: '1px solid #CBD5E1' }}
                      />
                      <div style={{ fontSize: 12, marginTop: 8, color: '#0369A1' }}>
                        Tiêu thụ: <strong>{elecDelta.toFixed(2)} kWh</strong>
                        {isTransferTask ? (
                          <>
                            {' '}· ĐM còn lại: <strong>{elecFreeQuota} kWh/SV</strong> · Tính tiền: <strong>{elecBillable.toFixed(2)} kWh/SV</strong> · Tạm tính: <strong>{formatVnd(estElecShare)}</strong>
                          </>
                        ) : (
                          <>
                            {' '}· Chia {residentDivisor} SV: <strong>{formatVnd(estElecShare)}</strong>
                          </>
                        )}
                      </div>
                    </div>

                    <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: 14 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10, color: '#0F172A' }}>
                        Chốt chỉ số Nước (P.{selectedTask.fromRoomNumber})
                      </div>
                      <div style={{ fontSize: 12, color: '#64748B', marginBottom: 8 }}>
                        Chỉ số gần nhất: <strong>{selectedTask.previousWaterReading} m³</strong> · Đơn giá: <strong>{formatVnd(selectedTask.waterUnitPrice)}/m³</strong>
                      </div>
                      <div style={{ marginBottom: 10 }}>
                        <MeterPhotoScanner
                          expectedMeterType="Water"
                          previousValue={selectedTask.previousWaterReading}
                          saveEvidence
                          disabled={submitting}
                          label={`P.${selectedTask.fromRoomNumber}`}
                          existingImageUrl={waterEvidenceUrl || undefined}
                          onScanned={(res) => {
                            if (res.readingValue !== undefined) {
                              setCurrWater(String(res.readingValue));
                            }
                            if (res.evidenceImageUrl) {
                              setWaterEvidenceUrl(res.evidenceImageUrl);
                            }
                          }}
                        />
                      </div>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                        Chỉ số nước hiện tại (m³) <span style={{ color: '#DC2626' }}>*</span>
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={selectedTask.previousWaterReading}
                        value={currWater}
                        onChange={(e) => setCurrWater(e.target.value)}
                        required
                        style={{ width: '100%', padding: '8px 10px', borderRadius: 6, border: '1px solid #CBD5E1' }}
                      />
                      <div style={{ fontSize: 12, marginTop: 8, color: '#0369A1' }}>
                        Tiêu thụ: <strong>{waterDelta.toFixed(2)} m³</strong>
                        {isTransferTask ? (
                          <>
                            {' '}· ĐM còn lại: <strong>{waterFreeQuota} m³/SV</strong> · Tính tiền: <strong>{waterBillable.toFixed(2)} m³/SV</strong> · Tạm tính: <strong>{formatVnd(estWaterShare)}</strong>
                          </>
                        ) : (
                          <>
                            {' '}· Chia {residentDivisor} SV: <strong>{formatVnd(estWaterShare)}</strong>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div>
                    <h3 style={{ fontSize: 14, margin: '0 0 8px' }}>
                      Kiểm tra danh mục Thiết bị Phòng & Giường cũ
                    </h3>
                    {loadingEquip ? (
                      <p style={{ fontSize: 13, color: '#64748B' }}>Đang tải danh sách thiết bị...</p>
                    ) : equipments.length === 0 ? (
                      <p style={{ fontSize: 13, color: '#64748B' }}>Không có thiết bị nào gắn cho phòng/giường này.</p>
                    ) : (
                      <div className="checkin-pending-table-wrap">
                        <table className="checkin-pending-table">
                          <thead>
                            <tr>
                              <th>Mã TS</th>
                              <th>Thiết bị</th>
                              <th>Vị trí</th>
                              <th>Tình trạng kiểm tra</th>
                              <th>Ghi chú hư hỏng / mất</th>
                            </tr>
                          </thead>
                          <tbody>
                            {equipments.map((eq) => (
                              <tr key={eq.equipmentId}>
                                <td style={{ fontWeight: 600 }}>{eq.assetCode}</td>
                                <td>
                                  <div>{eq.catalogName}</div>
                                  <div style={{ fontSize: 11, color: '#64748B' }}>{eq.category}</div>
                                </td>
                                <td>{eq.bedCode ? `Giường ${eq.bedCode}` : 'Chung phòng'}</td>
                                <td>
                                  <select
                                    aria-label={`Tình trạng ${eq.catalogName} (${eq.assetCode})`}
                                    value={eq.itemCondition}
                                    onChange={(e) =>
                                      updateEquipField(eq.equipmentId, {
                                        itemCondition: e.target.value as 'Good' | 'Damaged' | 'Missing',
                                      })
                                    }
                                    style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #CBD5E1' }}
                                  >
                                    <option value="Good">Bình thường / Tốt</option>
                                    <option value="Damaged">Hư hỏng</option>
                                    <option value="Missing">Thiếu / Mất</option>
                                  </select>
                                </td>
                                <td>
                                  <input
                                    type="text"
                                    aria-label={`Ghi chú ${eq.catalogName} (${eq.assetCode})`}
                                    placeholder="Mô tả tình trạng nếu có..."
                                    value={eq.description}
                                    onChange={(e) =>
                                      updateEquipField(eq.equipmentId, { description: e.target.value })
                                    }
                                    style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid #CBD5E1' }}
                                  />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div>
                    <label htmlFor="transfer-handover-note" style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                      Ghi chú biên bản bàn giao
                    </label>
                    <textarea
                      id="transfer-handover-note"
                      rows={2}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Ghi chú thêm về hiện trạng phòng, vật dụng hoặc ý kiến các bên..."
                      style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 13 }}
                    />
                  </div>

                  <div
                    style={{
                      background: '#ECFDF5',
                      border: '1px solid #A7F3D0',
                      borderRadius: 8,
                      padding: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ fontSize: 13, color: '#065F46' }}>
                      <strong>
                        {selectedTask.taskType === 'Checkout'
                          ? 'Tạm tính tiền điện/nước phát sinh khi trả phòng:'
                          : 'Tạm tính tiền điện/nước phát sinh tại phòng cũ:'}
                      </strong>{' '}
                      Điện ({formatVnd(estElecShare)}) + Nước ({formatVnd(estWaterShare)}) ={' '}
                      <strong>{formatVnd(estElecShare + estWaterShare)}</strong>
                      {damagedOrMissingCount > 0 && (
                        <div style={{ marginTop: 4, fontSize: 12.5, color: '#9A3412' }}>
                          Ghi nhận {damagedOrMissingCount} thiết bị hư hỏng/thiếu — mức bồi thường sẽ do Ban Quản lý áp dụng theo bảng quy ước thiệt hại.
                        </div>
                      )}
                    </div>
                    {selectedTask.isExpiredStayCheckout ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div style={{ fontSize: 12.5, color: '#0369A1', background: '#F0F9FF', border: '1px solid #FDBA74', borderRadius: 6, padding: '8px 10px' }}>
                          <strong>Đơn Checkout do hết hạn lưu trú (Ban Quản lý khởi tạo):</strong> Không bắt buộc Sinh viên xác nhận và không cần tích dọn đồ; chỉ cần Bảo vệ nhấn xác nhận để chốt sổ và gửi biên bản.
                        </div>
                        <InspectionConfirmationPanel
                          studentName={selectedTask.studentName}
                          studentCode={selectedTask.studentCode}
                          guardConfirmed={guardConfirmed}
                          onToggleGuardConfirmed={() => setGuardConfirmed((prev) => !prev)}
                          studentConfirmationToken={studentConfirmationToken}
                          onVerifyStudentPassword={async (pwd) => {
                            const res = await requestApi.verifyStudentInspectionConfirmation(selectedTask.requestId, pwd);
                            return res.confirmationToken;
                          }}
                          onStudentVerified={(token) => {
                            setStudentConfirmationToken(token);
                            setModalError('');
                          }}
                          studentRequired={false}
                          resetKey={selectedTask.requestId}
                        />
                      </div>
                    ) : (
                      <>
                        {selectedTask.taskType === 'Checkout' && (
                          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, color: '#0369A1', cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={belongingsCleared}
                              onChange={(e) => setBelongingsCleared(e.target.checked)}
                            />
                            Xác nhận sinh viên đã dọn sạch toàn bộ đồ đạc cá nhân khỏi phòng/giường (Bắt buộc).
                          </label>
                        )}
                        <InspectionConfirmationPanel
                          studentName={selectedTask.studentName}
                          studentCode={selectedTask.studentCode}
                          guardConfirmed={guardConfirmed}
                          onToggleGuardConfirmed={() => setGuardConfirmed((prev) => !prev)}
                          studentConfirmationToken={studentConfirmationToken}
                          onVerifyStudentPassword={async (pwd) => {
                            const res = await requestApi.verifyStudentInspectionConfirmation(selectedTask.requestId, pwd);
                            return res.confirmationToken;
                          }}
                          onStudentVerified={(token) => {
                            setStudentConfirmationToken(token);
                            setModalError('');
                          }}
                          studentRequired={true}
                          resetKey={selectedTask.requestId}
                        />
                      </>
                    )}
                  </div>
                </div>

                {modalError && (
                  <div
                    role="alert"
                    style={{
                      margin: '0 24px 10px',
                      background: '#FEF2F2',
                      border: '1px solid #FECACA',
                      color: '#991B1B',
                      padding: '8px 12px',
                      borderRadius: 8,
                      fontSize: 12.5,
                      fontWeight: 600,
                    }}
                  >
                    {modalError}
                  </div>
                )}

                {confirmCloseModal && (
                  <div
                    role="alert"
                    style={{
                      margin: '0 24px 10px',
                      padding: '10px 14px',
                      borderRadius: 8,
                      backgroundColor: '#FFFBEB',
                      border: '1px solid #FCD34D',
                      color: '#92400E',
                      fontSize: 13,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span>Bạn có dữ liệu kiểm tra chưa lưu. Đóng ngay sẽ làm mất chỉ số và ghi chú vừa nhập.</span>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        onClick={() => setConfirmCloseModal(false)}
                        style={{ padding: '5px 12px', borderRadius: 6, border: '1px solid #CBD5E1', background: '#FFFFFF', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                      >
                        Tiếp tục kiểm tra
                      </button>
                      <button
                        type="button"
                        onClick={closeModal}
                        style={{ padding: '5px 12px', borderRadius: 6, border: 'none', background: '#B91C1C', color: '#FFFFFF', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                      >
                        Bỏ thay đổi &amp; Đóng
                      </button>
                    </div>
                  </div>
                )}

                <div className="checkin-modal-footer">
                  <button
                    type="button"
                    onClick={requestCloseModal}
                    disabled={submitting}
                    style={{ padding: '9px 16px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#FFFFFF', cursor: 'pointer' }}
                  >
                    Đóng
                  </button>
                  <button
                    type="submit"
                    disabled={!canSubmitInspection}
                    title={
                      !canSubmitInspection
                        ? 'Cần hoàn tất đầy đủ các bước xác nhận trước khi gửi biên bản'
                        : undefined
                    }
                    style={{
                      padding: '9px 18px',
                      borderRadius: 8,
                      border: 'none',
                      background: canSubmitInspection ? '#047857' : '#334155',
                      color: canSubmitInspection ? '#FFFFFF' : '#CBD5E1',
                      opacity: canSubmitInspection ? 1 : 0.65,
                      fontWeight: 700,
                      cursor: canSubmitInspection ? 'pointer' : 'not-allowed',
                      transition: 'background-color 0.15s ease, opacity 0.15s ease',
                    }}
                  >
                    {submitting ? 'Đang lưu biên bản...' : 'Hoàn tất Kiểm tra & Gửi Quản lý'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      <ImageLightboxModal
        imageUrl={lightboxImage?.url ?? null}
        title={lightboxImage?.title}
        subtitle={lightboxImage?.subtitle}
        onClose={() => setLightboxImage(null)}
      />
    </div>
  );
};
