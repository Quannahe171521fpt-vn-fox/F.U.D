const trimTrailingSlash = (value: string) => value.replace(/\/+$/, '');

const apiBaseUrl = trimTrailingSlash((import.meta.env.VITE_API_BASE_URL || '/api').trim());

const deriveNotificationHubUrl = (baseApiUrl: string): string => {
  const explicit = (import.meta.env.VITE_SIGNALR_HUB_URL || '').trim();
  if (explicit) {
    return trimTrailingSlash(explicit);
  }
  const originPrefix = baseApiUrl.replace(/\/api$/i, '');
  return `${originPrefix}/hubs/notifications`;
};

export const env = {
  apiBaseUrl,
  notificationHubUrl: deriveNotificationHubUrl(apiBaseUrl),
  googleClientId: (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim(),
} as const;
