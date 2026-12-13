import React, { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { Pagination } from '../../components/Pagination';
import {
  checkinApi,
  facilityCommonApi,
  type BlockItem,
  type RoomItem,
  type PendingCheckinStudent,
  type RoomEquipmentCheckin,
  type CheckinHandoverDetail,
} from '../../services/api';
import { useRealtimeRefresh } from '../../utils/useRealtimeRefresh';
import '../../styles/checkin.css';
import '../../styles/violation.css';

interface GuardCheckinPageProps {
  mode: 'create' | 'history';
  onNavigateHistory?: () => void;
}

interface EditableEquipItem extends RoomEquipmentCheckin {
  itemCondition: 'Good' | 'Damaged' | 'Missing';
  handoverNote: string;
}

const CONDITION_LABELS: Record<'Good' | 'Damaged' | 'Missing', string> = {
  Good: 'Bình thường / Tốt',
  Damaged: 'Hư hỏng',
  Missing: 'Thiếu / Mất',
};

const DEFAULT_SYSTEM_NOTES = new Set(['Bình thường', 'Hư hỏng', 'Thiếu', 'Thiếu / Mất', 'Bình thường / Tốt', 'Tốt / Bình thường']);

const PAGE_SIZE = 10;

export const GuardCheckinPage: React.FC<GuardCheckinPageProps> = ({ mode, onNavigateHistory }) => {
  const { currentUser } = useAuth();

  // Filter states
  const [blocks, setBlocks] = useState<BlockItem[]>([]);
  const [rooms, setRooms] = useState<RoomItem[]>([]);
  const [selectedBlockId, setSelectedBlockId] = useState<string>('');
  const [selectedRoomId, setSelectedRoomId] = useState<string>('');
  const [searchKeyword, setSearchKeyword] = useState<string>('');

  // Pending students & selected student (Create mode)
  const [pendingStudents, setPendingStudents] = useState<PendingCheckinStudent[]>([]);
  const [selectedStudent, setSelectedStudent] = useState<PendingCheckinStudent | null>(null);
  const [equipItems, setEquipItems] = useState<EditableEquipItem[]>([]);

  // Extra fields on paper form (Section 2 & Other items)
  const [studentTitle, setStudentTitle] = useState<string>('Sinh viên');
  const [otherItems, setOtherItems] = useState<string>('');
  const [handoverConfirmed, setHandoverConfirmed] = useState<boolean>(false);

  // Completed / History states
  const [completedHandover, setCompletedHandover] = useState<CheckinHandoverDetail | null>(null);
  const [historyList, setHistoryList] = useState<CheckinHandoverDetail[]>([]);
  const [historyPendingOnly, setHistoryPendingOnly] = useState<boolean>(false);
  const [viewingHandover, setViewingHandover] = useState<CheckinHandoverDetail | null>(null);
  const [currentPage, setCurrentPage] = useState<number>(1);

  // UI feedback
  const [loading, setLoading] = useState<boolean>(false);
  const [loadingEquip, setLoadingEquip] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [modalErrorMsg, setModalErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');
  const [confirmCloseCreate, setConfirmCloseCreate] = useState<boolean>(false);

  // Load Blocks on mount
  useEffect(() => {
    facilityCommonApi
      .getBlocks()
      .then(data => setBlocks(data || []))
      .catch(() => setBlocks([]));
  }, []);

  // Load Rooms when Block changes
  useEffect(() => {
    if (!selectedBlockId) {
      setRooms([]);
      setSelectedRoomId('');
      return;
    }
    facilityCommonApi
      .getRoomsByBlock(parseInt(selectedBlockId, 10))
      .then(data => {
        setRooms(data || []);
        setSelectedRoomId('');
      })
      .catch(() => {
        setRooms([]);
        setSelectedRoomId('');
      });
  }, [selectedBlockId]);

  // Load Pending Students or History when filters or mode change
  const loadData = async (showLoadingIndicator = true) => {
    if (showLoadingIndicator) {
      setLoading(true);
      setErrorMsg('');
    }
    try {
      const bId = selectedBlockId ? parseInt(selectedBlockId, 10) : undefined;
      const rId = selectedRoomId ? parseInt(selectedRoomId, 10) : undefined;
      const kw = searchKeyword.trim() || undefined;

      if (mode === 'create') {
        const list = await checkinApi.getPendingStudents({ blockId: bId, roomId: rId, search: kw });
        setPendingStudents(list);
        if (
          selectedStudent &&
          !list.some(s => s.studentId === selectedStudent.studentId && s.bedId === selectedStudent.bedId)
        ) {
          setSelectedStudent(null);
          setEquipItems([]);
        }
      } else {
        const list = await checkinApi.getHistory({ blockId: bId, roomId: rId, search: kw });
        setHistoryList(list);
      }
    } catch (err: any) {
      if (showLoadingIndicator) {
        setErrorMsg(err.message || 'Không thể tải dữ liệu Check-in.');
      }
    } finally {
      if (showLoadingIndicator) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    setCurrentPage(1);
    setSelectedStudent(null);
    setCompletedHandover(null);
    setViewingHandover(null);
    setEquipItems([]);
    setModalErrorMsg('');
    setErrorMsg('');
    setSuccessMsg('');
    void loadData(true);
  }, [mode, selectedBlockId, selectedRoomId]);

  useRealtimeRefresh(['Checkin', 'Booking'], () => {
    if (!selectedStudent) {
      void loadData(false);
    }
  });

  const closeCreateModal = () => {
    if (submitting) return;
    setSelectedStudent(null);
    setCompletedHandover(null);
    setEquipItems([]);
    setHandoverConfirmed(false);
    setModalErrorMsg('');
    setConfirmCloseCreate(false);
  };

  const isCreateDirty =
    Boolean(selectedStudent && !completedHandover) &&
    (otherItems.trim() !== '' ||
      studentTitle.trim() !== 'Sinh viên' ||
      handoverConfirmed ||
      equipItems.some(
        e => e.itemCondition !== (e.currentCondition || 'Good') || e.handoverNote.trim() !== ''
      ));

  const requestCloseCreateModal = () => {
    if (submitting) return;
    if (isCreateDirty && !confirmCloseCreate) {
      setConfirmCloseCreate(true);
      return;
    }
    closeCreateModal();
  };

  const isCreateModalOpen = mode === 'create' && Boolean(selectedStudent || completedHandover);
  const isHistoryModalOpen = mode === 'history' && Boolean(viewingHandover);

  useEffect(() => {
    if (!isCreateModalOpen && !isHistoryModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || submitting) return;
      if (isCreateModalOpen) {
        if (isCreateDirty && !confirmCloseCreate) {
          setConfirmCloseCreate(true);
        } else {
          setSelectedStudent(null);
          setCompletedHandover(null);
          setEquipItems([]);
          setHandoverConfirmed(false);
          setModalErrorMsg('');
          setConfirmCloseCreate(false);
        }
      } else {
        setViewingHandover(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isCreateModalOpen, isHistoryModalOpen, submitting, isCreateDirty, confirmCloseCreate]);

  const handleSelectStudent = async (student: PendingCheckinStudent) => {
    if (student.canCheckin === false) {
      setErrorMsg(
        student.checkinBlockedReason ||
          'Bảo vệ cần hoàn tất Check-out phòng cũ cho sinh viên trước khi lập đơn Check-in.'
      );
      return;
    }

    setSelectedStudent(student);
    setCompletedHandover(null);
    setEquipItems([]);
    setStudentTitle('Sinh viên');
    setOtherItems('');
    setHandoverConfirmed(false);
    setModalErrorMsg('');
    setConfirmCloseCreate(false);
    setSuccessMsg('');
    setLoadingEquip(true);

    try {
      const eqs = await checkinApi.getRoomEquipments(student.roomId, student.bedId);
      setEquipItems(
        (eqs || []).map(e => {
          const rawNote = (e.note || '').trim();
          return {
            ...e,
            itemCondition: e.currentCondition || 'Good',
            handoverNote: DEFAULT_SYSTEM_NOTES.has(rawNote) ? '' : rawNote,
          };
        })
      );
    } catch (err: any) {
      setEquipItems([]);
      setModalErrorMsg(err.message || 'Không thể tải danh sách thiết bị của phòng.');
    } finally {
      setLoadingEquip(false);
    }
  };

  const handleConditionChange = (equipmentId: number, cond: 'Good' | 'Damaged' | 'Missing') => {
    setEquipItems(prev =>
      prev.map(item =>
        item.equipmentId === equipmentId
          ? {
            ...item,
            itemCondition: cond,
          }
          : item
      )
    );
  };

  const handleNoteChange = (equipmentId: number, note: string) => {
    setEquipItems(prev =>
      prev.map(item => (item.equipmentId === equipmentId ? { ...item, handoverNote: note } : item))
    );
  };

  const handleCompleteCheckin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent) {
      setModalErrorMsg('Vui lòng chọn một sinh viên trong danh sách chờ nhận phòng.');
      return;
    }
    if (!handoverConfirmed) {
      setModalErrorMsg('Vui lòng tích xác nhận Bảo vệ và Sinh viên đã kiểm tra thực tế và đồng thuận biên bản bàn giao.');
      return;
    }

    setSubmitting(true);
    setModalErrorMsg('');
    setSuccessMsg('');

    try {
      const result = await checkinApi.completeCheckin({
        bookingRequestId: selectedStudent.bookingRequestId,
        residencyId: selectedStudent.residencyId,
        studentId: selectedStudent.studentId,
        roomId: selectedStudent.roomId,
        bedId: selectedStudent.bedId,
        studentTitle: studentTitle.trim() || 'Sinh viên',
        otherItems: otherItems.trim() || undefined,
        items: equipItems.map(i => ({
          equipmentId: i.equipmentId,
          itemCondition: i.itemCondition,
          note: i.handoverNote.trim() || undefined,
        })),
      });

      setCompletedHandover(result);
      setSelectedStudent(null);
      setSuccessMsg(
        result.status === 'Draft'
          ? `Đã lập biên bản cho SV ${result.studentName} (${result.studentCode}). Do có thiết bị hư hỏng/thiếu nên biên bản đã chuyển Ban Quản lý xử lý sự cố!`
          : `Đã hoàn tất nhận phòng & kích hoạt giường cho SV ${result.studentName} (${result.studentCode}). Biên bản đã được lưu và chuyển Ban Quản lý kiểm tra hồ sơ!`
      );
      // Cập nhật lại danh sách chờ
      const updatedPending = await checkinApi.getPendingStudents({
        blockId: selectedBlockId ? parseInt(selectedBlockId, 10) : undefined,
        roomId: selectedRoomId ? parseInt(selectedRoomId, 10) : undefined,
        search: searchKeyword.trim() || undefined,
      });
      setPendingStudents(updatedPending);
      window.dispatchEvent(new Event('fud:badges-updated'));
    } catch (err: any) {
      setModalErrorMsg(err.message || 'Lỗi khi hoàn tất biên bản Check-in.');
    } finally {
      setSubmitting(false);
    }
  };

  const [confirmingId, setConfirmingId] = useState<number | null>(null);

  const handleGuardConfirmCheckin = async (handoverId: number) => {
    try {
      setConfirmingId(handoverId);
      setErrorMsg('');
      setSuccessMsg('');
      const updated = await checkinApi.guardConfirmCheckin(handoverId);
      setHistoryList(prev => prev.map(h => (h.id === handoverId ? updated : h)));
      if (viewingHandover?.id === handoverId) {
        setViewingHandover(updated);
      }
      if (completedHandover?.id === handoverId) {
        setCompletedHandover(updated);
      }
      setSuccessMsg(
        `Đã xác nhận hoàn tất Check-in (Confirm check-in -> Save record & Bed Occupied) cho sinh viên ${updated.studentName} (${updated.studentCode})! Biên bản đã chuyển cho Ban Quản lý kiểm tra (Check record).`
      );
      window.dispatchEvent(new Event('fud:badges-updated'));
    } catch (err: any) {
      setErrorMsg(err?.message || 'Lỗi khi xác nhận hoàn tất Check-in.');
    } finally {
      setConfirmingId(null);
    }
  };

  // Render Readonly/Printable Paper View for a completed Handover
  const renderPrintablePaper = (handover: CheckinHandoverDetail) => {
    const dt = new Date(handover.createdTime);
    const day = String(dt.getDate()).padStart(2, '0');
    const month = String(dt.getMonth() + 1).padStart(2, '0');
    const year = dt.getFullYear();

    return (
      <div className="fpt-handover-paper">
        <div className="fpt-paper-top">
          <div className="fpt-paper-top-left">
            <div className="fpt-logo-text">FPT Education</div>
            <div className="fpt-org-title">TỔ CHỨC GIÁO DỤC FPT</div>
          </div>
          <div className="fpt-paper-top-right">
            <div className="fpt-nation-title">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
            <div className="fpt-nation-sub">Độc lập - Tự do - Hạnh phúc</div>
          </div>
        </div>

        <div className="fpt-paper-banner">
          BIÊN BẢN BÀN GIAO TÀI SẢN BLOCK: {handover.blockCode || handover.blockName} — PHÒNG {handover.roomNumber} (GIƯỜNG {handover.bedCode})
        </div>

        <div className="fpt-paper-parties">
          <div className="fpt-party-heading">1 - Bên bàn giao:</div>
          <div>Ông/Bà: <strong>{handover.guardName}</strong> ({handover.guardCode})</div>
          <div>Bộ phận: An ninh - Phòng Quản lý ký túc xá.</div>

          <div className="fpt-party-heading" style={{ marginTop: 6 }}>2 – Bên nhận bàn giao:</div>
          <div>Anh/Chị: <strong>{handover.studentName}</strong></div>
          <div>MSSV(CBGV): <strong>{handover.studentCode}</strong></div>
          <div>Chức danh: <strong>{handover.studentTitle}</strong> (Phòng {handover.roomNumber} - Giường {handover.bedCode})</div>

          <div className="fpt-party-heading" style={{ marginTop: 6 }}>3 – Loại thiết bị bàn giao:</div>
        </div>

        <table className="fpt-equip-table">
          <thead>
            <tr>
              <th style={{ width: 44 }}>TT</th>
              <th>Loại thiết bị</th>
              <th style={{ width: 90 }}>Số lượng</th>
              <th style={{ width: 150 }}>Tình trạng</th>
              <th style={{ width: 200 }}>Ghi chú</th>
            </tr>
          </thead>
          <tbody>
            {handover.items.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ textAlign: 'center', fontStyle: 'italic', padding: '12px' }}>
                  Chưa có thiết bị nào được khai báo trong phòng {handover.roomNumber}
                </td>
              </tr>
            ) : (
              handover.items.map((item, idx) => {
                const condLabel = CONDITION_LABELS[item.itemCondition] || item.itemCondition;
                const cleanNote = item.note && !DEFAULT_SYSTEM_NOTES.has(item.note.trim()) ? item.note : '—';
                const isIssue = item.itemCondition !== 'Good';
                return (
                  <tr key={item.id} style={isIssue ? { backgroundColor: '#FEF2F2' } : undefined}>
                    <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                    <td>
                      <strong>{item.catalogName}</strong>{' '}
                      <span style={{ color: '#475569', fontSize: '12.5px' }}>
                        ({item.assetCode}{item.bedCode ? ` · Giường ${item.bedCode}` : ''})
                      </span>
                    </td>
                    <td style={{ textAlign: 'center' }}>{item.quantity}</td>
                    <td style={{ fontWeight: isIssue ? 700 : 500, color: isIssue ? '#DC2626' : '#0F172A' }}>
                      {condLabel}
                    </td>
                    <td style={{ color: '#334155', fontSize: '12.5px' }}>{cleanNote}</td>
                  </tr>
                );
              })
            )}

            {/* Dòng cuối: Vật dụng khác */}
            <tr>
              <td style={{ textAlign: 'center' }}>{handover.items.length + 1}</td>
              <td colSpan={4}>
                <div><strong>Vật dụng khác:</strong> {handover.otherItems || 'Không'}</div>
              </td>
            </tr>
          </tbody>
        </table>

        <div className="fpt-paper-footer">
          <div className="fpt-date-line">
            Hòa Lạc, ngày {day} tháng {month} năm {year}
          </div>
          <div className="fpt-signatures-grid">
            <div>
              <div>Người nhận bàn giao</div>
              <div className="fpt-sig-name">{handover.studentName}</div>
            </div>
            <div>
              <div>Người bàn giao</div>
              <div className="fpt-sig-name">{handover.guardName}</div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const now = new Date();
  const safePendingPage = Math.min(currentPage, Math.max(1, Math.ceil(pendingStudents.length / PAGE_SIZE)));
  const pagedPendingStudents = pendingStudents.slice(
    (safePendingPage - 1) * PAGE_SIZE,
    safePendingPage * PAGE_SIZE
  );
  const pendingConfirmCount = historyList.filter(
    h => h.workflowStage === 'PendingGuardConfirm' || h.status === 'Pending Acceptance'
  ).length;
  const displayedHistoryList = historyPendingOnly
    ? historyList.filter(
        h => h.workflowStage === 'PendingGuardConfirm' || h.status === 'Pending Acceptance'
      )
    : historyList;
  const safeHistoryPage = Math.min(currentPage, Math.max(1, Math.ceil(displayedHistoryList.length / PAGE_SIZE)));
  const pagedHistoryList = displayedHistoryList.slice(
    (safeHistoryPage - 1) * PAGE_SIZE,
    safeHistoryPage * PAGE_SIZE
  );

  return (
    <div className="checkin-page-wrapper">
      <div className="checkin-header no-print">
        <div>
          <h1>
            {mode === 'create'
              ? 'Nhận phòng & Bàn giao tài sản'
              : 'Danh sách Biên bản Nhận phòng'}
          </h1>
          <p>
            {mode === 'create'
              ? 'Kiểm tra thiết bị phòng thực tế cùng sinh viên đã có đơn đặt phòng và lập biên bản bàn giao trực tuyến'
              : 'Tra cứu và in lại biên bản bàn giao tài sản nhận phòng Ký túc xá'}
          </p>
        </div>
      </div>

      {errorMsg && <div role="alert" className="violation-alert violation-alert-error no-print">{errorMsg}</div>}
      {!isCreateModalOpen && successMsg && (
        <div role="status" className="violation-alert violation-alert-success no-print">{successMsg}</div>
      )}

      {/* Bộ lọc tìm kiếm */}
      <div className="checkin-filter-card no-print">
        <div className="checkin-filter-row">
          <div>
            <label htmlFor="checkin-filter-block" className="violation-label">Block</label>
            <select
              id="checkin-filter-block"
              className="violation-select"
              value={selectedBlockId}
              onChange={e => setSelectedBlockId(e.target.value)}
            >
              <option value="">-- Tất cả các Block --</option>
              {blocks.map(b => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="checkin-filter-room" className="violation-label">Phòng</label>
            <select
              id="checkin-filter-room"
              className="violation-select"
              value={selectedRoomId}
              onChange={e => setSelectedRoomId(e.target.value)}
              disabled={!selectedBlockId}
            >
              <option value="">-- Tất cả Phòng --</option>
              {rooms.map(r => (
                <option key={r.id} value={r.id}>
                  Phòng {r.roomNumber}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="checkin-filter-keyword" className="violation-label">Tìm theo MSSV, Họ tên hoặc Số phòng</label>
            <input
              id="checkin-filter-keyword"
              type="text"
              className="violation-input"
              placeholder="VD: SE170002, Hoàng Nữ Sinh, 202..."
              value={searchKeyword}
              onChange={e => setSearchKeyword(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  loadData();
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
                void loadData(true);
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

        {/* Danh sách sinh viên chờ Check-in (chế độ Create) */}
        {mode === 'create' && (
          <div style={{ marginTop: 16 }}>
            <div className="violation-label">
              Danh sách sinh viên có đơn đặt phòng chờ nhận phòng ({pendingStudents.length})
            </div>
            <div className="checkin-pending-table-wrap">
              <table className="checkin-pending-table">
                <thead>
                  <tr>
                    <th>MSSV</th>
                    <th>Họ và tên</th>
                    <th>Block / Phòng / Giường</th>
                    <th>Học kỳ</th>
                    <th>Trạng thái đơn</th>
                    <th style={{ width: 130, textAlign: 'right' }}>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', color: '#64748b', padding: '18px' }}>
                        Đang tải danh sách sinh viên chờ Check-in...
                      </td>
                    </tr>
                  ) : pendingStudents.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', color: '#64748b', padding: '18px' }}>
                        Không có sinh viên nào đang chờ Check-in theo bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    pagedPendingStudents.map(st => {
                      const isBlocked = st.canCheckin === false;
                      const isSelected =
                        selectedStudent?.studentId === st.studentId && selectedStudent?.bedId === st.bedId;
                      return (
                        <tr
                          key={`${st.studentId}-${st.bedId}`}
                          className={isSelected ? 'selected-row' : ''}
                          tabIndex={isBlocked ? undefined : 0}
                          onClick={() => {
                            if (!isBlocked) {
                              void handleSelectStudent(st);
                            }
                          }}
                          onKeyDown={e => {
                            if (!isBlocked && (e.key === 'Enter' || e.key === ' ')) {
                              e.preventDefault();
                              void handleSelectStudent(st);
                            }
                          }}
                          style={{
                            cursor: isBlocked ? 'not-allowed' : 'pointer',
                            backgroundColor: isBlocked ? '#FFF5F5' : undefined,
                          }}
                        >
                          <td style={{ fontWeight: 700 }}>{st.studentCode}</td>
                          <td>{st.studentName}</td>
                          <td>
                            <strong>{st.blockCode || st.blockName}</strong> · P.{st.roomNumber} · Giường{' '}
                            <strong>{st.bedCode}</strong>
                          </td>
                          <td>{st.termName}</td>
                          <td>
                            {isBlocked ? (
                              <div>
                                <span
                                  style={{
                                    display: 'inline-block',
                                    padding: '3px 9px',
                                    borderRadius: '9999px',
                                    fontSize: '11.5px',
                                    fontWeight: 700,
                                    backgroundColor: '#FEE2E2',
                                    color: '#B91C1C',
                                    border: '1px solid #FCA5A5',
                                  }}
                                >
                                  Chờ Check-out phòng cũ
                                </span>
                                {st.checkinBlockedReason && (
                                  <div style={{ fontSize: '11.5px', color: '#991B1B', marginTop: 4, lineHeight: 1.4 }}>
                                    {st.checkinBlockedReason}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="checkin-status-badge">{st.bookingStatus}</span>
                            )}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <button
                              type="button"
                              disabled={isBlocked}
                              title={isBlocked ? (st.checkinBlockedReason || 'Cần Check-out phòng cũ trước khi Check-in') : undefined}
                              className={isSelected ? 'btn-submit' : 'btn-secondary'}
                              style={{
                                padding: '5px 12px',
                                fontSize: 12,
                                opacity: isBlocked ? 0.55 : 1,
                                cursor: isBlocked ? 'not-allowed' : 'pointer',
                              }}
                              onClick={e => {
                                e.stopPropagation();
                                if (!isBlocked) {
                                  void handleSelectStudent(st);
                                }
                              }}
                            >
                              {isBlocked ? 'Chờ Check-out' : isSelected ? 'Đang chọn' : 'Chọn Check-in'}
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <Pagination
              currentPage={safePendingPage}
              totalItems={pendingStudents.length}
              pageSize={PAGE_SIZE}
              onPageChange={setCurrentPage}
              itemName="sinh viên"
            />
          </div>
        )}
      </div>

      {/* POP-UP CHẾ ĐỘ 1: LẬP / XEM BIÊN BẢN CHECK-IN */}
      {isCreateModalOpen && (
        <div
          className="checkin-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="checkin-create-modal-title"
          onClick={requestCloseCreateModal}
        >
          <div className="checkin-modal-content" onClick={e => e.stopPropagation()}>
            <div className="checkin-modal-header no-print">
              <div>
                <h2 id="checkin-create-modal-title" className="checkin-modal-title">
                  {completedHandover
                    ? `Biên bản bàn giao tài sản #BB-${String(completedHandover.id).padStart(4, '0')}`
                    : 'Lập Biên bản bàn giao tài sản'}
                </h2>
                <p className="checkin-modal-subtitle">
                  {completedHandover
                    ? `Sinh viên: ${completedHandover.studentName} (${completedHandover.studentCode}) · Phòng ${completedHandover.roomNumber} - Giường ${completedHandover.bedCode}`
                    : selectedStudent
                      ? `Sinh viên: ${selectedStudent.studentName} (${selectedStudent.studentCode}) · ${selectedStudent.blockCode || selectedStudent.blockName} · Phòng ${selectedStudent.roomNumber} - Giường ${selectedStudent.bedCode}`
                      : ''}
                </p>
              </div>
              <button
                type="button"
                className="checkin-modal-close"
                onClick={requestCloseCreateModal}
                disabled={submitting}
                aria-label="Đóng"
              >
                ✕
              </button>
            </div>

            {completedHandover ? (
              <>
                <div className="checkin-modal-body">
                  {successMsg && <div className="violation-alert violation-alert-success no-print">{successMsg}</div>}
                  {renderPrintablePaper(completedHandover)}
                </div>
                <div className="checkin-modal-footer no-print">
                  <button type="button" className="btn-secondary" onClick={closeCreateModal}>
                    Đóng
                  </button>
                  {onNavigateHistory && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        closeCreateModal();
                        onNavigateHistory();
                      }}
                    >
                      Xem danh sách biên bản
                    </button>
                  )}
                  <button type="button" className="btn-submit" onClick={() => window.print()}>
                    In biên bản bàn giao (A4)
                  </button>
                </div>
              </>
            ) : selectedStudent ? (
              <form className="checkin-modal-form" onSubmit={handleCompleteCheckin}>
                <div className="checkin-modal-body">
                  {modalErrorMsg && <div role="alert" className="violation-alert violation-alert-error no-print">{modalErrorMsg}</div>}
                  <div className="fpt-handover-paper">
                    {/* Quốc hiệu & Logo */}
                    <div className="fpt-paper-top">
                      <div className="fpt-paper-top-left">
                        <div className="fpt-logo-text">FPT Education</div>
                        <div className="fpt-org-title">TỔ CHỨC GIÁO DỤC FPT</div>
                      </div>
                      <div className="fpt-paper-top-right">
                        <div className="fpt-nation-title">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
                        <div className="fpt-nation-sub">Độc lập - Tự do - Hạnh phúc</div>
                      </div>
                    </div>

                    {/* Tiêu đề biên bản */}
                    <div className="fpt-paper-banner">
                      BIÊN BẢN BÀN GIAO TÀI SẢN BLOCK: {selectedStudent.blockCode || selectedStudent.blockName} — PHÒNG{' '}
                      {selectedStudent.roomNumber} (GIƯỜNG {selectedStudent.bedCode})
                    </div>

                    {/* Mục 1 & Mục 2 */}
                    <div className="fpt-paper-parties">
                      <div className="fpt-party-heading">1 - Bên bàn giao:</div>
                      <div>
                        Ông/Bà: <strong>{currentUser?.fullName || 'Cán bộ Bảo vệ'}</strong> ({currentUser?.code || 'GRD01'})
                      </div>
                      <div>Bộ phận: An ninh - Phòng Quản lý ký túc xá.</div>

                      <div className="fpt-party-heading" style={{ marginTop: 8 }}>
                        2 – Bên nhận bàn giao:
                      </div>
                      <div>
                        Anh/Chị: <strong>{selectedStudent.studentName}</strong>
                      </div>
                      <div>
                        MSSV(CBGV): <strong>{selectedStudent.studentCode}</strong>
                      </div>
                      <div className="fpt-party-line">
                        <label htmlFor="checkin-student-title">Chức danh:</label>
                        <input
                          id="checkin-student-title"
                          type="text"
                          className="fpt-inline-input"
                          value={studentTitle}
                          onChange={e => setStudentTitle(e.target.value)}
                          placeholder="Sinh viên"
                        />
                        <span style={{ color: '#475569', fontSize: 13 }}>
                          (Phòng {selectedStudent.roomNumber} · Giường {selectedStudent.bedCode} · Kỳ {selectedStudent.termName})
                        </span>
                      </div>

                      <div className="fpt-party-heading" style={{ marginTop: 8 }}>
                        3 – Loại thiết bị bàn giao:
                      </div>
                    </div>

                    {/* Bảng thiết bị lấy động từ bảng Equipments của phòng */}
                    <table className="fpt-equip-table">
                      <thead>
                        <tr>
                          <th style={{ width: 44 }}>TT</th>
                          <th>Loại thiết bị (Theo dữ liệu Phòng {selectedStudent.roomNumber})</th>
                          <th style={{ width: 84 }}>Số lượng</th>
                          <th style={{ width: 165 }}>Tình trạng kiểm tra</th>
                          <th style={{ width: 210 }}>Ghi chú hư hỏng / mất</th>
                        </tr>
                      </thead>
                      <tbody>
                        {loadingEquip ? (
                          <tr>
                            <td colSpan={5} style={{ textAlign: 'center', color: '#64748b', padding: '14px' }}>
                              Đang tải danh sách thiết bị của phòng {selectedStudent.roomNumber}...
                            </td>
                          </tr>
                        ) : equipItems.length === 0 ? (
                          <tr>
                            <td colSpan={5} style={{ textAlign: 'center', color: '#64748b', padding: '14px' }}>
                              Phòng {selectedStudent.roomNumber} hiện chưa có thiết bị nào trong bảng Equipments. Bạn vẫn có thể ghi nhận Vật dụng khác và hoàn tất Check-in.
                            </td>
                          </tr>
                        ) : (
                          equipItems.map((item, idx) => (
                            <tr key={item.equipmentId}>
                              <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                              <td>
                                <div style={{ fontWeight: 700 }}>{item.catalogName}</div>
                                <div style={{ fontSize: 12, color: '#64748b' }}>
                                  Mã TS: <strong>{item.assetCode}</strong> · Danh mục: {item.category}
                                  {item.bedCode ? ` · Giường ${item.bedCode}` : ' · Dùng chung phòng'}
                                </div>
                              </td>
                              <td style={{ textAlign: 'center', fontWeight: 600 }}>01</td>
                              <td>
                                <select
                                  className="fpt-equip-select"
                                  aria-label={`Tình trạng ${item.catalogName} (${item.assetCode})`}
                                  value={item.itemCondition}
                                  onChange={e =>
                                    handleConditionChange(
                                      item.equipmentId,
                                      e.target.value as 'Good' | 'Damaged' | 'Missing'
                                    )
                                  }
                                  style={{ width: '100%' }}
                                >
                                  <option value="Good">Bình thường / Tốt</option>
                                  <option value="Damaged">Hư hỏng</option>
                                  <option value="Missing">Thiếu / Mất</option>
                                </select>
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="fpt-equip-note-input"
                                  aria-label={`Ghi chú ${item.catalogName} (${item.assetCode})`}
                                  value={item.handoverNote}
                                  onChange={e => handleNoteChange(item.equipmentId, e.target.value)}
                                  placeholder="Mô tả tình trạng nếu có..."
                                  style={{ width: '100%', boxSizing: 'border-box' }}
                                />
                              </td>
                            </tr>
                          ))
                        )}

                        {/* Dòng cuối: Vật dụng khác */}
                        <tr>
                          <td style={{ textAlign: 'center' }}>{equipItems.length + 1}</td>
                          <td colSpan={4}>
                            <label htmlFor="checkin-other-items" style={{ display: 'block', fontWeight: 700, marginBottom: 4 }}>Vật dụng khác:</label>
                            <input
                              id="checkin-other-items"
                              type="text"
                              className="fpt-equip-note-input"
                              placeholder="Nhập các vật dụng bàn giao thêm (nếu có)..."
                              value={otherItems}
                              onChange={e => setOtherItems(e.target.value)}
                            />
                          </td>
                        </tr>
                      </tbody>
                    </table>

                    {/* Chân trang chữ ký */}
                    <div className="fpt-paper-footer">
                      <div className="fpt-date-line">
                        Hòa Lạc, ngày {String(now.getDate()).padStart(2, '0')} tháng{' '}
                        {String(now.getMonth() + 1).padStart(2, '0')} năm {now.getFullYear()}
                      </div>
                      <div className="fpt-signatures-grid">
                        <div>
                          <div>Người nhận bàn giao</div>
                          <div style={{ fontWeight: 400, fontSize: 12, fontStyle: 'italic' }}>
                            (Ký và ghi rõ họ tên)
                          </div>
                          <div className="fpt-sig-name">{selectedStudent.studentName}</div>
                        </div>
                        <div>
                          <div>Người bàn giao</div>
                          <div style={{ fontWeight: 400, fontSize: 12, fontStyle: 'italic' }}>
                            (Ký và ghi rõ họ tên)
                          </div>
                          <div className="fpt-sig-name">{currentUser?.fullName || 'Cán bộ Bảo vệ'}</div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Tích xác nhận đồng thuận bàn giao (không in ra giấy A4) */}
                  <div
                    className="no-print"
                    style={{
                      marginTop: 14,
                      padding: '12px 14px',
                      borderRadius: 8,
                      backgroundColor: handoverConfirmed ? '#ECFDF5' : '#FFFBEB',
                      border: `1px solid ${handoverConfirmed ? '#A7F3D0' : '#FDE68A'}`,
                    }}
                  >
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 10,
                        fontSize: 13,
                        fontWeight: 600,
                        color: handoverConfirmed ? '#065F46' : '#92400E',
                        cursor: 'pointer',
                        lineHeight: 1.5,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={handoverConfirmed}
                        onChange={e => {
                          setHandoverConfirmed(e.target.checked);
                          if (e.target.checked) setModalErrorMsg('');
                        }}
                        style={{ marginTop: 3, width: 16, height: 16, cursor: 'pointer', accentColor: '#047857' }}
                      />
                      <span>
                        Xác nhận Bảo vệ và Sinh viên đã cùng kiểm tra thực tế tài sản/thiết bị tại phòng và đồng thuận với nội dung biên bản bàn giao (Bắt buộc).
                      </span>
                    </label>
                  </div>
                </div>

                {confirmCloseCreate && (
                  <div
                    role="alert"
                    className="no-print"
                    style={{
                      margin: '0 24px 12px',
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
                    <span>Bạn có thay đổi chưa lưu trong biên bản bàn giao. Đóng ngay sẽ làm mất dữ liệu đã nhập.</span>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => setConfirmCloseCreate(false)}
                        style={{ padding: '5px 12px', fontSize: 12 }}
                      >
                        Tiếp tục nhập
                      </button>
                      <button
                        type="button"
                        onClick={closeCreateModal}
                        style={{
                          padding: '5px 12px',
                          borderRadius: 6,
                          border: 'none',
                          backgroundColor: '#B91C1C',
                          color: '#FFFFFF',
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Bỏ thay đổi &amp; Đóng
                      </button>
                    </div>
                  </div>
                )}

                <div className="checkin-modal-footer no-print">
                  <button type="button" className="btn-secondary" onClick={requestCloseCreateModal} disabled={submitting}>
                    Đóng
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => window.print()}
                    disabled={loadingEquip}
                  >
                    In phôi biên bản
                  </button>
                  <button
                    type="submit"
                    className="btn-submit"
                    disabled={submitting || loadingEquip || !handoverConfirmed}
                    title={!handoverConfirmed ? 'Vui lòng tích xác nhận biên bản trước khi hoàn tất' : undefined}
                  >
                    {submitting
                      ? 'Đang xử lý...'
                      : equipItems.some(i => i.itemCondition !== 'Good')
                        ? 'Lập biên bản & chuyển QL xử lý'
                        : 'Hoàn tất Check-in & Lập biên bản'}
                  </button>
                </div>
              </form>
            ) : null}
          </div>
        </div>
      )}

      {/* CHẾ ĐỘ 2: LỊCH SỬ BIÊN BẢN ĐÃ CHECK-IN */}
      {mode === 'history' && (
        <div>
          <div className="checkin-filter-card no-print">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                marginBottom: 10,
              }}
            >
              <div className="violation-label" style={{ margin: 0 }}>
                Danh sách biên bản bàn giao Check-in ({displayedHistoryList.length})
              </div>
              {pendingConfirmCount > 0 && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setHistoryPendingOnly(false);
                      setCurrentPage(1);
                    }}
                    className={!historyPendingOnly ? 'btn-submit' : 'btn-secondary'}
                    style={{ padding: '5px 12px', fontSize: 12 }}
                  >
                    Tất cả ({historyList.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHistoryPendingOnly(true);
                      setCurrentPage(1);
                    }}
                    className={historyPendingOnly ? 'btn-submit' : 'btn-secondary'}
                    style={{
                      padding: '5px 12px',
                      fontSize: 12,
                      ...(historyPendingOnly
                        ? {}
                        : { borderColor: '#4338CA', color: '#3730A3', backgroundColor: '#EEF2FF' }),
                    }}
                  >
                    Chờ Bảo vệ xác nhận ({pendingConfirmCount})
                  </button>
                </div>
              )}
            </div>
            <div className="checkin-pending-table-wrap">
              <table className="checkin-pending-table">
                <thead>
                  <tr>
                    <th>Mã BB</th>
                    <th>MSSV</th>
                    <th>Họ tên sinh viên</th>
                    <th>Block / Phòng / Giường</th>
                    <th>Bảo vệ bàn giao</th>
                    <th>Ngày Check-in</th>
                    <th>Tình trạng TS</th>
                    <th style={{ textAlign: 'right' }}>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', color: '#64748b', padding: '18px' }}>
                        Đang tải lịch sử biên bản Check-in...
                      </td>
                    </tr>
                  ) : displayedHistoryList.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', color: '#64748b', padding: '18px' }}>
                        {historyPendingOnly
                          ? 'Không có biên bản nào đang chờ Bảo vệ xác nhận.'
                          : 'Chưa có biên bản bàn giao Check-in nào.'}
                      </td>
                    </tr>
                  ) : (
                    pagedHistoryList.map(h => (
                      <tr
                        key={h.id}
                        className={viewingHandover?.id === h.id ? 'selected-row' : ''}
                        tabIndex={0}
                        onClick={() => setViewingHandover(h)}
                        onKeyDown={e => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setViewingHandover(h);
                          }
                        }}
                        style={{ cursor: 'pointer' }}
                      >
                        <td style={{ fontWeight: 700 }}>#BB-{String(h.id).padStart(4, '0')}</td>
                        <td style={{ fontWeight: 600 }}>{h.studentCode}</td>
                        <td>{h.studentName}</td>
                        <td>
                          {h.blockCode} · P.{h.roomNumber} · Giường {h.bedCode}
                        </td>
                        <td>{h.guardName}</td>
                        <td>{new Date(h.createdTime).toLocaleString('vi-VN')}</td>
                        <td>
                          {h.workflowStage === 'PendingManagerTroubleshooting' || h.status === 'Draft' ? (
                            <span className="checkin-status-badge" style={{ backgroundColor: '#FEF3C7', color: '#92400E' }}>
                              Chờ BQL xử lý sự cố
                            </span>
                          ) : h.workflowStage === 'PendingGuardConfirm' || h.status === 'Pending Acceptance' ? (
                            <span className="checkin-status-badge" style={{ backgroundColor: '#E0E7FF', color: '#3730A3' }}>
                              BQL đã xử lý — Chờ Bảo vệ xác nhận
                            </span>
                          ) : h.workflowStage === 'PendingManagerCheckRecord' ? (
                            <span className="checkin-status-badge completed">
                              Đã nhận phòng — Chờ BQL duyệt hồ sơ
                            </span>
                          ) : (
                            <span className="checkin-status-badge completed">
                              Hoàn tất
                            </span>
                          )}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                            {(h.workflowStage === 'PendingGuardConfirm' || h.status === 'Pending Acceptance') && (
                              <button
                                type="button"
                                className="btn-submit"
                                style={{ padding: '5px 12px', fontSize: 12 }}
                                disabled={confirmingId === h.id}
                                onClick={e => {
                                  e.stopPropagation();
                                  handleGuardConfirmCheckin(h.id);
                                }}
                              >
                                {confirmingId === h.id ? 'Đang chốt...' : 'Xác nhận hoàn tất'}
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ padding: '5px 12px', fontSize: 12 }}
                              onClick={e => {
                                e.stopPropagation();
                                setViewingHandover(h);
                              }}
                            >
                              Xem / In biên bản
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <Pagination
              currentPage={safeHistoryPage}
              totalItems={displayedHistoryList.length}
              pageSize={PAGE_SIZE}
              onPageChange={setCurrentPage}
              itemName="biên bản"
            />
          </div>

          {viewingHandover && (
            <div
              className="checkin-modal-overlay"
              role="dialog"
              aria-modal="true"
              aria-labelledby="checkin-history-modal-title"
              onClick={() => setViewingHandover(null)}
            >
              <div className="checkin-modal-content" onClick={e => e.stopPropagation()}>
                <div className="checkin-modal-header no-print">
                  <div>
                    <h2 id="checkin-history-modal-title" className="checkin-modal-title">
                      Biên bản bàn giao #BB-{String(viewingHandover.id).padStart(4, '0')}
                    </h2>
                    <p className="checkin-modal-subtitle">
                      Sinh viên: {viewingHandover.studentName} ({viewingHandover.studentCode}) · {viewingHandover.blockCode} · Phòng {viewingHandover.roomNumber} - Giường {viewingHandover.bedCode}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="checkin-modal-close"
                    onClick={() => setViewingHandover(null)}
                    aria-label="Đóng"
                  >
                    ✕
                  </button>
                </div>
                <div className="checkin-modal-body">
                  {renderPrintablePaper(viewingHandover)}
                </div>
                <div className="checkin-modal-footer no-print">
                  <button type="button" className="btn-secondary" onClick={() => setViewingHandover(null)}>
                    Đóng
                  </button>
                  {(viewingHandover.workflowStage === 'PendingGuardConfirm' ||
                    viewingHandover.status === 'Pending Acceptance') && (
                    <button
                      type="button"
                      className="btn-submit"
                      style={{ backgroundColor: '#16A34A' }}
                      disabled={confirmingId === viewingHandover.id}
                      onClick={() => handleGuardConfirmCheckin(viewingHandover.id)}
                    >
                      {confirmingId === viewingHandover.id ? 'Đang xác nhận...' : '✓ Confirm Check-in (Save record & Bed Occupied)'}
                    </button>
                  )}
                  <button type="button" className="btn-submit" onClick={() => window.print()}>
                    In biên bản bàn giao (A4)
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
