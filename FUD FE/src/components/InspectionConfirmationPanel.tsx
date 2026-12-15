import React, { useEffect, useState } from 'react';

interface InspectionConfirmationPanelProps {
  studentName: string;
  studentCode: string;
  guardConfirmed: boolean;
  onToggleGuardConfirmed: () => void;
  studentConfirmationToken: string;
  onVerifyStudentPassword: (password: string) => Promise<string>;
  onStudentVerified: (token: string) => void;
  studentRequired?: boolean;
  resetKey?: string | number | null;
}

/**
 * Shared 2-party confirmation panel (Guard one-click + Student password verification)
 * used across Checkout, BedTransfer, and Checkin handover inspection modals.
 */
export const InspectionConfirmationPanel: React.FC<InspectionConfirmationPanelProps> = ({
  studentName,
  studentCode,
  guardConfirmed,
  onToggleGuardConfirmed,
  studentConfirmationToken,
  onVerifyStudentPassword,
  onStudentVerified,
  studentRequired = true,
  resetKey,
}) => {
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    setPasswordOpen(false);
    setPasswordInput('');
    setPasswordError('');
    setVerifying(false);
    setShowPassword(false);
  }, [resetKey]);

  const handleVerify = async () => {
    if (verifying) return;
    if (!passwordInput.trim()) {
      setPasswordError('Vui lòng nhập mật khẩu của sinh viên để xác nhận.');
      return;
    }

    setVerifying(true);
    setPasswordError('');
    try {
      const token = await onVerifyStudentPassword(passwordInput);
      onStudentVerified(token);
      setPasswordOpen(false);
      setPasswordInput('');
      setPasswordError('');
      setShowPassword(false);
    } catch (err: unknown) {
      setPasswordError(
        err instanceof Error ? err.message : 'Mật khẩu sinh viên không chính xác.'
      );
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {studentRequired && (
        <div style={{ fontSize: 12.5, fontWeight: 600, color: '#065F46' }}>
          Xác nhận của 2 bên (Bắt buộc trước khi hoàn tất kiểm tra):
        </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        <button
          type="button"
          onClick={onToggleGuardConfirmed}
          style={{
            padding: '9px 16px',
            borderRadius: 8,
            border: guardConfirmed ? '1px solid #047857' : '1px solid #0F766E',
            background: guardConfirmed ? '#047857' : '#FFFFFF',
            color: guardConfirmed ? '#FFFFFF' : '#0F766E',
            fontSize: 13,
            fontWeight: 700,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          {guardConfirmed ? '✓ Bảo vệ đã xác nhận' : 'Bảo vệ xác nhận'}
        </button>

        {studentRequired && (
          <button
            type="button"
            onClick={() => {
              if (studentConfirmationToken) return;
              setPasswordError('');
              setPasswordOpen((prev) => !prev);
            }}
            style={{
              padding: '9px 16px',
              borderRadius: 8,
              border: studentConfirmationToken ? '1px solid #047857' : '1px solid #0369A1',
              background: studentConfirmationToken ? '#047857' : '#FFFFFF',
              color: studentConfirmationToken ? '#FFFFFF' : '#0369A1',
              fontSize: 13,
              fontWeight: 700,
              cursor: studentConfirmationToken ? 'default' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            {studentConfirmationToken ? '✓ Sinh viên đã xác nhận' : 'Sinh viên xác nhận'}
          </button>
        )}
      </div>

      {studentRequired && passwordOpen && !studentConfirmationToken && (
        <div
          style={{
            background: '#FFFFFF',
            border: '1px solid #BAE6FD',
            borderRadius: 8,
            padding: '12px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ fontSize: 12.5, fontWeight: 700, color: '#0C4A6E' }}>
            Nhập mật khẩu tài khoản của sinh viên {studentName} ({studentCode}) để xác nhận biên bản:
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <input
              type={showPassword ? 'text' : 'password'}
              value={passwordInput}
              onChange={(e) => {
                setPasswordInput(e.target.value);
                if (passwordError) setPasswordError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleVerify();
                }
              }}
              placeholder="Nhập mật khẩu sinh viên..."
              autoComplete="new-password"
              disabled={verifying}
              style={{
                flex: '1 1 220px',
                padding: '8px 10px',
                borderRadius: 6,
                border: '1px solid #CBD5E1',
                fontSize: 13,
              }}
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              disabled={verifying}
              style={{
                padding: '8px 10px',
                borderRadius: 6,
                border: '1px solid #CBD5E1',
                background: '#F8FAFC',
                color: '#334155',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {showPassword ? 'Ẩn' : 'Hiện'}
            </button>
            <button
              type="button"
              onClick={() => void handleVerify()}
              disabled={verifying}
              style={{
                padding: '8px 14px',
                borderRadius: 6,
                border: 'none',
                background: '#0369A1',
                color: '#FFFFFF',
                fontSize: 12.5,
                fontWeight: 700,
                cursor: verifying ? 'not-allowed' : 'pointer',
                opacity: verifying ? 0.7 : 1,
              }}
            >
              {verifying ? 'Đang kiểm tra...' : 'Xác nhận mật khẩu'}
            </button>
            <button
              type="button"
              onClick={() => {
                setPasswordOpen(false);
                setPasswordInput('');
                setPasswordError('');
              }}
              disabled={verifying}
              style={{
                padding: '8px 12px',
                borderRadius: 6,
                border: '1px solid #CBD5E1',
                background: '#FFFFFF',
                color: '#475569',
                fontSize: 12.5,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Hủy
            </button>
          </div>
          {passwordError && (
            <div role="alert" style={{ fontSize: 12.5, fontWeight: 600, color: '#B91C1C' }}>
              {passwordError}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
