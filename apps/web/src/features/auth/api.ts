import type {
  AuthUser,
  ChangePasswordRequest,
  DeviceListItem,
  LoginRequest,
  MeResponse,
  ProfileUser,
  RegisterRequest,
  SessionListItem,
  UpdateProfileRequest,
} from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';

// Request functions for docs/API.md §3. Bodies are validated by the forms with the shared schemas
// first; the server validates again and stays the authority.

export async function fetchMe(): Promise<AuthUser | null> {
  const { user } = await apiData<MeResponse>('/auth/me');
  return user;
}

export async function login(input: LoginRequest): Promise<AuthUser> {
  const { user } = await apiData<{ user: AuthUser }>('/auth/login', {
    method: 'POST',
    json: input,
  });
  return user;
}

export async function register(input: RegisterRequest): Promise<AuthUser> {
  const { user } = await apiData<{ user: AuthUser }>('/auth/register', {
    method: 'POST',
    json: input,
  });
  return user;
}

export function logout(): Promise<void> {
  return apiRequest('/auth/logout', { method: 'POST' });
}

export function verifyEmail(token: string): Promise<void> {
  return apiRequest('/auth/verify-email', { method: 'POST', json: { token } });
}

export function resendVerification(): Promise<void> {
  return apiRequest('/auth/resend-verification', { method: 'POST' });
}

export function forgotPassword(email: string): Promise<void> {
  return apiRequest('/auth/forgot-password', { method: 'POST', json: { email } });
}

export function resetPassword(token: string, password: string): Promise<void> {
  return apiRequest('/auth/reset-password', { method: 'POST', json: { token, password } });
}

export function requestDeviceReset(email: string): Promise<void> {
  return apiRequest('/auth/device-reset/request', { method: 'POST', json: { email } });
}

export function confirmDeviceReset(token: string): Promise<void> {
  return apiRequest('/auth/device-reset/confirm', { method: 'POST', json: { token } });
}

export async function fetchProfile(): Promise<ProfileUser> {
  const { user } = await apiData<{ user: ProfileUser }>('/me/profile');
  return user;
}

export async function updateProfile(input: UpdateProfileRequest): Promise<ProfileUser> {
  const { user } = await apiData<{ user: ProfileUser }>('/me/profile', {
    method: 'PATCH',
    json: input,
  });
  return user;
}

export function changePassword(input: ChangePasswordRequest): Promise<void> {
  return apiRequest('/me/password', { method: 'POST', json: input });
}

export function fetchSessions(): Promise<SessionListItem[]> {
  return apiData<SessionListItem[]>('/me/sessions');
}

export function revokeSession(sessionId: string): Promise<void> {
  return apiRequest(`/me/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
}

export function fetchDevices(): Promise<DeviceListItem[]> {
  return apiData<DeviceListItem[]>('/me/devices');
}

export function revokeDevice(deviceId: string): Promise<void> {
  return apiRequest(`/me/devices/${encodeURIComponent(deviceId)}`, { method: 'DELETE' });
}
