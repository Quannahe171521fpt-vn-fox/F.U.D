import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { ClockIcon, CloseIcon, ShieldIcon } from './Icons';

interface ImpersonationBannerProps {
  onExit?: () => void;
}

export const ImpersonationBanner: React.FC<ImpersonationBannerProps> = ({ onExit }) => {
  const { impersonation, stopImpersonation } = useAuth();
  const [minutesLeft, setMinutesLeft] = useState<number>(0);

  useEffect(() => {
    if (!impersonation) return;

    const updateRemaining = () => {
      const remaining = Math.max(0, Math.ceil((impersonation.expiresAt - Date.now()) / (1000 * 60)));
      setMinutesLeft(remaining);
    };

    updateRemaining();
    const interval = setInterval(updateRemaining, 30000);
    return () => clearInterval(interval);
  }, [impersonation]);

  if (!impersonation) return null;

  const { student } = impersonation;

  return (
    <aside
      role="status"
      aria-live="polite"
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 9999,
        backgroundColor: '#0369A1',
        backgroundImage: 'linear-gradient(90deg, #075985 0%, #0369A1 50%, #0284C7 100%)',
        color: '#FFFFFF',
        padding: '10px 24px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '16px',
        flexWrap: 'wrap',
        boxShadow: '0 4px 14px rgba(3, 105, 161, 0.28)',
        borderBottom: '2px solid #7DD3FC',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
        <span aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center' }}>
          <ShieldIcon size={20} />
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '14px' }}>
          <strong style={{ letterSpacing: '0.3px', textTransform: 'uppercase', fontSize: '13px' }}>
            Đang đăng nhập thay sinh viên
          </strong>
          <span style={{ opacity: 0.85 }}>|</span>
          <span>
            Họ tên: <strong>{student.fullName}</strong>
          </span>
          <span style={{ opacity: 0.85 }}>•</span>
          <span>
            MSSV:{' '}
            <code
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.2)',
                padding: '2px 8px',
                borderRadius: '4px',
                fontWeight: 700,
                color: '#F0F9FF',
              }}
            >
              {student.code}
            </code>
          </span>
          {student.email && (
            <>
              <span style={{ opacity: 0.85 }}>•</span>
              <span style={{ fontSize: '13px', opacity: 0.95 }}>({student.email})</span>
            </>
          )}
          {minutesLeft > 0 && (
              <span
                style={{
                  fontSize: '12px',
                  backgroundColor: 'rgba(15, 23, 42, 0.35)',
                  padding: '2px 8px',
                  borderRadius: '12px',
                  marginLeft: '4px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <ClockIcon size={12} /> Phiên còn ~{minutesLeft} phút
              </span>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={() => (onExit ? onExit() : stopImpersonation())}
        style={{
          padding: '8px 18px',
          backgroundColor: '#FFFFFF',
          color: '#0369A1',
          border: 'none',
          borderRadius: '8px',
          fontWeight: 700,
          fontSize: '13px',
          cursor: 'pointer',
          whiteSpace: 'nowrap',
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          boxShadow: '0 2px 6px rgba(0, 0, 0, 0.15)',
          transition: 'all 0.15s ease-in-out',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.backgroundColor = '#F0F9FF';
          e.currentTarget.style.transform = 'translateY(-1px)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.backgroundColor = '#FFFFFF';
          e.currentTarget.style.transform = 'none';
        }}
      >
        <CloseIcon size={14} />
        <span>Thoát và về Dashboard Quản lý</span>
      </button>
    </aside>
  );
};

