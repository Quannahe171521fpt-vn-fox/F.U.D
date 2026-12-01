import {
  HubConnection,
  HubConnectionBuilder,
  HubConnectionState,
  LogLevel,
} from '@microsoft/signalr';
import { env } from '../config/env';
import type { NotificationItem } from './api';
import {
  getAccessToken,
  getImpersonationToken,
  refreshAccessToken,
} from './apiClient';
import { getSessionExpirationReason } from './sessionManager';

export type NotificationRealtimeState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting';

export interface NotificationBroadcastSummary {
  title: string;
  content?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  sentTime: string;
}

export interface UnreadCountUpdatedPayload {
  unreadCount: number;
}

export interface NotificationRealtimeListeners {
  onReceiveNotification?: (item: NotificationItem) => void;
  onNotificationsChanged?: (summary: NotificationBroadcastSummary) => void;
  onUnreadCountUpdated?: (payload: UnreadCountUpdatedPayload) => void;
  onReconnected?: () => void;
  onStateChange?: (state: NotificationRealtimeState) => void;
}

let connection: HubConnection | null = null;
let activeSessionKey: string | null = null;
let currentState: NotificationRealtimeState = 'disconnected';

const listeners = new Set<NotificationRealtimeListeners>();

function setState(next: NotificationRealtimeState): void {
  if (currentState === next) return;
  currentState = next;
  listeners.forEach((listener) => listener.onStateChange?.(next));
}

export function getNotificationRealtimeState(): NotificationRealtimeState {
  return currentState;
}

export function subscribeNotificationRealtime(
  listener: NotificationRealtimeListeners
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function disconnectNotificationRealtime(): Promise<void> {
  activeSessionKey = null;
  const existing = connection;
  connection = null;
  setState('disconnected');

  if (existing) {
    try {
      await existing.stop();
    } catch {
      // Bỏ qua lỗi khi đóng kết nối cũ
    }
  }
}

export async function connectNotificationRealtime(sessionKey: string): Promise<void> {
  if (
    activeSessionKey === sessionKey &&
    connection &&
    (connection.state === HubConnectionState.Connected ||
      connection.state === HubConnectionState.Connecting ||
      connection.state === HubConnectionState.Reconnecting)
  ) {
    return;
  }

  await disconnectNotificationRealtime();

  activeSessionKey = sessionKey;
  setState('connecting');

  const conn = new HubConnectionBuilder()
    .withUrl(env.notificationHubUrl, {
      accessTokenFactory: async () => {
        if (getSessionExpirationReason() !== null) {
          return '';
        }
        const impToken = getImpersonationToken();
        if (impToken) {
          return impToken;
        }
        const token = getAccessToken();
        if (token) {
          return token;
        }
        return (await refreshAccessToken()) ?? '';
      },
      withCredentials: true,
    })
    .withAutomaticReconnect([0, 2000, 5000, 10000, 30000])
    .configureLogging(LogLevel.Warning)
    .build();

  conn.on('ReceiveNotification', (item: NotificationItem) => {
    if (connection !== conn || !item) return;
    listeners.forEach((listener) => listener.onReceiveNotification?.(item));
  });

  conn.on('NotificationsChanged', (summary: NotificationBroadcastSummary) => {
    if (connection !== conn || !summary) return;
    listeners.forEach((listener) => listener.onNotificationsChanged?.(summary));
  });

  conn.on('UnreadCountUpdated', (payload: UnreadCountUpdatedPayload) => {
    if (connection !== conn || !payload) return;
    listeners.forEach((listener) => listener.onUnreadCountUpdated?.(payload));
  });

  conn.onreconnecting(() => {
    if (connection !== conn) return;
    setState('reconnecting');
  });

  conn.onreconnected(() => {
    if (connection !== conn) return;
    setState('connected');
    listeners.forEach((listener) => listener.onReconnected?.());
  });

  conn.onclose(() => {
    if (connection !== conn) return;
    setState('disconnected');
  });

  connection = conn;

  try {
    await conn.start();
    if (connection !== conn) {
      await conn.stop().catch(() => {});
      return;
    }
    setState('connected');
  } catch {
    if (connection === conn) {
      setState('disconnected');
    }
  }
}
