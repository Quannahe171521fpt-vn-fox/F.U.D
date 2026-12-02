const trimTrailingSlash = (value: string) => value.replace(/\/+$/, '');
const DEFAULT_GOOGLE_CLIENT_ID = '574869794473-o8hm38oe9p614e6n9snsblmp2vg9hh1f.apps.googleusercontent.com';

export const env = {
  apiBaseUrl: trimTrailingSlash((import.meta.env.VITE_API_BASE_URL || '/api').trim()),
  googleClientId: (import.meta.env.VITE_GOOGLE_CLIENT_ID || DEFAULT_GOOGLE_CLIENT_ID).trim(),
} as const;
