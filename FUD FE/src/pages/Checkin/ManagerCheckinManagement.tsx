import React, { useEffect, useState } from 'react';
import {
  checkinApi,
  facilityCommonApi,
  type BlockItem,
  type RoomItem,
  type CheckinHandoverDetail,
} from '../../services/api';
import { Pagination } from '../../components/Pagination';
import { usePopup } from '../../components/PopupDialog';
import { useRealtimeRefresh } from '../../utils/useRealtimeRefresh';
import { useModalA11y } from '../../utils/useModalA11y';
import '../../styles/checkin.css';
import '../../styles/violation.css';

const CONDITION_LABELS: Record<'Good' | 'Damaged' | 'Missing', string> = {
  Good: 'Bình thường / Tốt',
  Damaged: 'Hư hỏng',
  Missing: 'Thiếu / Mất',
};

type FilterStage = 'all' | 'troubleshooting' | 'check-record' | 'completed';

export const ManagerCheckinManagement: React.FC = () => {
  const { showConfirm, popup } = usePopup();
  const [blocks, setBlocks] = useState<BlockItem[]>([]);
  const [rooms, setRooms] = useState<RoomItem[]>([]);
  const [selectedBlockId, setSelectedBlockId] = useState<string>('');
  const [selectedRoomId, setSelectedRoomId] = useState<string>('');
  const [searchKeyword, setSearchKeyword] = useState<string>('');
  const [stageFilter, setStageFilter] = useState<FilterStage>('all');

  const [list, setList] = useState<CheckinHandoverDetail[]>([]);
  const [viewingHandover, setViewingHandover] = useState<CheckinHandoverDetail | null>(null);
  const [managerNote, setManagerNote] = useState<string>('');
  const [repairEquips, setRepairEquips] = useState<boolean>(true);

  const [loading, setLoading] = useState<boolean>(false);
  const [processingId, setProcessingId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkProcessing, setBulkProcessing] = useState<boolean>(false);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');
  const CHECKIN_PAGE_SIZE = 10;
  const detailModalRef = useModalA11y(Boolean(viewingHandover), () => setViewingHandover(null), processingId === null);

  useEffect(() => {
    facilityCommonApi
      .getBlocks()
      .then(data => setBlocks(data || []))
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
      .then(data => {
        setRooms(data || []);
        setSelectedRoomId('');
      })
      .catch(() => {
        setRooms([]);
        setSelectedRoomId('');
      });
  }, [selectedBlockId]);

  const loadData = async (showLoadingIndicator = true) => {
    if (showLoadingIndicator) {
      setLoading(true);
      setErrorMsg('');
    }
    try {
      const bId = selectedBlockId ? parseInt(selectedBlockId, 10) : undefined;
      const rId = selectedRoomId ? parseInt(selectedRoomId, 10) : undefined;
      const kw = searchKeyword.trim() || undefined;
      const data = await checkinApi.getHistory({ blockId: bId, roomId: rId, search: kw });
      setList(data || []);
    } catch (err: any) {
      if (showLoadingIndicator) {
        setErrorMsg(err?.message || 'Không thể tải danh sách biên bản Check-in.');
      }
    } finally {
      if (showLoadingIndicator) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    void loadData(true);
  }, [selectedBlockId, selectedRoomId]);

  useRealtimeRefresh(['Checkin'], () => {
    void loadData(false);
  });

  const handleTroubleshoot = async (handover: CheckinHandoverDetail) => {
    try {
      setProcessingId(handover.id);
      setErrorMsg('');
      setSuccessMsg('');
      const updated = await checkinApi.managerTroubleshoot(handover.id, {
        note: managerNote.trim() || 'Đã xử lý khắc phục/thay thế thiết bị hư hỏng, chuyển Bảo vệ xác nhận hoàn tất Check-in.',
        repairDamagedEquipments: repairEquips,
      });
      setList(prev => prev.map(h => (h.id === handover.id ? updated : h)));
      if (viewingHandover?.id === handover.id) {
        setViewingHandover(updated);
      }
      setManagerNote('');
      setSuccessMsg(
        `Đã hoàn tất xử lý sự cố thiết bị cho biên bản #BB-${String(handover.id).padStart(4, '0')} (${handover.studentName}). Biên bản đã chuyển cho Bảo vệ xác nhận nhận phòng.`
      );
      window.dispatchEvent(new Event('UDM:badges-updated'));
    } catch (err: any) {
      setErrorMsg(err?.message || 'Lỗi khi xử lý sự cố thiết bị.');
    } finally {
      setProcessingId(null);
    }
  };

  const handleCheckRecord = async (handover: CheckinHandoverDetail) => {
    try {
      setProcessingId(handover.id);
      setErrorMsg('');
      setSuccessMsg('');
      const updated = await checkinApi.managerCheckRecord(handover.id, {
        note: managerNote.trim() || 'Ban Quản lý đã kiểm tra và duyệt lưu hồ sơ biên bản nhận phòng.',
      });
      setList(prev => prev.map(h => (h.id === handover.id ? updated : h)));
      if (viewingHandover?.id === handover.id) {
        setViewingHandover(updated);
      }
      setManagerNote('');
      setSuccessMsg(
        `Đã hoàn tất hậu kiểm hồ sơ cho biên bản #BB-${String(handover.id).padStart(4, '0')} (${handover.studentName}).`
      );
      window.dispatchEvent(new Event('UDM:badges-updated'));
    } catch (err: any) {
      setErrorMsg(err?.message || 'Lỗi khi hậu kiểm chốt hồ sơ biên bản.');
    } finally {
      setProcessingId(null);
    }
  };

  const filteredList = list.filter(h => {
    if (stageFilter === 'troubleshooting') {
      return h.workflowStage === 'PendingManagerTroubleshooting' || h.status === 'Draft';
    }
    if (stageFilter === 'check-record') {
      return h.workflowStage === 'PendingManagerCheckRecord' || (h.status === 'Completed' && !h.managerReviewedTime);
    }
    if (stageFilter === 'completed') {
      return h.workflowStage === 'Completed' || Boolean(h.managerReviewedTime);
    }
    return true;
  });

  const troubleshootingCount = list.filter(
    h => h.workflowStage === 'PendingManagerTroubleshooting' || h.status === 'Draft'
  ).length;
  const checkRecordCount = list.filter(
    h => h.workflowStage === 'PendingManagerCheckRecord' || (h.status === 'Completed' && !h.managerReviewedTime)
  ).length;
  const paginatedList = filteredList.slice((currentPage - 1) * CHECKIN_PAGE_SIZE, currentPage * CHECKIN_PAGE_SIZE);
  const selectableOnPage = paginatedList.filter(
    h => h.workflowStage === 'PendingManagerCheckRecord' || (h.status === 'Completed' && !h.managerReviewedTime)
  );
  const allPageSelected =
    selectableOnPage.length > 0 && selectableOnPage.every(h => selectedIds.includes(h.id));

  const toggleSelectAllPage = () => {
    if (allPageSelected) {
      const pageSet = new Set(selectableOnPage.map(h => h.id));
      setSelectedIds(prev => prev.filter(id => !pageSet.has(id)));
    } else {
      setSelectedIds(prev => Array.from(new Set([...prev, ...selectableOnPage.map(h => h.id)])));
    }
  };

  const toggleSelectOne = (id: number) => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const handleBulkCheckRecord = async () => {
    if (selectedIds.length === 0) return;
    const ok = await showConfirm(
      `Bạn có chắc chắn muốn xác nhận hoàn tất hậu kiểm hồ sơ cho ${selectedIds.length} biên bản đã chọn?`,
      { title: 'Xác nhận hồ sơ hàng loạt', confirmText: `Xác nhận ${selectedIds.length} biên bản`, variant: 'success' }
    );
    if (!ok) return;

    setBulkProcessing(true);
    setErrorMsg('');
    setSuccessMsg('');
    let succeeded = 0;
    const failedIds: number[] = [];
    for (const id of selectedIds) {
      try {
        const updated = await checkinApi.managerCheckRecord(id, {
          note: 'Ban Quản lý đã kiểm tra và duyệt lưu hồ sơ biên bản nhận phòng.',
        });
        setList(prev => prev.map(h => (h.id === id ? updated : h)));
        succeeded++;
      } catch {
        failedIds.push(id);
      }
    }
    setSelectedIds(failedIds);
    window.dispatchEvent(new Event('UDM:badges-updated'));
    if (succeeded > 0) {
      setSuccessMsg(`Đã xác nhận lưu hồ sơ cho ${succeeded} biên bản nhận phòng.`);
    }
    if (failedIds.length > 0) {
      setErrorMsg(`Có ${failedIds.length} biên bản chưa thể xác nhận (${failedIds.map(id => `#BB-${String(id).padStart(4, '0')}`).join(', ')}).`);
    }
    setBulkProcessing(false);
  };

  return (
    <div className="checkin-page-wrapper">
      {popup}
      <div className="checkin-header no-print">
        <div>
          <h1>Quản lý & Hậu kiểm Biên bản nhận phòng</h1>
          <p>
            Xử lý sự cố thiết bị khi nhận phòng và kiểm tra chốt hồ sơ biên bản bàn giao
          </p>
        </div>
      </div>

      <div className="manager-workflow-guide no-print" role="region" aria-label="Quy trình hậu kiểm biên bản nhận phòng">
        <span className="manager-workflow-step"><span className="manager-workflow-num">1</span> Bảo vệ lập biên bản</span>
        <span className="manager-workflow-sep" aria-hidden="true">→</span>
        <span className="manager-workflow-step"><span className="manager-workflow-num">2</span> Ban Quản lý xử lý sự cố (nếu có)</span>
        <span className="manager-workflow-sep" aria-hidden="true">→</span>
        <span className="manager-workflow-step"><span className="manager-workflow-num">3</span> Bảo vệ xác nhận nhận phòng</span>
        <span className="manager-workflow-sep" aria-hidden="true">→</span>
        <span className="manager-workflow-step"><span className="manager-workflow-num">4</span> Ban Quản lý hậu kiểm hồ sơ</span>
      </div>

      {errorMsg && <div className="violation-alert violation-alert-error no-print">{errorMsg}</div>}
      {successMsg && <div className="violation-alert violation-alert-success no-print">{successMsg}</div>}

      <div className="checkin-filter-card no-print">
        <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={stageFilter === 'all' ? 'btn-submit' : 'btn-secondary'}
            onClick={() => { setStageFilter('all'); setCurrentPage(1); }}
          >
            Tất cả ({list.length})
          </button>
          <button
            type="button"
            className={stageFilter === 'troubleshooting' ? 'btn-submit' : 'btn-secondary'}
            onClick={() => { setStageFilter('troubleshooting'); setCurrentPage(1); }}
          >
            Cần xử lý sự cố ({troubleshootingCount})
          </button>
          <button
            type="button"
            className={stageFilter === 'check-record' ? 'btn-submit' : 'btn-secondary'}
            onClick={() => { setStageFilter('check-record'); setCurrentPage(1); }}
          >
            Chờ hậu kiểm hồ sơ ({checkRecordCount})
          </button>
          <button
            type="button"
            className={stageFilter === 'completed' ? 'btn-submit' : 'btn-secondary'}
            onClick={() => { setStageFilter('completed'); setCurrentPage(1); }}
          >
            Đã hoàn tất
          </button>
        </div>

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
            <label htmlFor="checkin-filter-search" className="violation-label">Tìm theo MSSV, Họ tên hoặc Số phòng</label>
            <input
              id="checkin-filter-search"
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

          <button type="button" className="btn-secondary" onClick={() => { setCurrentPage(1); void loadData(true); }}>
            {loading ? 'Đang tải...' : 'Tìm kiếm'}
          </button>
          {selectedIds.length > 0 && (
            <button
              type="button"
              className="btn-submit"
              disabled={bulkProcessing}
              onClick={() => void handleBulkCheckRecord()}
            >
              {bulkProcessing ? 'Đang xác nhận...' : `Xác nhận hồ sơ đã chọn (${selectedIds.length})`}
            </button>
          )}
        </div>

        <div className="checkin-pending-table-wrap" style={{ marginTop: 16 }}>
          <table className="checkin-pending-table">
            <thead>
              <tr>
                <th scope="col" style={{ width: 40, textAlign: 'center' }}>
                  <input
                    type="checkbox"
                    aria-label="Chọn tất cả biên bản chờ hậu kiểm trên trang"
                    checked={allPageSelected}
                    disabled={selectableOnPage.length === 0}
                    onChange={toggleSelectAllPage}
                  />
                </th>
                <th scope="col">Mã BB</th>
                <th scope="col">MSSV</th>
                <th scope="col">Họ tên sinh viên</th>
                <th scope="col">Block / Phòng / Giường</th>
                <th scope="col">Bảo vệ lập</th>
                <th scope="col">Trạng thái bàn giao</th>
                <th scope="col" style={{ textAlign: 'right' }}>Thao tác Quản lý</th>
              </tr>
            </thead>
            <tbody>
              {paginatedList.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', color: '#64748b', padding: '18px' }}>
                    Không có biên bản bàn giao Check-in nào theo bộ lọc hiện tại.
                  </td>
                </tr>
              ) : (
                paginatedList.map(h => {
                  const isTroubleshooting =
                    h.workflowStage === 'PendingManagerTroubleshooting' || h.status === 'Draft';
                  const isCheckRecord =
                    h.workflowStage === 'PendingManagerCheckRecord' ||
                    (h.status === 'Completed' && !h.managerReviewedTime);

                  return (
                    <tr
                      key={h.id}
                      tabIndex={0}
                      onClick={() => {
                        setViewingHandover(h);
                        setManagerNote(h.managerNote || '');
                      }}
                      onKeyDown={e => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setViewingHandover(h);
                          setManagerNote(h.managerNote || '');
                        }
                      }}
                      style={{ cursor: 'pointer' }}
                    >
                      <td style={{ textAlign: 'center' }} onClick={e => e.stopPropagation()}>
                        {isCheckRecord ? (
                          <input
                            type="checkbox"
                            aria-label={`Chọn biên bản #BB-${String(h.id).padStart(4, '0')}`}
                            checked={selectedIds.includes(h.id)}
                            onChange={() => toggleSelectOne(h.id)}
                          />
                        ) : null}
                      </td>
                      <td style={{ fontWeight: 700 }}>#BB-{String(h.id).padStart(4, '0')}</td>
                      <td style={{ fontWeight: 600 }}>{h.studentCode}</td>
                      <td>{h.studentName}</td>
                      <td>
                        {h.blockCode} · P.{h.roomNumber} · Giường {h.bedCode}
                      </td>
                      <td>{h.guardName}</td>
                      <td>
                        {isTroubleshooting ? (
                          <span className="checkin-status-badge" style={{ backgroundColor: '#FEF3C7', color: '#92400E' }}>
                            Cần xử lý sự cố (Thiết bị hỏng/thiếu)
                          </span>
                        ) : h.workflowStage === 'PendingGuardConfirm' || h.status === 'Pending Acceptance' ? (
                          <span className="checkin-status-badge" style={{ backgroundColor: '#E0E7FF', color: '#3730A3' }}>
                            Chờ Bảo vệ xác nhận nhận phòng
                          </span>
                        ) : isCheckRecord ? (
                          <span className="checkin-status-badge" style={{ backgroundColor: '#FCE7F3', color: '#9D174D' }}>
                            Đã nhận giường — Chờ QL hậu kiểm hồ sơ
                          </span>
                        ) : (
                          <span className="checkin-status-badge completed">
                            Hoàn tất hậu kiểm
                          </span>
                        )}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div className="cell-actions">
                          {isTroubleshooting && (
                            <button
                              type="button"
                              className="btn-submit"
                              style={{ padding: '5px 12px', fontSize: 12, backgroundColor: '#0369A1' }}
                              disabled={processingId === h.id}
                              onClick={e => {
                                e.stopPropagation();
                                setViewingHandover(h);
                                setManagerNote(h.managerNote || '');
                              }}
                            >
                              Xem &amp; Xử lý sự cố
                            </button>
                          )}
                          {isCheckRecord && (
                            <button
                              type="button"
                              className="btn-submit"
                              style={{ padding: '5px 12px', fontSize: 12, backgroundColor: '#15803D' }}
                              disabled={processingId === h.id}
                              onClick={e => {
                                e.stopPropagation();
                                setViewingHandover(h);
                                setManagerNote(h.managerNote || '');
                              }}
                            >
                              Kiểm tra &amp; Chốt hồ sơ
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: '5px 12px', fontSize: 12 }}
                            onClick={e => {
                              e.stopPropagation();
                              setViewingHandover(h);
                              setManagerNote(h.managerNote || '');
                            }}
                          >
                            Chi tiết
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {filteredList.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <Pagination
              currentPage={currentPage}
              totalItems={filteredList.length}
              pageSize={CHECKIN_PAGE_SIZE}
              onPageChange={setCurrentPage}
              itemName="biên bản"
            />
          </div>
        )}
      </div>

      {viewingHandover && (
        <div className="checkin-modal-overlay" onClick={() => setViewingHandover(null)}>
          <div
            ref={detailModalRef}
            className="checkin-modal-content"
            role="dialog"
            aria-modal="true"
            aria-label={`Biên bản nhận phòng #BB-${String(viewingHandover.id).padStart(4, '0')}`}
            tabIndex={-1}
            onClick={e => e.stopPropagation()}
          >
            <div className="checkin-modal-header no-print">
              <div>
                <h2 className="checkin-modal-title">
                  Biên bản Check-in #BB-{String(viewingHandover.id).padStart(4, '0')}
                </h2>
                <p className="checkin-modal-subtitle">
                  Sinh viên: {viewingHandover.studentName} ({viewingHandover.studentCode}) · Phòng{' '}
                  {viewingHandover.roomNumber} - Giường {viewingHandover.bedCode}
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
              <div
                style={{
                  backgroundColor: '#F8FAFC',
                  border: '1px solid #E2E8F0',
                  borderRadius: '10px',
                  padding: '14px 16px',
                  marginBottom: 16,
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: 8, color: '#0F172A' }}>
                  Danh sách thiết bị ghi nhận trong biên bản:
                </div>
                <table className="UDM-equip-table">
                  <thead>
                    <tr>
                      <th scope="col" style={{ width: 45 }}>TT</th>
                      <th scope="col">Thiết bị</th>
                      <th scope="col" style={{ width: 140 }}>Tình trạng</th>
                      <th scope="col">Ghi chú</th>
                    </tr>
                  </thead>
                  <tbody>
                    {viewingHandover.items.map((it, idx) => {
                      const isIssue = it.itemCondition !== 'Good';
                      return (
                        <tr key={it.id} style={isIssue ? { backgroundColor: '#FEF2F2' } : undefined}>
                          <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                          <td>
                            <strong>{it.catalogName}</strong> ({it.assetCode})
                          </td>
                          <td style={{ fontWeight: isIssue ? 700 : 500, color: isIssue ? '#DC2626' : '#0F172A' }}>
                            {CONDITION_LABELS[it.itemCondition] || it.itemCondition}
                          </td>
                          <td>{it.note || '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                <div style={{ marginTop: 12 }}>
                  <label htmlFor="checkin-manager-note" className="violation-label">Ghi chú xử lý của Ban Quản lý</label>
                  <input
                    id="checkin-manager-note"
                    type="text"
                    className="violation-input"
                    value={managerNote}
                    onChange={e => setManagerNote(e.target.value)}
                    placeholder="Nhập ghi chú khắc phục thiết bị hoặc xác nhận hồ sơ..."
                  />
                </div>

                {(viewingHandover.workflowStage === 'PendingManagerTroubleshooting' ||
                  viewingHandover.status === 'Draft') && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={repairEquips}
                      onChange={e => setRepairEquips(e.target.checked)}
                    />
                    <span>Đã sửa chữa / thay thế thiết bị hư hỏng (cập nhật kho thiết bị về Tốt; biên bản Check-in vẫn giữ trạng thái hư hỏng ban đầu để đối chiếu)</span>
                  </label>
                )}
              </div>
            </div>

            <div className="checkin-modal-footer no-print">
              <button type="button" className="btn-secondary" onClick={() => setViewingHandover(null)}>
                Đóng
              </button>
              {(viewingHandover.workflowStage === 'PendingManagerTroubleshooting' ||
                viewingHandover.status === 'Draft') && (
                <button
                  type="button"
                  className="btn-submit"
                  style={{ backgroundColor: '#0369A1' }}
                  disabled={processingId === viewingHandover.id}
                  onClick={() => handleTroubleshoot(viewingHandover)}
                >
                  {processingId === viewingHandover.id
                    ? 'Đang xử lý...'
                    : 'Hoàn tất xử lý sự cố → Chuyển Bảo vệ xác nhận'}
                </button>
              )}
              {(viewingHandover.workflowStage === 'PendingManagerCheckRecord' ||
                (viewingHandover.status === 'Completed' && !viewingHandover.managerReviewedTime)) && (
                <button
                  type="button"
                  className="btn-submit"
                  style={{ backgroundColor: '#15803D' }}
                  disabled={processingId === viewingHandover.id}
                  onClick={() => handleCheckRecord(viewingHandover)}
                >
                  {processingId === viewingHandover.id ? 'Đang duyệt...' : 'Xác nhận hoàn tất hậu kiểm hồ sơ'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
