import React, { useEffect, useState } from 'react';
import { BellIcon, CloseIcon } from './Icons';
import type { NotificationItem } from '../services/api';
import { getNotificationCategoryMeta } from '../utils/notificationRouting';

export interface ToastNotificationPayload {
  id: string;
  item?: NotificationItem;
  title: string;
  content?: string | null;
  referenceType?: string | null;
}

interface NotificationToastProps {
  toast: ToastNotificationPayload;
  onDismiss: () => void;
  onOpen: (toast: ToastNotificationPayload) => void;
}

const AUTO_DISMISS_MS = 5000;

export const NotificationToast: React.FC<NotificationToastProps> = ({
  toast,
  onDismiss,
  onOpen,
}) => {
  const [isPaused, setIsPaused] = useState(false);

  useEffect(() => {
    if (isPaused) return;
    const timer = window.setTimeout(() => {
      onDismiss();
    }, AUTO_DISMISS_MS);

    return () => window.clearTimeout(timer);
  }, [isPaused, onDismiss]);

  const meta = getNotificationCategoryMeta(toast.referenceType);

  return (
    <div
      className="notification-toast-container"
      role="status"
      aria-live="polite"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
    >
      <div className="notification-toast-card">
        <button
          type="button"
          className="notification-toast-body"
          onClick={() => onOpen(toast)}
        >
          <div className="notification-toast-top">
            <span
              className="notification-category-badge"
              style={{ backgroundColor: meta.bg, color: meta.color }}
            >
              <BellIcon size={12} /> {meta.label}
            </span>
            <span className="notification-toast-hint">Vừa xong</span>
          </div>
          <div className="notification-toast-title">{toast.title}</div>
          {toast.content && (
            <div className="notification-toast-preview">{toast.content}</div>
          )}
        </button>

        <button
          type="button"
          className="notification-toast-close"
          onClick={onDismiss}
          aria-label="Đóng thông báo"
          title="Đóng"
        >
          <CloseIcon size={15} />
        </button>
      </div>
    </div>
  );
};
