import { useEffect, useRef, useState } from 'react';
import {
  getNotificationRealtimeState,
  subscribeNotificationRealtime,
  type NotificationRealtimeState,
} from '../services/notificationRealtime';
import { useIdleAwarePolling } from './useIdleAwarePolling';

interface UseRealtimeRefreshOptions {
  enabled?: boolean;
  debounceMs?: number;
  refreshOnReconnect?: boolean;
  fallbackPollingMs?: number;
}

export function useRealtimeRefresh(
  referenceTypes: readonly string[],
  onRefresh: () => void | Promise<void>,
  options: UseRealtimeRefreshOptions = {}
): NotificationRealtimeState {
  const {
    enabled = true,
    debounceMs = 250,
    refreshOnReconnect = true,
    fallbackPollingMs,
  } = options;

  const onRefreshRef = useRef(onRefresh);
  const [realtimeState, setRealtimeState] = useState<NotificationRealtimeState>(() =>
    getNotificationRealtimeState()
  );

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  });

  const typesKey = referenceTypes.map((t) => t.trim().toLowerCase()).join('|');

  useEffect(() => {
    if (!enabled) return;

    const allowedTypes = new Set(
      typesKey ? typesKey.split('|').filter(Boolean) : []
    );
    const matchAll = allowedTypes.has('*');

    let timerId: number | null = null;
    const scheduleRefresh = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      timerId = window.setTimeout(() => {
        timerId = null;
        void onRefreshRef.current();
      }, debounceMs);
    };

    const matchesType = (refType?: string | null): boolean => {
      if (matchAll) return true;
      if (!refType) return false;
      return allowedTypes.has(refType.trim().toLowerCase());
    };

    const unsubscribe = subscribeNotificationRealtime({
      onStateChange: (nextState) => {
        setRealtimeState(nextState);
      },
      onReceiveNotification: (item) => {
        if (matchesType(item.referenceType)) {
          scheduleRefresh();
        }
      },
      onNotificationsChanged: (summary) => {
        if (matchesType(summary.referenceType)) {
          scheduleRefresh();
        }
      },
      onReconnected: () => {
        if (refreshOnReconnect) {
          scheduleRefresh();
        }
      },
    });

    return () => {
      unsubscribe();
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [enabled, typesKey, debounceMs, refreshOnReconnect]);

  useIdleAwarePolling(
    () => onRefreshRef.current(),
    fallbackPollingMs ?? 30000,
    {
      enabled: enabled && Boolean(fallbackPollingMs) && realtimeState !== 'connected',
      immediate: false,
    }
  );

  return realtimeState;
}
