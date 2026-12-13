import React, { useState, useEffect } from 'react';
import type { NewsItem } from '../../types/management';
import { Pagination } from '../../components/Pagination';
import { removeVietnameseTones } from '../../utils/textUtils';

interface AnnouncementsPageProps {
  newsList: NewsItem[];
  onBackToHome?: () => void;
  unreadCount?: number;
  onMarkViewed?: () => void;
}

export const AnnouncementsPage: React.FC<AnnouncementsPageProps> = ({
  newsList,
  unreadCount = 0,
  onMarkViewed,
}) => {
  const [selectedNews, setSelectedNews] = useState<NewsItem | null>(null);
  const [searchKeyword, setSearchKeyword] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8; // 8 items per page

  useEffect(() => {
    if (!selectedNews) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedNews(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedNews]);

  // Only published news is visible to students
  const publishedNews = newsList.filter((n) => n.status === 'Published');

  const filteredNews = publishedNews.filter((item) => {
    if (!searchKeyword.trim()) return true;
    const term = removeVietnameseTones(searchKeyword);
    const titleNorm = removeVietnameseTones(item.title || '');
    const contentNorm = removeVietnameseTones(item.content || '');
    return titleNorm.includes(term) || contentNorm.includes(term);
  });

  const totalPages = Math.max(1, Math.ceil(filteredNews.length / pageSize));
  const validCurrentPage = Math.min(currentPage, totalPages);
  const paginatedNews = filteredNews.slice(
    (validCurrentPage - 1) * pageSize,
    validCurrentPage * pageSize
  );

  const handleSearchChange = (kw: string) => {
    setSearchKeyword(kw);
    setCurrentPage(1);
  };

  return (
    <div className="announcements-page-wrapper">
      <div className="announcements-hero-header">
        <div className="announcements-inner-header">
          <h1 className="announcements-main-title">Thông báo & Tin tức Ký túc xá UDM</h1>
          <p className="announcements-desc">
            Cổng thông báo chính thức của Ban Quản lý KTX Đại học UDM về lịch đăng ký phòng,
            bảo trì cơ sở vật chất, thủ tục tạm trú và các hoạt động đời sống sinh viên.
          </p>

          <div className="announcements-search-bar">
            <input
              type="text"
              placeholder="Tìm kiếm thông báo theo từ khóa hoặc tiêu đề..."
              value={searchKeyword}
              onChange={(e) => handleSearchChange(e.target.value)}
              className="announcements-search-input"
            />
            {searchKeyword && (
              <button
                type="button"
                className="announcements-search-clear"
                onClick={() => handleSearchChange('')}
              >
                Xóa tìm kiếm
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="announcements-content-container">
        <div className="announcements-list-header">
          <h2 className="list-count-title">
            Danh sách thông báo ({filteredNews.length})
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {unreadCount > 0 && onMarkViewed && (
              <button
                type="button"
                onClick={onMarkViewed}
                style={{
                  background: '#F0F9FF',
                  border: '1px solid #BAE6FD',
                  borderRadius: '6px',
                  padding: '5px 10px',
                  color: '#0284C7',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Đánh dấu đã xem ({unreadCount})
              </button>
            )}
            <span className="list-status-badge">Thông tin chính thức</span>
          </div>
        </div>

        {filteredNews.length === 0 ? (
          <div className="no-news-box">
            <p>Không tìm thấy thông báo nào phù hợp với từ khóa tìm kiếm.</p>
          </div>
        ) : (
          <div className="announcements-cards-grid">
            {paginatedNews.map((item) => (
              <button
                key={item.id}
                type="button"
                className="announcement-item-card"
                onClick={() => {
                  setSelectedNews(item);
                  onMarkViewed?.();
                }}
              >
                <div className="announcement-item-meta">
                  <span className="announcement-item-date">
                    Ngày đăng: {item.publishedDate || item.createdDate || '—'}
                  </span>
                  {item.attachments && item.attachments.length > 0 && (
                    <span className="announcement-item-attach">
                      [{item.attachments.length} tệp đính kèm]
                    </span>
                  )}
                </div>
                <h3 className="announcement-item-title">{item.title}</h3>
                <p className="announcement-item-snippet">
                  {item.content.length > 130
                    ? `${item.content.substring(0, 130)}...`
                    : item.content}
                </p>
                <div className="announcement-item-footer">
                  <span className="announcement-read-more">Đọc toàn văn thông báo &rarr;</span>
                </div>
              </button>
            ))}
          </div>
        )}

        {/* Dedicated Announcements Pagination */}
        <Pagination
          currentPage={validCurrentPage}
          totalItems={filteredNews.length}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          itemName="thông báo"
        />
      </div>

      {/* Detail Modal */}
      {selectedNews && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="news-detail-modal-title"
          onClick={() => setSelectedNews(null)}
        >
          <div className="modal-card modal-news-detail" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title-wrap">
                <span className="news-detail-date">Ngày đăng: {selectedNews.publishedDate}</span>
                <h3 id="news-detail-modal-title" className="modal-title">{selectedNews.title}</h3>
              </div>
              <button
                type="button"
                className="modal-close-btn"
                aria-label="Đóng chi tiết thông báo"
                onClick={() => setSelectedNews(null)}
              >
                ✕
              </button>
            </div>

            <div className="news-detail-body">
              <p className="news-detail-content">{selectedNews.content}</p>

              {selectedNews.attachments && selectedNews.attachments.length > 0 && (
                <div className="news-detail-attachments">
                  <h4 className="attachments-title">Danh sách tệp đính kèm:</h4>
                  <div className="attachments-download-list">
                    {selectedNews.attachments.map((file, idx) => (
                      <div key={idx} className="file-download-item">
                        <div className="file-info-col">
                          <span className="file-name">{file.name}</span>
                          <span className="file-size">{file.size}</span>
                        </div>
                        <button
                          type="button"
                          className="btn-download"
                          onClick={() => alert(`Bắt đầu tải về tệp: ${file.name}`)}
                        >
                          Tải về
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="modal-footer-btn-row">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setSelectedNews(null)}
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
