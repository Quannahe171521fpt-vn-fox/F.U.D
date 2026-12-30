import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { changeStudentPassword, type ChangeStudentPasswordResult } from '../services/authApi';

interface ChangeStudentSignatureModalProps {
  isOpen: boolean;
  hasPassword: boolean;
  isUsingDefaultSignature: boolean;
  onClose: () => void;
  onSuccess: (result: ChangeStudentPasswordResult) => void;
}

export const ChangeStudentSignatureModal: React.FC<ChangeStudentSignatureModalProps> = ({
  isOpen,
  hasPassword,
  isUsingDefaultSignature,
  onClose,
  onSuccess,
}) => {
  if (!isOpen || typeof document === 'undefined') {
    return null;
  }

  return (
    <ChangeStudentSignatureDialog
      hasPassword={hasPassword}
      isUsingDefaultSignature={isUsingDefaultSignature}
      onClose={onClose}
      onSuccess={onSuccess}
    />
  );
};

const ChangeStudentSignatureDialog: React.FC<Omit<ChangeStudentSignatureModalProps, 'isOpen'>> = ({
  hasPassword,
  isUsingDefaultSignature,
  onClose,
  onSuccess,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [submitting, onClose]);

  const hasMinLen = newPassword.length >= 5 && newPassword.length <= 128;
  const hasUpper = /[A-Z]/.test(newPassword);
  const hasLower = /[a-z]/.test(newPassword);
  const hasDigit = /[0-9]/.test(newPassword);
  const isPasswordValid = hasMinLen && hasUpper && hasLower && hasDigit;
  const isMatch = confirmPassword.length > 0 && newPassword === confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    if (hasPassword && !currentPassword) {
      setErrorMsg('Vui lòng nhập mã xác nhận hiện tại.');
      return;
    }
    if (!isPasswordValid) {
      setErrorMsg('Mã xác nhận mới phải từ 5 đến 128 ký tự, gồm chữ hoa, chữ thường và chữ số.');
      return;
    }
    if (hasPassword && newPassword === currentPassword) {
      setErrorMsg('Mã xác nhận mới phải khác mã xác nhận hiện tại.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('Xác nhận mã xác nhận mới không khớp.');
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    try {
      const result = await changeStudentPassword({
        currentPassword: hasPassword ? currentPassword : undefined,
        newPassword,
        confirmPassword,
      });
      onSuccess(result);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Đổi mã xác nhận thất bại.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderRuleRow = (ok: boolean, text: string) => (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        fontSize: '12px',
        color: newPassword.length === 0 ? '#64748B' : ok ? '#15803D' : '#B91C1C',
        fontWeight: newPassword.length > 0 && ok ? 600 : 400,
      }}
    >
      <span aria-hidden="true" style={{ width: 14, textAlign: 'center', fontWeight: 700 }}>
        {newPassword.length === 0 ? '•' : ok ? '✓' : '✕'}
      </span>
      <span>{text}</span>
    </div>
  );

  const inputRowStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  };

  const inputStyle: React.CSSProperties = {
    flex: 1,
    padding: '9px 12px',
    borderRadius: '8px',
    border: '1px solid #CBD5E1',
    fontSize: '13.5px',
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
  };

  const toggleBtnStyle: React.CSSProperties = {
    padding: '9px 12px',
    borderRadius: '8px',
    border: '1px solid #CBD5E1',
    backgroundColor: '#F8FAFC',
    color: '#334155',
    fontSize: '12px',
    fontWeight: 600,
    cursor: submitting ? 'not-allowed' : 'pointer',
    whiteSpace: 'nowrap',
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="student-signature-modal-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10050,
        backgroundColor: 'rgba(15, 23, 42, 0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: '#FFFFFF',
          borderRadius: '14px',
          maxWidth: 480,
          width: '100%',
          maxHeight: '90vh',
          overflowY: 'auto',
          padding: '24px',
          boxShadow: '0 24px 36px -12px rgba(15, 23, 42, 0.25)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 14 }}>
          <div>
            <div style={{ fontSize: '11px', fontWeight: 700, color: '#0369A1', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
              Bảo mật &amp; Xác nhận bàn giao
            </div>
            <h2 id="student-signature-modal-title" style={{ fontSize: '18px', fontWeight: 700, color: '#0F172A', margin: '4px 0 0' }}>
              {hasPassword ? 'Đổi mã xác nhận' : 'Thiết lập mã xác nhận'}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            disabled={submitting}
            onClick={onClose}
            style={{
              background: '#F1F5F9',
              border: 'none',
              borderRadius: '8px',
              width: 32,
              height: 32,
              color: '#475569',
              fontWeight: 700,
              cursor: submitting ? 'not-allowed' : 'pointer',
              flexShrink: 0,
            }}
          >
            ✕
          </button>
        </div>

        <div
          style={{
            backgroundColor: isUsingDefaultSignature ? '#FFFBEB' : '#F0F9FF',
            border: `1px solid ${isUsingDefaultSignature ? '#FDE68A' : '#BAE6FD'}`,
            borderRadius: '10px',
            padding: '10px 12px',
            fontSize: '12.5px',
            color: isUsingDefaultSignature ? '#92400E' : '#0C4A6E',
            lineHeight: 1.55,
            marginBottom: 16,
          }}
        >
          <div>
            Mã xác nhận dùng để xác nhận các biên bản <strong>Nhận phòng</strong>, <strong>Chuyển giường</strong> và <strong>Trả phòng</strong> với Đội Bảo vệ (đăng nhập cổng vẫn dùng Google).
          </div>
          {isUsingDefaultSignature && (
            <div style={{ marginTop: 4 }}>
              Bạn đang dùng mã xác nhận mặc định được gửi qua email khi tạo tài khoản.
            </div>
          )}
        </div>

        {errorMsg && (
          <div
            role="alert"
            style={{
              backgroundColor: '#FEF2F2',
              border: '1px solid #FCA5A5',
              color: '#B91C1C',
              borderRadius: '8px',
              padding: '10px 12px',
              fontSize: '13px',
              fontWeight: 600,
              marginBottom: 14,
            }}
          >
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {hasPassword && (
            <div>
              <label
                htmlFor="student-current-signature"
                style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: 6 }}
              >
                Mã xác nhận hiện tại *
              </label>
              <div style={inputRowStyle}>
                <input
                  id="student-current-signature"
                  type={showCurrent ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={currentPassword}
                  disabled={submitting}
                  onChange={(e) => {
                    setCurrentPassword(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  placeholder="Nhập mã xác nhận hiện tại"
                  style={inputStyle}
                />
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setShowCurrent((p) => !p)}
                  style={toggleBtnStyle}
                >
                  {showCurrent ? 'Ẩn' : 'Hiện'}
                </button>
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="student-new-signature"
              style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: 6 }}
            >
              Mã xác nhận mới *
            </label>
            <div style={inputRowStyle}>
              <input
                id="student-new-signature"
                type={showNew ? 'text' : 'password'}
                autoComplete="new-password"
                value={newPassword}
                disabled={submitting}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder="Nhập mã xác nhận mới"
                style={inputStyle}
              />
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowNew((p) => !p)}
                style={toggleBtnStyle}
              >
                {showNew ? 'Ẩn' : 'Hiện'}
              </button>
            </div>
            <div
              style={{
                marginTop: 8,
                padding: '8px 10px',
                backgroundColor: '#F8FAFC',
                borderRadius: '8px',
                border: '1px solid #E2E8F0',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              {renderRuleRow(hasMinLen, 'Từ 5 đến 128 ký tự')}
              {renderRuleRow(hasUpper, 'Ít nhất 1 chữ hoa (A-Z)')}
              {renderRuleRow(hasLower, 'Ít nhất 1 chữ thường (a-z)')}
              {renderRuleRow(hasDigit, 'Ít nhất 1 chữ số (0-9)')}
            </div>
          </div>

          <div>
            <label
              htmlFor="student-confirm-signature"
              style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: 6 }}
            >
              Nhập lại mã xác nhận mới *
            </label>
            <div style={inputRowStyle}>
              <input
                id="student-confirm-signature"
                type={showConfirm ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                disabled={submitting}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder="Nhập lại mã xác nhận mới"
                style={inputStyle}
              />
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowConfirm((p) => !p)}
                style={toggleBtnStyle}
              >
                {showConfirm ? 'Ẩn' : 'Hiện'}
              </button>
            </div>
            {confirmPassword.length > 0 && (
              <div
                style={{
                  marginTop: 5,
                  fontSize: '12px',
                  fontWeight: 600,
                  color: isMatch ? '#15803D' : '#B91C1C',
                }}
              >
                {isMatch ? '✓ Mã xác nhận trùng khớp' : '✕ Mã xác nhận chưa khớp'}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              style={{
                padding: '9px 16px',
                borderRadius: '8px',
                border: '1px solid #CBD5E1',
                backgroundColor: '#FFFFFF',
                color: '#334155',
                fontSize: '13px',
                fontWeight: 600,
                cursor: submitting ? 'not-allowed' : 'pointer',
              }}
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting || !isPasswordValid || !isMatch || (hasPassword && !currentPassword)}
              style={{
                padding: '9px 18px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: '#0369A1',
                color: '#FFFFFF',
                fontSize: '13px',
                fontWeight: 700,
                cursor:
                  submitting || !isPasswordValid || !isMatch || (hasPassword && !currentPassword)
                    ? 'not-allowed'
                    : 'pointer',
                opacity:
                  submitting || !isPasswordValid || !isMatch || (hasPassword && !currentPassword) ? 0.6 : 1,
              }}
            >
              {submitting ? 'Đang lưu...' : 'Lưu mã xác nhận'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};
