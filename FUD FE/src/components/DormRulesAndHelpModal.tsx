import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { dormInfoApi } from '../services/api';
import type { FaqItem } from '../types/dormitory';

interface DormRulesAndHelpModalProps {
  isOpen: boolean;
  initialTab?: 'rules' | 'faq';
  onClose: () => void;
}

const VERIFIED_RULES: { title: string; detail: string }[] = [
  {
    title: 'Đặt phòng & Giữ phòng kỳ mới',
    detail:
      'Đơn đặt phòng hoặc giữ phòng sẽ tạo hóa đơn tương ứng và yêu cầu hoàn tất thanh toán VietQR đúng thời hạn quy định trước khi chuyển tới Ban Quản lý phê duyệt.',
  },
  {
    title: 'Thanh toán hóa đơn & Công nợ quá hạn',
    detail:
      'Khi tài khoản còn hóa đơn quá hạn hoặc công nợ kỳ trước chưa thanh toán, hệ thống sẽ tạm khóa quyền đặt phòng mới, giữ phòng và gửi đơn yêu cầu mới cho tới khi hoàn tất công nợ.',
  },
  {
    title: 'Biên bản vi phạm & Kiến nghị liên quan',
    detail:
      'Sinh viên theo dõi đầy đủ biên bản vi phạm và trạng thái xử lý tại mục Lịch sử vi phạm. Trường hợp cần giải trình hoặc gửi kiến nghị, vui lòng chọn loại đơn Yêu cầu & Kiến nghị khác hoặc liên hệ trực tiếp Văn phòng Ban Quản lý KTX (trừ trường hợp tài khoản đang bị đình chỉ nội trú).',
  },
  {
    title: 'Đơn trả phòng sớm (Check-out)',
    detail:
      'Ngày dự kiến trả phòng phải cách ngày nộp đơn tối thiểu 7 ngày và trước ngày kết thúc học kỳ hiện tại ít nhất 14 ngày. Cần thanh toán đầy đủ quyết toán điện nước & bồi thường khi trả phòng.',
  },
  {
    title: 'Đình chỉ nội trú',
    detail:
      'Tài khoản bị đình chỉ nội trú do vi phạm kỷ luật sẽ bị khóa toàn bộ quyền đặt phòng, giữ phòng và gửi đơn trực tuyến. Sinh viên cần liên hệ trực tiếp Văn phòng Ban Quản lý KTX để được xem xét và hỗ trợ.',
  },
];

const DormRulesAndHelpDialog: React.FC<{
  initialTab: 'rules' | 'faq';
  onClose: () => void;
}> = ({ initialTab, onClose }) => {
  const [activeTab, setActiveTab] = useState<'rules' | 'faq'>(initialTab);
  const [faqs, setFaqs] = useState<FaqItem[]>([]);
  const [loadingFaqs, setLoadingFaqs] = useState(false);
  const [faqError, setFaqError] = useState<string | null>(null);
  const [expandedFaqId, setExpandedFaqId] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const loadFaqs = async () => {
    setLoadingFaqs(true);
    setFaqError(null);
    try {
      const data = await dormInfoApi.getFaqs();
      const list = Array.isArray(data) ? data : [];
      setFaqs(list);
      if (list.length > 0) {
        setExpandedFaqId((prev) => prev ?? list[0].id);
      }
    } catch (err: unknown) {
      setFaqError(err instanceof Error ? err.message : 'Không thể tải danh sách câu hỏi thường gặp.');
    } finally {
      setLoadingFaqs(false);
    }
  };

  useEffect(() => {
    if (activeTab !== 'faq' || faqs.length > 0 || loadingFaqs || faqError) {
      return;
    }
    let cancelled = false;
    setLoadingFaqs(true);
    dormInfoApi
      .getFaqs()
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : [];
        setFaqs(list);
        if (list.length > 0) {
          setExpandedFaqId((prev) => prev ?? list[0].id);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setFaqError(err instanceof Error ? err.message : 'Không thể tải danh sách câu hỏi thường gặp.');
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingFaqs(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, faqs.length, loadingFaqs, faqError]);

  if (typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="dorm-help-modal-title"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10050,
        backgroundColor: 'rgba(15, 23, 42, 0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: '#FFFFFF',
          borderRadius: '14px',
          maxWidth: '720px',
          width: '100%',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 20px 35px -10px rgba(15, 23, 42, 0.25)',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            padding: '20px 24px 16px',
            borderBottom: '1px solid #E2E8F0',
          }}
        >
          <div>
            <h2
              id="dorm-help-modal-title"
              style={{ margin: 0, fontSize: '19px', fontWeight: 700, color: '#0F172A' }}
            >
              Trợ giúp &amp; Nội quy KTX Đại học UDM
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#475569' }}>
              Quy định vận hành nội trú, giải đáp thắc mắc và kênh hỗ trợ Ban Quản lý
            </p>
          </div>
          <button
            type="button"
            aria-label="Đóng Trợ giúp và Nội quy KTX"
            onClick={onClose}
            style={{
              background: '#F1F5F9',
              border: '1px solid #CBD5E1',
              borderRadius: '8px',
              width: 44,
              height: 44,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '15px',
              fontWeight: 700,
              color: '#334155',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            ✕
          </button>
        </div>

        {/* Tabs */}
        <div
          style={{
            display: 'flex',
            gap: '8px',
            padding: '12px 24px',
            backgroundColor: '#F8FAFC',
            borderBottom: '1px solid #E2E8F0',
          }}
        >
          <button
            type="button"
            onClick={() => setActiveTab('rules')}
            style={{
              padding: '8px 14px',
              borderRadius: '8px',
              border: activeTab === 'rules' ? '1px solid #0369A1' : '1px solid #CBD5E1',
              backgroundColor: activeTab === 'rules' ? '#0369A1' : '#FFFFFF',
              color: activeTab === 'rules' ? '#FFFFFF' : '#334155',
              fontSize: '13px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Nội quy &amp; Quy trình KTX
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('faq')}
            style={{
              padding: '8px 14px',
              borderRadius: '8px',
              border: activeTab === 'faq' ? '1px solid #0369A1' : '1px solid #CBD5E1',
              backgroundColor: activeTab === 'faq' ? '#0369A1' : '#FFFFFF',
              color: activeTab === 'faq' ? '#FFFFFF' : '#334155',
              fontSize: '13px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Câu hỏi thường gặp (FAQ)
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '20px 24px', overflowY: 'auto', flex: 1 }}>
          {activeTab === 'rules' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {VERIFIED_RULES.map((rule) => (
                <div
                  key={rule.title}
                  style={{
                    padding: '14px 16px',
                    backgroundColor: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: '10px',
                  }}
                >
                  <div style={{ fontSize: '14px', fontWeight: 700, color: '#0F172A', marginBottom: 4 }}>
                    {rule.title}
                  </div>
                  <div style={{ fontSize: '13px', color: '#334155', lineHeight: 1.6 }}>
                    {rule.detail}
                  </div>
                </div>
              ))}

              <div
                style={{
                  marginTop: 4,
                  padding: '14px 16px',
                  backgroundColor: '#F0F9FF',
                  border: '1px solid #7DD3FC',
                  borderRadius: '10px',
                  fontSize: '13px',
                  color: '#0369A1',
                  lineHeight: 1.6,
                }}
              >
                <strong>Liên hệ Văn phòng Ban Quản lý KTX:</strong> Hotline{' '}
                <strong>(024) 7300 1866</strong> · Email <strong>ktx@udm.edu.vn</strong>
              </div>
            </div>
          ) : loadingFaqs ? (
            <div style={{ textAlign: 'center', padding: '32px 16px', color: '#475569', fontSize: '14px' }}>
              Đang tải câu hỏi thường gặp...
            </div>
          ) : faqError ? (
            <div
              style={{
                padding: '14px 16px',
                backgroundColor: '#FEF2F2',
                border: '1px solid #FCA5A5',
                borderRadius: '10px',
                color: '#991B1B',
                fontSize: '13px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <span>{faqError}</span>
              <button
                type="button"
                onClick={() => void loadFaqs()}
                style={{
                  padding: '6px 12px',
                  backgroundColor: '#FFFFFF',
                  color: '#991B1B',
                  border: '1px solid #FCA5A5',
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Thử lại
              </button>
            </div>
          ) : faqs.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '32px 16px', color: '#475569', fontSize: '14px' }}>
              Chưa có mục câu hỏi thường gặp nào được công bố.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {faqs.map((faq) => {
                const expanded = expandedFaqId === faq.id;
                return (
                  <div
                    key={faq.id}
                    style={{
                      border: '1px solid #E2E8F0',
                      borderRadius: '10px',
                      overflow: 'hidden',
                      backgroundColor: '#FFFFFF',
                    }}
                  >
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => setExpandedFaqId(expanded ? null : faq.id)}
                      style={{
                        width: '100%',
                        padding: '13px 16px',
                        backgroundColor: expanded ? '#FFF7ED' : '#FFFFFF',
                        border: 'none',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 12,
                        textAlign: 'left',
                        cursor: 'pointer',
                        color: '#0F172A',
                        fontSize: '14px',
                        fontWeight: 600,
                      }}
                    >
                      <span>{faq.question}</span>
                      <span style={{ color: '#0369A1', fontWeight: 700, flexShrink: 0 }}>
                        {expanded ? '−' : '+'}
                      </span>
                    </button>
                    {expanded && (
                      <div
                        style={{
                          padding: '12px 16px 14px',
                          borderTop: '1px solid #E2E8F0',
                          fontSize: '13px',
                          color: '#334155',
                          lineHeight: 1.65,
                          whiteSpace: 'pre-line',
                        }}
                      >
                        {faq.answer}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '12px 24px',
            borderTop: '1px solid #E2E8F0',
            backgroundColor: '#F8FAFC',
            display: 'flex',
            justifyContent: 'flex-end',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '8px 18px',
              backgroundColor: '#0F172A',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: '8px',
              fontSize: '13px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Đóng
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export const DormRulesAndHelpModal: React.FC<DormRulesAndHelpModalProps> = ({
  isOpen,
  initialTab = 'rules',
  onClose,
}) => {
  if (!isOpen) return null;
  return <DormRulesAndHelpDialog initialTab={initialTab} onClose={onClose} />;
};
