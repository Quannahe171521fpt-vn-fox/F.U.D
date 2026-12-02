const trimTrailingSlash = (value: string) => value.replace(/\/+$/, '');
const DEFAULT_GOOGLE_CLIENT_ID = '574869794473-o8hm38oe9p614e6n9snsblmp2vg9hh1f.apps.googleusercontent.com';

const apiBaseUrl = trimTrailingSlash((import.meta.env.VITE_API_BASE_URL || '/api').trim());

const deriveNotificationHubUrl = (baseApiUrl: string): string => {
  const explicit = (import.meta.env.VITE_SIGNALR_HUB_URL || '').trim();
  if (explicit) {
    return trimTrailingSlash(explicit);
  }
  const originPrefix = baseApiUrl.replace(/\/api$/i, '');
  return `${originPrefix}/hubs/notifications`;
};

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
  googleClientId: (import.meta.env.VITE_GOOGLE_CLIENT_ID || DEFAULT_GOOGLE_CLIENT_ID).trim(),
} as const;
