import React, { useState, useEffect } from 'react';
import { violationApi, requestApi, type ViolationItem, type RequestItemDto } from '../../services/api';
import { Pagination } from '../../components/Pagination';
import { ImageLightboxModal } from '../../components/ImageLightboxModal';
import { formatDateTime, formatDate } from '../../utils/dateUtils';
import { removeVietnameseTones } from '../../utils/textUtils';
import { useRealtimeRefresh } from '../../utils/useRealtimeRefresh';
import '../../styles/violation.css';

const PAGE_SIZE = 10;

// Mapping trạng thái theo CONSTRAINT CHK_Violation_Status CHECK (Status IN ('Recorded','Finalized','Dismissed'))
export const VIOLATION_STATUS_VI: Record<string, string> = {
  'Recorded': 'Đã ghi nhận',
  'Finalized': 'Đã có kết luận',
  'Dismissed': 'Đã bác bỏ',
};

const STATUS_COLOR: Record<string, { bg: string; color: string }> = {
  'Recorded': { bg: '#FEF3C7', color: '#92400E' },
  'Finalized': { bg: '#FEE2E2', color: '#B91C1C' },
  'Dismissed': { bg: '#ECFDF5', color: '#047857' },
};

export const StudentViolationHistoryPage: React.FC = () => {
  const [history, setHistory] = useState<ViolationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterTerm, setFilterTerm] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [filterLevel, setFilterLevel] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedRecord, setSelectedRecord] = useState<ViolationItem | null>(null);
  const [linkedRequest, setLinkedRequest] = useState<RequestItemDto | null>(null);
  const [loadingRequest, setLoadingRequest] = useState(false);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedRecord) {
      setLinkedRequest(null);
      return;
    }

    let cancelled = false;
    const fetchLinkedRequest = async () => {
      setLoadingRequest(true);
      try {
        const requests = await requestApi.getMyRequests();
        if (cancelled) return;
        const found = requests.find(
          r =>
            (selectedRecord.linkedRequestId && r.id === selectedRecord.linkedRequestId) ||
            r.complaint?.violationId === selectedRecord.id
        );
        setLinkedRequest(found || null);
      } catch {
        if (!cancelled) setLinkedRequest(null);
      } finally {
        if (!cancelled) setLoadingRequest(false);
      }
    };

    void fetchLinkedRequest();
    return () => {
      cancelled = true;
    };
  }, [selectedRecord]);

  const loadHistory = async (showLoadingIndicator = true) => {
    if (showLoadingIndicator) {
      setLoading(true);
      setErrorMsg('');
    }
    try {
      const data = await violationApi.getStudentHistory({
        status: filterStatus || undefined,
        term: filterTerm || undefined,
      });
      setHistory(data);
    } catch (err: any) {
      if (showLoadingIndicator) {
        setErrorMsg(err.message || 'Không thể tải lịch sử vi phạm');
      }
    } finally {
      if (showLoadingIndicator) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    setCurrentPage(1);
    loadHistory(true);
  }, [filterStatus, filterTerm]);

  useRealtimeRefresh(['Violation', 'Request'], () => loadHistory(false), {
    fallbackPollingMs: 30000,
  });

  const filteredHistory = history
    .filter(v => {
      if (filterLevel) {
        const level = v.finalLevel || v.initialLevel || '';
        if (!level.toLowerCase().includes(filterLevel.toLowerCase())) return false;
      }

      if (dateFrom) {
        const from = new Date(dateFrom);
        from.setHours(0, 0, 0, 0);
        if (new Date(v.occurrenceTime) < from) return false;
      }

      if (dateTo) {
        const to = new Date(dateTo);
        to.setHours(23, 59, 59, 999);
        if (new Date(v.occurrenceTime) > to) return false;
      }

      if (searchTerm.trim()) {
        const term = removeVietnameseTones(searchTerm);
        const codeNorm = removeVietnameseTones(v.code || '');
        const typeNorm = removeVietnameseTones(v.violationTypeName || '');
        const roomNorm = removeVietnameseTones(v.roomNumber || '');
        const blockNorm = removeVietnameseTones(v.blockName || '');
        const termNorm = removeVietnameseTones(v.termName || '');
        const levelNorm = removeVietnameseTones(v.finalLevel || v.initialLevel || '');

        const matches =
          codeNorm.includes(term) ||
          typeNorm.includes(term) ||
          roomNorm.includes(term) ||
          blockNorm.includes(term) ||
          termNorm.includes(term) ||
          levelNorm.includes(term);

        if (!matches) return false;
      }

      return true;
    })
    .sort((a, b) => {
      const timeA = new Date(a.occurrenceTime).getTime();
      const timeB = new Date(b.occurrenceTime).getTime();
      return sortOrder === 'desc' ? timeB - timeA : timeA - timeB;
    });

  const paginatedHistory = filteredHistory.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  return (
    <div style={{ padding: '24px 32px' }}>
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: '24px', fontWeight: 700, margin: '0 0 6px', color: '#0F172A' }}>
          Lịch sử vi phạm kỷ luật của bạn
        </h1>
        <p style={{ color: '#64748B', fontSize: '13px', margin: 0 }}>
          Tra cứu toàn bộ các vi phạm kỷ luật đã phát sinh qua các học kỳ tại ký túc xá
        </p>
      </div>

      {errorMsg && (
        <div className="violation-alert violation-alert-error" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => loadHistory(true)}
            style={{
              background: '#DC2626',
              color: '#FFF',
              border: 'none',
              padding: '4px 12px',
              borderRadius: '6px',
              cursor: 'pointer',
              fontSize: '12px',
              fontWeight: 600,
            }}
          >
            Thử lại
          </button>
        </div>
      )}

      {/* Bộ lọc đa nhiệm */}
      <div
        style={{
          display: 'flex',
          gap: '12px',
          alignItems: 'center',
          backgroundColor: '#FFFFFF',
          padding: '16px 20px',
          borderRadius: '12px',
          border: '1px solid #E2E8F0',
          marginBottom: 16,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ flex: '1 1 200px', minWidth: '180px' }}>
          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: 4 }}>
            Tìm kiếm từ khóa (có dấu & không dấu)
          </label>
          <input
            type="text"
            placeholder="Mã biên bản, loại vi phạm, phòng, học kỳ..."
            value={searchTerm}
            onChange={e => {
              setSearchTerm(e.target.value);
              setCurrentPage(1);
            }}
            style={{
              width: '100%',
              padding: '8px 12px',
              borderRadius: '6px',
              border: '1px solid #CBD5E1',
              fontSize: '13px',
            }}
          />
        </div>

        <div style={{ minWidth: '160px' }}>
          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: 4 }}>
            Lọc theo Trạng thái
          </label>
          <select
            value={filterStatus}
            onChange={e => {
              setFilterStatus(e.target.value);
              setCurrentPage(1);
            }}
            style={{
              width: '100%',
              padding: '8px 12px',
              borderRadius: '6px',
              border: '1px solid #CBD5E1',
              fontSize: '13px',
              backgroundColor: '#FFF',
            }}
          >
            <option value="">Tất cả trạng thái</option>
            <option value="Recorded">Đã ghi nhận</option>
            <option value="Finalized">Đã có kết luận</option>
            <option value="Dismissed">Đã bác bỏ</option>
          </select>
        </div>

        <div style={{ minWidth: '150px' }}>
          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: 4 }}>
            Mức độ xử lý
          </label>
          <select
            value={filterLevel}
            onChange={e => {
              setFilterLevel(e.target.value);
              setCurrentPage(1);
            }}
            style={{
              width: '100%',
              padding: '8px 12px',
              borderRadius: '6px',
              border: '1px solid #CBD5E1',
              fontSize: '13px',
              backgroundColor: '#FFF',
            }}
          >
            <option value="">Tất cả mức độ</option>
            <option value="Nhắc nhở">Nhắc nhở</option>
            <option value="Khiển trách">Khiển trách</option>
            <option value="Cảnh cáo">Cảnh cáo</option>
            <option value="Đình chỉ">Đình chỉ nội trú</option>
          </select>
        </div>

        <div style={{ minWidth: '150px' }}>
          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: 4 }}>
            Tìm theo Học kỳ
          </label>
          <input
            type="text"
            placeholder="Fall 2026, Spring 2026..."
            value={filterTerm}
            onChange={e => {
              setFilterTerm(e.target.value);
              setCurrentPage(1);
            }}
            style={{
              width: '100%',
              padding: '8px 12px',
              borderRadius: '6px',
              border: '1px solid #CBD5E1',
              fontSize: '13px',
            }}
          />
        </div>

        <div style={{ minWidth: '125px' }}>
          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: 4 }}>
            Từ ngày
          </label>
          <input
            type="date"
            value={dateFrom}
            onChange={e => {
              setDateFrom(e.target.value);
              setCurrentPage(1);
            }}
            style={{
              width: '100%',
              padding: '6px 10px',
              borderRadius: '6px',
              border: '1px solid #CBD5E1',
              fontSize: '12px',
            }}
          />
        </div>

        <div style={{ minWidth: '125px' }}>
          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: 4 }}>
            Đến ngày
          </label>
          <input
            type="date"
            value={dateTo}
            onChange={e => {
              setDateTo(e.target.value);
              setCurrentPage(1);
            }}
            style={{
              width: '100%',
              padding: '6px 10px',
              borderRadius: '6px',
              border: '1px solid #CBD5E1',
              fontSize: '12px',
            }}
          />
        </div>

        <div style={{ minWidth: '140px' }}>
          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: 4 }}>
            Sắp xếp thời gian
          </label>
          <select
            value={sortOrder}
            onChange={e => setSortOrder(e.target.value as 'desc' | 'asc')}
            style={{
              width: '100%',
              padding: '8px 12px',
              borderRadius: '6px',
              border: '1px solid #CBD5E1',
              fontSize: '13px',
              backgroundColor: '#FFF',
              fontWeight: 600,
            }}
          >
            <option value="desc">Mới nhất trước ↓</option>
            <option value="asc">Cũ nhất trước ↑</option>
          </select>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignSelf: 'flex-end' }}>
          {(filterStatus || filterTerm || searchTerm || filterLevel || dateFrom || dateTo || sortOrder !== 'desc') && (
            <button
              type="button"
              onClick={() => {
                setFilterStatus('');
                setFilterTerm('');
                setSearchTerm('');
                setFilterLevel('');
                setDateFrom('');
                setDateTo('');
                setSortOrder('desc');
                setCurrentPage(1);
              }}
              style={{
                padding: '8px 12px',
                borderRadius: '6px',
                border: '1px solid #CBD5E1',
                backgroundColor: '#F8FAFC',
                color: '#64748B',
                fontSize: '12px',
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              Đặt lại lọc
            </button>
          )}
          <button
            type="button"
            onClick={() => loadHistory(true)}
            style={{
              padding: '8px 16px',
              backgroundColor: '#EA580C',
              color: '#FFF',
              border: 'none',
              borderRadius: '6px',
              fontWeight: 600,
              fontSize: '13px',
              cursor: 'pointer',
            }}
          >
            Làm mới
          </button>
        </div>
      </div>

      {/* Bảng lịch sử vi phạm */}
      <div className="fud-table-wrapper">
        <table className="fud-table">
          <colgroup>
            <col style={{ width: '13%' }} />
            <col style={{ width: '28%' }} />
            <col style={{ width: '13%' }} />
            <col style={{ width: '13%' }} />
            <col style={{ width: '13%' }} />
            <col style={{ width: '12%' }} />
            <col style={{ width: '8%' }} />
          </colgroup>
          <thead>
            <tr>
              <th>Mã biên bản</th>
              <th>Hành vi vi phạm</th>
              <th>Học kỳ</th>
              <th>Thời điểm</th>
              <th>Mức độ</th>
              <th>Trạng thái</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} style={{ textAlign: 'center', padding: '30px', color: '#64748B' }}>
                  Đang tải dữ liệu lịch sử...
                </td>
              </tr>
            ) : paginatedHistory.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ textAlign: 'center', padding: '40px', color: '#64748B' }}>
                  Không có biên bản vi phạm nào được ghi nhận.
                </td>
              </tr>
            ) : (
              paginatedHistory.map(item => {
                const meta = STATUS_COLOR[item.status] || { bg: '#F1F5F9', color: '#475569' };
                return (
                  <tr key={item.id}>
                    {/* Mã biên bản (1 dòng, hover xem full) */}
                    <td>
                      <span className="cell-text-1line" title={item.code} style={{ fontWeight: 700, color: '#C2410C' }}>
                        {item.code}
                      </span>
                    </td>

                    {/* Hành vi vi phạm (3 dòng, hover xem full) */}
                    <td>
                      <div className="cell-text-3line" title={`${item.violationTypeName} - ${item.description || ''}`}>
                        <span style={{ fontWeight: 600 }}>{item.violationTypeName}</span>
                        {item.description && (
                          <div style={{ fontSize: '11px', color: '#64748B' }}>- {item.description}</div>
                        )}
                      </div>
                    </td>

                    {/* Học kỳ (1 dòng, hover xem full) */}
                    <td>
                      <span className="cell-text-1line" title={item.termName || 'Học kỳ hiện tại'}>
                        {item.termName || 'Hiện tại'}
                      </span>
                    </td>

                    {/* Thời điểm (1 dòng, hover xem full) */}
                    <td>
                      <span className="cell-text-1line" title={formatDateTime(item.occurrenceTime)}>
                        {formatDate(item.occurrenceTime)}
                      </span>
                    </td>

                    {/* Mức độ (1 dòng, hover xem full) */}
                    <td>
                      <span
                        className="cell-text-1line"
                        title={item.finalLevel || 'Chưa kết luận'}
                        style={{
                          fontWeight: 600,
                          color: item.finalLevel ? '#DC2626' : '#94A3B8',
                        }}
                      >
                        {item.finalLevel || '—'}
                      </span>
                    </td>

                    {/* Trạng thái */}
                    <td>
                      <span
                        style={{
                          display: 'inline-block',
                          padding: '2px 8px',
                          borderRadius: '9999px',
                          fontSize: '11px',
                          fontWeight: 600,
                          whiteSpace: 'nowrap',
                          backgroundColor: meta.bg,
                          color: meta.color,
                        }}
                      >
                        {VIOLATION_STATUS_VI[item.status] || item.status}
                      </span>
                    </td>

                    {/* Thao tác */}
                    <td>
                      <button
                        type="button"
                        onClick={() => setSelectedRecord(item)}
                        style={{
                          padding: '5px 10px',
                          backgroundColor: '#F1F5F9',
                          border: '1px solid #CBD5E1',
                          borderRadius: '6px',
                          fontSize: '12px',
                          cursor: 'pointer',
                          fontWeight: 600,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        Xem
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Phân trang */}
      <Pagination
        currentPage={currentPage}
        totalItems={history.length}
        pageSize={PAGE_SIZE}
        onPageChange={page => setCurrentPage(page)}
        itemName="biên bản"
      />

      {/* Modal chi tiết biên bản */}
      {selectedRecord && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '20px',
          }}
        >
          <div
            style={{
              backgroundColor: '#FFFFFF',
              borderRadius: '12px',
              maxWidth: '600px',
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '24px',
              boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div>
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#C2410C', textTransform: 'uppercase' }}>
                  Chi tiết hồ sơ vi phạm
                </span>
                <h3 style={{ fontSize: '18px', fontWeight: 700, margin: '2px 0 0', color: '#0F172A' }}>
                  Biên bản {selectedRecord.code}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                style={{ background: 'none', border: 'none', fontSize: '18px', cursor: 'pointer', color: '#000000ff' }}
              >
                Đóng
              </button>
            </div>

            <div style={{ backgroundColor: '#F8FAFC', borderRadius: '8px', padding: '14px', fontSize: '13px', lineHeight: 1.8, marginBottom: 16 }}>
              <div><strong>Hành vi vi phạm:</strong> <span style={{ color: '#B91C1C', fontWeight: 600 }}>{selectedRecord.violationTypeName}</span></div>
              <div><strong>Thời điểm vi phạm:</strong> {formatDateTime(selectedRecord.occurrenceTime)}</div>
              <div><strong>Học kỳ:</strong> {selectedRecord.termName || 'Học kỳ hiện tại'}</div>
              <div><strong>Vị trí:</strong> Phòng {selectedRecord.roomNumber} ({selectedRecord.blockName})</div>
              <div><strong>Mức độ chính thức:</strong> <span style={{ color: '#DC2626', fontWeight: 700 }}>{selectedRecord.finalLevel || 'Đang cập nhật'}</span></div>
              <div><strong>Trạng thái:</strong> {VIOLATION_STATUS_VI[selectedRecord.status] || selectedRecord.status}</div>
            </div>

            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: 4 }}>Mô tả chi tiết từ bảo vệ:</div>
              <div style={{ backgroundColor: '#F1F5F9', padding: '10px', borderRadius: '6px', fontSize: '13px', wordBreak: 'break-word' }}>
                {selectedRecord.description || 'Không có mô tả chi tiết'}
              </div>
            </div>

            {selectedRecord.evidences && selectedRecord.evidences.length > 0 && (
              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: 6 }}>
                  Ảnh minh chứng vi phạm ({selectedRecord.evidences.length}):
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {selectedRecord.evidences.map((ev, idx) => (
                    <button
                      key={ev.id || idx}
                      type="button"
                      onClick={() => setPreviewImageUrl(ev.fileUrl)}
                      aria-label={`Phóng to ảnh minh chứng vi phạm ${idx + 1}`}
                      title="Bấm để phóng to ảnh"
                      style={{
                        padding: 0,
                        border: '1px solid #CBD5E1',
                        borderRadius: 8,
                        overflow: 'hidden',
                        background: 'none',
                        width: 84,
                        height: 84,
                        cursor: 'pointer',
                      }}
                    >
                      <img
                        src={ev.fileUrl}
                        alt={`Minh chứng vi phạm ${idx + 1}`}
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: 'cover',
                          display: 'block',
                        }}
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {loadingRequest ? (
              <div style={{ fontSize: '12px', color: '#64748B', marginBottom: 14 }}>
                Đang tải thông tin đơn xử lý / khiếu nại...
              </div>
            ) : linkedRequest ? (
              <div style={{ backgroundColor: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '8px', padding: '12px', marginBottom: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <strong style={{ color: '#1E40AF', fontSize: '12px' }}>
                    Đơn yêu cầu xử lý ({linkedRequest.requestCode})
                  </strong>
                  <span style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: '9999px',
                    backgroundColor: linkedRequest.status === 'Approved' ? '#DCFCE7' : linkedRequest.status === 'Rejected' ? '#FEE2E2' : '#FEF3C7',
                    color: linkedRequest.status === 'Approved' ? '#166534' : linkedRequest.status === 'Rejected' ? '#991B1B' : '#92400E',
                  }}>
                    {linkedRequest.status === 'Approved' ? 'Đã chấp thuận' : linkedRequest.status === 'Rejected' ? 'Đã từ chối' : 'Đang chờ xử lý'}
                  </span>
                </div>
                <div style={{ fontSize: '13px', color: '#1E3A8A', marginBottom: 6 }}>
                  <strong>Nội dung khiếu nại:</strong>{' '}
                  <span style={{ whiteSpace: 'pre-line' }}>
                    {linkedRequest.complaint?.content || linkedRequest.reason || 'Không có nội dung'}
                  </span>
                </div>
                {(linkedRequest.complaint?.resolutionNote || linkedRequest.rejectReason) && (
                  <div style={{ fontSize: '13px', color: '#1E3A8A', marginBottom: 6 }}>
                    <strong>Kết quả xử lý:</strong>{' '}
                    <span style={{ whiteSpace: 'pre-line' }}>
                      {linkedRequest.complaint?.resolutionNote || linkedRequest.rejectReason}
                    </span>
                  </div>
                )}
                <div style={{ fontSize: '11px', color: '#3B82F6' }}>
                  Ngày gửi: {formatDateTime(linkedRequest.createdTime)}
                  {linkedRequest.processedTime ? ` · Xử lý lúc: ${formatDateTime(linkedRequest.processedTime)}` : ''}
                </div>
                {linkedRequest.complaint?.evidences && linkedRequest.complaint.evidences.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: '#1E40AF', marginBottom: 4 }}>
                      Ảnh minh chứng đính kèm đơn ({linkedRequest.complaint.evidences.length}):
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {linkedRequest.complaint.evidences.map((url, idx) => (
                        <img
                          key={idx}
                          src={url}
                          alt={`Minh chứng đơn ${idx + 1}`}
                          onClick={() => setPreviewImageUrl(url)}
                          style={{
                            width: 76,
                            height: 76,
                            objectFit: 'cover',
                            borderRadius: 6,
                            border: '1px solid #93C5FD',
                            cursor: 'pointer',
                          }}
                          title="Bấm để phóng to ảnh"
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {selectedRecord.managerNote && (
              <div style={{ backgroundColor: '#F0FDF4', border: '1px solid #86EFAC', borderRadius: '8px', padding: '12px', marginBottom: 14 }}>
                <strong style={{ color: '#166534', fontSize: '12px' }}>Phản hồi & Kết luận từ Ban Quản lý:</strong>
                <div style={{ fontSize: '13px', color: '#14532D', marginTop: 4, whiteSpace: 'pre-line' }}>
                  {selectedRecord.managerNote}
                </div>
                {selectedRecord.finalizedTime && (
                  <div style={{ fontSize: '11px', color: '#15803D', marginTop: 6, textAlign: 'right' }}>
                    Thời gian kết luận: {formatDateTime(selectedRecord.finalizedTime)}
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                style={{ padding: '8px 16px', background: '#EA580C', color: '#FFF', border: 'none', borderRadius: '6px', fontSize: '13px', fontWeight: 600, cursor: 'pointer' }}
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      <ImageLightboxModal
        imageUrl={previewImageUrl}
        title="Ảnh minh chứng"
        onClose={() => setPreviewImageUrl(null)}
      />
    </div>
  );
};
