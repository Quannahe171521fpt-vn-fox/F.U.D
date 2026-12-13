import React, { useState, useEffect } from 'react';
import { violationApi, type ViolationItem } from '../../services/api';
import { Pagination } from '../../components/Pagination';
import { formatDateTime, formatDate } from '../../utils/dateUtils';
import { removeVietnameseTones } from '../../utils/textUtils';
import { toSafeHref } from '../../utils/urlUtils';
import { useRealtimeRefresh } from '../../utils/useRealtimeRefresh';
import { useAuth } from '../../contexts/AuthContext';
import { ImageLightboxModal } from '../../components/ImageLightboxModal';
import '../../styles/violation.css';

const PAGE_SIZE = 10;

// Mapping trạng thái theo CONSTRAINT CHK_Violation_Status CHECK (Status IN ('Recorded','Finalized','Dismissed'))
export const VIOLATION_STATUS_VI: Record<string, string> = {
  'Recorded': 'Đã ghi nhận',
  'Finalized': 'Đã có kết luận',
  'Dismissed': 'Đã bác bỏ',
};

interface StudentViolationNoticesPageProps {
  onGoToAppeal?: (violation: ViolationItem) => void;
  unreadCount?: number;
  onMarkViewed?: () => void;
}

export const StudentViolationNoticesPage: React.FC<StudentViolationNoticesPageProps> = ({
  onGoToAppeal,
  unreadCount = 0,
  onMarkViewed,
}) => {
  const { currentUser, impersonation } = useAuth();
  const isSuspended = (impersonation?.student || currentUser)?.accountStatus === 'Suspended';
  const [notices, setNotices] = useState<ViolationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [filterLevel, setFilterLevel] = useState('');
  const [filterCanAppeal, setFilterCanAppeal] = useState<'all' | 'can' | 'expired'>('all');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [selectedNotice, setSelectedNotice] = useState<ViolationItem | null>(null);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const loadNotices = async (showLoadingIndicator = true) => {
    if (showLoadingIndicator) {
      setLoading(true);
      setErrorMsg('');
    }
    try {
      const data = await violationApi.getStudentNotices();
      setNotices(data);
      if (selectedNotice) {
        const updated = data.find(n => n.id === selectedNotice.id);
        if (updated) setSelectedNotice(updated);
      }
    } catch (err: any) {
      if (showLoadingIndicator) {
        setErrorMsg(err.message || 'Không thể tải danh sách thông báo vi phạm');
      }
    } finally {
      if (showLoadingIndicator) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    loadNotices(true);
  }, []);

  useRealtimeRefresh(['Violation', 'Request'], () => loadNotices(false), {
    fallbackPollingMs: 30000,
  });

  const handleOpenNotice = (notice: ViolationItem) => {
    setSelectedNotice(notice);
    onMarkViewed?.();
  };

  // Kiểm tra thời hạn 24h
  const isExpired = (deadline?: string) => {
    if (!deadline) return true;
    return new Date() > new Date(deadline);
  };

  const filteredNotices = notices.filter(n => {
    if (filterLevel) {
      const level = n.finalLevel || n.initialLevel || '';
      if (!level.toLowerCase().includes(filterLevel.toLowerCase())) return false;
    }

    if (filterCanAppeal === 'can') {
      if (n.linkedRequestId || isExpired(n.requestDeadline)) return false;
    } else if (filterCanAppeal === 'expired') {
      if (!isExpired(n.requestDeadline) && !n.linkedRequestId) return false;
    }

    if (searchTerm.trim()) {
      const term = removeVietnameseTones(searchTerm);
      const codeNorm = removeVietnameseTones(n.code || '');
      const typeNorm = removeVietnameseTones(n.violationTypeName || '');
      const roomNorm = removeVietnameseTones(n.roomNumber || '');
      const blockNorm = removeVietnameseTones(n.blockName || '');
      const levelNorm = removeVietnameseTones(n.finalLevel || n.initialLevel || '');

      const matches =
        codeNorm.includes(term) ||
        typeNorm.includes(term) ||
        roomNorm.includes(term) ||
        blockNorm.includes(term) ||
        levelNorm.includes(term);

      if (!matches) return false;
    }

    return true;
  }).sort((a, b) => {
    const timeA = new Date(a.occurrenceTime).getTime();
    const timeB = new Date(b.occurrenceTime).getTime();
    return sortOrder === 'desc' ? timeB - timeA : timeA - timeB;
  });

  const totalPages = Math.max(1, Math.ceil(filteredNotices.length / PAGE_SIZE));
  const validCurrentPage = Math.min(currentPage, totalPages);
  const paginatedNotices = filteredNotices.slice((validCurrentPage - 1) * PAGE_SIZE, validCurrentPage * PAGE_SIZE);

  return (
    <div style={{ padding: '24px 32px' }}>
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: '24px', fontWeight: 700, margin: '0 0 6px', color: '#0F172A' }}>
          Thông báo vi phạm của bạn
        </h1>
        <p style={{ color: '#475569', fontSize: '13px', margin: 0 }}>
          Theo dõi các biên bản vi phạm đã được Ban Quản lý xử lý, thông báo và quyền gửi đơn khiếu nại (Request)
        </p>
      </div>

      {errorMsg && (
        <div className="violation-alert violation-alert-error" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => loadNotices(true)}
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

      <div style={{ display: 'grid', gridTemplateColumns: selectedNotice ? '1.2fr 1fr' : '1fr', gap: '20px' }}>
        {/* Cột danh sách các thông báo */}
        <div style={{ backgroundColor: '#FFFFFF', borderRadius: '12px', border: '1px solid #E2E8F0', padding: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <h2 style={{ fontSize: '16px', fontWeight: 700, margin: 0, color: '#1E293B' }}>
              Danh sách biên bản thông báo ({filteredNotices.length})
            </h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              {unreadCount > 0 && onMarkViewed && (
                <button
                  type="button"
                  onClick={onMarkViewed}
                  style={{
                    background: '#FFF7ED',
                    border: '1px solid #FDBA74',
                    borderRadius: '6px',
                    padding: '4px 10px',
                    color: '#C2410C',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Đánh dấu đã xem ({unreadCount})
                </button>
              )}
              <button
                type="button"
                onClick={() => loadNotices(true)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#C2410C',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Tải lại
              </button>
            </div>
          </div>

          {/* Advance Search Bar */}
          <div
            style={{
              display: 'flex',
              gap: '10px',
              alignItems: 'center',
              backgroundColor: '#F8FAFC',
              padding: '12px 14px',
              borderRadius: '8px',
              border: '1px solid #E2E8F0',
              marginBottom: 14,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ flex: '1 1 180px', minWidth: '150px' }}>
              <input
                type="text"
                placeholder="Tìm mã, loại vi phạm, phòng (có dấu & không dấu)..."
                value={searchTerm}
                onChange={e => {
                  setSearchTerm(e.target.value);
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

            <div style={{ minWidth: '130px' }}>
              <select
                value={filterLevel}
                onChange={e => {
                  setFilterLevel(e.target.value);
                  setCurrentPage(1);
                }}
                style={{
                  width: '100%',
                  padding: '6px 10px',
                  borderRadius: '6px',
                  border: '1px solid #CBD5E1',
                  fontSize: '12px',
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

            <div style={{ minWidth: '140px' }}>
              <select
                value={filterCanAppeal}
                onChange={e => {
                  setFilterCanAppeal(e.target.value as any);
                  setCurrentPage(1);
                }}
                style={{
                  width: '100%',
                  padding: '6px 10px',
                  borderRadius: '6px',
                  border: '1px solid #CBD5E1',
                  fontSize: '12px',
                  backgroundColor: '#FFF',
                }}
              >
                <option value="all">Tất cả thời hạn</option>
                <option value="can">Còn hạn khiếu nại (24h)</option>
                <option value="expired">Đã hết hạn / Đã khiếu nại</option>
              </select>
            </div>

            <div style={{ minWidth: '145px' }}>
              <select
                value={sortOrder}
                onChange={e => setSortOrder(e.target.value as 'desc' | 'asc')}
                style={{
                  width: '100%',
                  padding: '6px 10px',
                  borderRadius: '6px',
                  border: '1px solid #CBD5E1',
                  fontSize: '12px',
                  backgroundColor: '#FFF',
                  fontWeight: 600,
                }}
              >
                <option value="desc">Mới nhất trước ↓</option>
                <option value="asc">Cũ nhất trước ↑</option>
              </select>
            </div>

            {(searchTerm || filterLevel || filterCanAppeal !== 'all' || sortOrder !== 'desc') && (
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  setFilterLevel('');
                  setFilterCanAppeal('all');
                  setSortOrder('desc');
                  setCurrentPage(1);
                }}
                style={{
                  padding: '6px 10px',
                  borderRadius: '6px',
                  border: '1px solid #CBD5E1',
                  backgroundColor: '#FFF',
                  color: '#64748B',
                  fontSize: '12px',
                  cursor: 'pointer',
                }}
              >
                Đặt lại
              </button>
            )}
          </div>

          {loading ? (
            <div style={{ textAlign: 'center', padding: '30px', color: '#64748B' }}>Đang nạp dữ liệu thông báo...</div>
          ) : notices.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px', color: '#64748B' }}>
              <strong>Không có thông báo vi phạm nào</strong>
              <p style={{ fontSize: '13px', margin: '4px 0 0' }}>Bạn luôn tuân thủ rất tốt nội quy ký túc xá.</p>
            </div>
          ) : (
            <>
              {/* Bảng thông báo: Chuẩn không co, không trượt ngang */}
              <div className="fud-table-wrapper" style={{ border: 'none', borderRadius: 0 }}>
                <table className="fud-table">
                  <colgroup>
                    <col style={{ width: '22%' }} />
                    <col style={{ width: '40%' }} />
                    <col style={{ width: '18%' }} />
                    <col style={{ width: '20%' }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Mã biên bản</th>
                      <th>Lỗi vi phạm</th>
                      <th>Mức độ</th>
                      <th>Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedNotices.map(n => {
                      const isSelected = selectedNotice?.id === n.id;
                      return (
                        <tr
                          key={n.id}
                          tabIndex={0}
                          aria-selected={isSelected}
                          onClick={() => handleOpenNotice(n)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              handleOpenNotice(n);
                            }
                          }}
                          style={{
                            cursor: 'pointer',
                            backgroundColor: isSelected ? '#FFF7ED' : 'transparent',
                            transition: 'all 0.15s ease',
                          }}
                        >
                          {/* Mã biên bản (1 dòng, hover xem full) */}
                          <td>
                            <span className="cell-text-1line" title={n.code} style={{ fontWeight: 700, color: '#C2410C' }}>
                              {n.code}
                            </span>
                          </td>

                          {/* Hành vi vi phạm (3 dòng, hover xem full) */}
                          <td>
                            <div className="cell-text-3line" title={`${n.violationTypeName} (${formatDate(n.occurrenceTime)})`}>
                              <span style={{ fontWeight: 600 }}>{n.violationTypeName}</span>
                              <div style={{ fontSize: '11px', color: '#64748B' }}>
                                {formatDate(n.occurrenceTime)}
                              </div>
                            </div>
                          </td>

                          {/* Mức độ (1 dòng, hover xem full) */}
                          <td>
                            <span className="cell-text-1line" title={n.finalLevel || n.initialLevel || 'Chờ xử lý'} style={{ fontWeight: 600, color: n.finalLevel ? '#DC2626' : '#EA580C' }}>
                              {n.finalLevel || n.initialLevel || 'Đang xử lý'}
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
                                backgroundColor:
                                  n.status === 'Recorded' ? '#FEF3C7' :
                                    n.status === 'Finalized' ? '#FEE2E2' : '#F1F5F9',
                                color:
                                  n.status === 'Recorded' ? '#92400E' :
                                    n.status === 'Finalized' ? '#B91C1C' : '#475569',
                              }}
                            >
                              {VIOLATION_STATUS_VI[n.status] || n.status}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Phân trang danh sách thông báo */}
              <Pagination
                currentPage={validCurrentPage}
                totalItems={filteredNotices.length}
                pageSize={PAGE_SIZE}
                onPageChange={page => setCurrentPage(page)}
                itemName="thông báo"
              />
            </>
          )}
        </div>

        {/* Cột Chi tiết biên bản & Phản hồi */}
        {selectedNotice && (
          <div style={{ backgroundColor: '#FFFFFF', borderRadius: '12px', border: '1px solid #E2E8F0', padding: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div>
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#C2410C', textTransform: 'uppercase' }}>
                  Chi tiết hồ sơ
                </span>
                <h3 style={{ fontSize: '18px', fontWeight: 700, margin: '2px 0 0', color: '#0F172A' }}>
                  {selectedNotice.code}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNotice(null)}
                style={{ background: 'none', border: 'none', fontSize: '18px', cursor: 'pointer', color: '#000000ff' }}
              >
                Đóng
              </button>
            </div>

            {/* Thông tin biên bản */}
            <div style={{ backgroundColor: '#F8FAFC', borderRadius: '8px', padding: '14px', fontSize: '13px', lineHeight: 1.8, marginBottom: 16 }}>
              <div><strong>Hành vi vi phạm:</strong> <span style={{ color: '#B91C1C', fontWeight: 600 }}>{selectedNotice.violationTypeName}</span></div>
              <div><strong>Thời điểm vi phạm:</strong> {formatDateTime(selectedNotice.occurrenceTime)}</div>
              <div><strong>Vị trí:</strong> Phòng {selectedNotice.roomNumber} ({selectedNotice.blockName})</div>
              <div><strong>Kết luận chính thức:</strong> <span style={{ color: '#DC2626', fontWeight: 700 }}>{selectedNotice.finalLevel || 'Chờ kết luận'}</span></div>
              {selectedNotice.requestDeadline && selectedNotice.status === 'Recorded' && (
                <div><strong>Hạn gửi khiếu nại (24h):</strong> <span style={{ color: '#B45309', fontWeight: 600 }}>{formatDateTime(selectedNotice.requestDeadline)}</span></div>
              )}
            </div>

            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: 4 }}>Mô tả từ Bảo vệ:</div>
              <div style={{ backgroundColor: '#F1F5F9', padding: '10px', borderRadius: '6px', fontSize: '13px', wordBreak: 'break-word' }}>
                {selectedNotice.description || 'Không có mô tả chi tiết'}
              </div>
            </div>

            {/* Ảnh minh chứng từ bảo vệ */}
            {selectedNotice.evidences.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: 6 }}>Ảnh minh chứng từ bảo vệ:</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(80px, 1fr))', gap: '8px' }}>
                  {selectedNotice.evidences.map((ev, i) => {
                    const safeUrl = toSafeHref(ev.fileUrl);
                    if (!safeUrl) return null;
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setPreviewImageUrl(safeUrl)}
                        style={{ padding: 0, border: 'none', background: 'none', cursor: 'pointer' }}
                        title="Bấm để phóng to ảnh"
                      >
                        <img src={safeUrl} alt="evidence" style={{ width: '100%', height: '65px', objectFit: 'cover', borderRadius: '6px' }} />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Khối phản hồi chính thức từ Ban Quản lý (Sinh viên xem được phản hồi) */}
            {selectedNotice.managerNote && (
              <div style={{ backgroundColor: '#F0FDF4', border: '1px solid #86EFAC', borderRadius: '8px', padding: '14px', marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: 6 }}>
                  <strong style={{ color: '#166534', fontSize: '13px' }}>Phản hồi & Kết luận từ Ban Quản lý:</strong>
                </div>
                <div style={{ fontSize: '13px', color: '#14532D', whiteSpace: 'pre-line', lineHeight: 1.6, wordBreak: 'break-word', backgroundColor: '#FFFFFF', padding: '10px', borderRadius: '6px', border: '1px solid #DCFCE7' }}>
                  {selectedNotice.managerNote}
                </div>
                {selectedNotice.finalizedTime && (
                  <div style={{ fontSize: '11px', color: '#15803D', marginTop: 6, textAlign: 'right' }}>
                    Thời gian kết luận: {formatDateTime(selectedNotice.finalizedTime)}
                  </div>
                )}
              </div>
            )}

            {/* Quyền khiếu nại qua trang Tạo đơn (chỉ hiển thị khi không bị đình chỉ, còn hạn 24h và chưa có đơn khiếu nại liên kết) */}
            {selectedNotice.status === 'Recorded' && !selectedNotice.linkedRequestId && !isExpired(selectedNotice.requestDeadline) && (
              <div style={{ textAlign: 'center', padding: '16px', backgroundColor: isSuspended ? '#FEF2F2' : '#FFF7ED', borderRadius: '8px', border: `1px solid ${isSuspended ? '#FECACA' : '#FFEDD5'}` }}>
                {isSuspended ? (
                  <p style={{ fontSize: '13px', color: '#991B1B', margin: 0, lineHeight: 1.5 }}>
                    Tài khoản đang trong diện đình chỉ nội trú nên chức năng gửi khiếu nại trực tuyến tạm khóa. Vui lòng liên hệ trực tiếp Ban Quản lý KTX để được hỗ trợ.
                  </p>
                ) : (
                  <>
                    <p style={{ fontSize: '13px', color: '#9A3412', margin: '0 0 10px', lineHeight: 1.5 }}>
                      Nếu bạn nhận thấy nội dung biên bản vi phạm này chưa chính xác, bạn có quyền gửi khiếu nại trong vòng 24h qua trang <strong>Tạo đơn yêu cầu</strong> (Mục: Khiếu nại vi phạm).
                    </p>
                    {onGoToAppeal && (
                      <button
                        type="button"
                        onClick={() => onGoToAppeal(selectedNotice)}
                        style={{
                          padding: '9px 18px',
                          backgroundColor: '#C2410C',
                          color: '#FFFFFF',
                          border: 'none',
                          borderRadius: '6px',
                          fontWeight: 600,
                          fontSize: '13px',
                          cursor: 'pointer',
                          boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                        }}
                      >
                        Tới trang Tạo đơn / Khiếu nại →
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <ImageLightboxModal
        imageUrl={previewImageUrl}
        title="Ảnh minh chứng vi phạm"
        onClose={() => setPreviewImageUrl(null)}
      />
    </div>
  );
};
