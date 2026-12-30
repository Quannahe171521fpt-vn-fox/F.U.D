import { authFetch, setAccessToken } from './apiClient';
import { clearSessionStorage, recordUserActivity, saveSessionMeta } from './sessionManager';
import { env } from '../config/env';

async function parseAuthResponse(res: Response, defaultMsg: string) {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`${defaultMsg} (HTTP ${res.status})`);
  }
}

export async function loginWithCredentials(account: string, password: string) {
  const res = await fetch(`${env.apiBaseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ account, password }),
  });

  const json = await parseAuthResponse(res, 'Lỗi máy chủ khi đăng nhập');
  if (!res.ok) throw new Error(json.message || 'Đăng nhập thất bại');
  setAccessToken(json.data.accessToken);
  saveSessionMeta({
    idleTimeoutMinutes: json.data?.idleTimeoutMinutes,
    absoluteExpiresAt: json.data?.absoluteExpiresAt,
  });
  recordUserActivity(true);
  return json.data;
}

export async function loginWithGoogle(idToken: string) {
  const cleanToken = (idToken || '').trim().replace(/^["']+|["']+$/g, '');
  const res = await fetch(`${env.apiBaseUrl}/auth/google-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ idToken: cleanToken }),
  });

  const json = await parseAuthResponse(res, 'Lỗi máy chủ khi đăng nhập Google');
  if (!res.ok) throw new Error(json.message || 'Đăng nhập Google thất bại');
  setAccessToken(json.data.accessToken);
  saveSessionMeta({
    idleTimeoutMinutes: json.data?.idleTimeoutMinutes,
    absoluteExpiresAt: json.data?.absoluteExpiresAt,
  });
  recordUserActivity(true);
  return json.data;
}

export async function logoutApi() {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller && typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), 4000)
      : null;

  try {
    await fetch(`${env.apiBaseUrl}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      signal: controller?.signal,
    });
  } catch {
    // best-effort logout request; still clear local session in finally
  } finally {
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
    }
    setAccessToken(null);
    clearSessionStorage();
  }
}

export async function fetchCurrentUser() {
  const res = await authFetch(`${env.apiBaseUrl}/auth/me`);
  if (!res.ok) return null;
  const json = await res.json();
  return json.data;
}

export interface ChangeStudentPasswordPayload {
  currentPassword?: string;
  newPassword: string;
  confirmPassword: string;
}

export interface ChangeStudentPasswordResult {
  hasPassword: boolean;
  isUsingDefaultSignature: boolean;
}

export async function changeStudentPassword(
  payload: ChangeStudentPasswordPayload
): Promise<ChangeStudentPasswordResult> {
  const res = await authFetch(`${env.apiBaseUrl}/auth/change-student-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const json = await parseAuthResponse(res, 'Không thể cập nhật mã xác nhận');
  if (!res.ok || !json?.success) {
    const detail = Array.isArray(json?.errors) && json.errors.length > 0 ? json.errors.join('; ') : '';
    throw new Error(detail || json?.message || 'Đổi mã xác nhận thất bại.');
  }
  return json.data;
}
