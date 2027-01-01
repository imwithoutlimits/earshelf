import { getAuthBearerToken, resolveAuthBaseUrl } from '../../../packages/shared/src/authClient';
import { ApiError, API_BASE_URL, authClient } from './api';
import { mirrorBearerToken, nativeBearerToken } from './native/nativeAuth';
import { isNativeShell } from './native/capacitor';

const DEFAULT_DATA_API_URL = 'https://tapestry-api.buildingsaasapps.workers.dev';
export const DATA_API_BASE_URL = resolveAuthBaseUrl(
  (import.meta as any).env?.VITE_DATA_API_URL || (import.meta as any).env?.VITE_AUTH_URL
    // Android spike: inside the shell the data API is the same (preview) Worker api.ts resolved.
    || (isNativeShell() ? API_BASE_URL : undefined),
  DEFAULT_DATA_API_URL,
);

export function dataApiUrl(path: string): string {
  return `${DATA_API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

async function dataFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {});
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
  if (init.body && !isFormData && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!headers.has('X-App-Source')) headers.set('X-App-Source', 'tapestry');
  if (!headers.has('Authorization')) {
    const token = nativeBearerToken() ?? await getAuthBearerToken(authClient);
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
      // Bearer mirror (Android spike), data API path; no-op on the plain web build.
      void mirrorBearerToken(token);
    }
  }
  const response = await fetch(dataApiUrl(path), { ...init, headers, credentials: 'include' });
  const type = response.headers.get('content-type') || '';
  const payload = type.includes('application/json')
    ? await response.json().catch(() => null)
    : await response.text().catch(() => null);
  if (!response.ok) {
    const message = payload && typeof payload === 'object'
      ? (payload.error || payload.message || `Request failed (${response.status})`)
      : (typeof payload === 'string' && payload) || `Request failed (${response.status})`;
    throw new ApiError(String(message), response.status, payload);
  }
  return payload as T;
}

export const dataApiGet = <T = any>(path: string, init: RequestInit = {}) => dataFetch<T>(path, { ...init, method: 'GET' });
export const dataApiPost = <T = any>(path: string, body?: unknown, init: RequestInit = {}) => dataFetch<T>(path, {
  ...init, method: 'POST', body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
});
export const dataApiPut = <T = any>(path: string, body?: unknown, init: RequestInit = {}) => dataFetch<T>(path, {
  ...init, method: 'PUT', body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
});
export const dataApiUpload = (path: string, file: Blob | File | FormData, fieldName = 'file') => {
  const form = file instanceof FormData ? file : new FormData();
  if (!(file instanceof FormData)) form.append(fieldName, file, (file as File).name || 'upload.bin');
  return dataFetch<unknown>(path, { method: 'POST', body: form });
};
export async function dataApiDownload(path: string): Promise<Blob> {
  const headers = new Headers({ 'X-App-Source': 'tapestry' });
  const token = nativeBearerToken() ?? await getAuthBearerToken(authClient);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
    // Bearer mirror (Android spike), download path; no-op on the plain web build.
    void mirrorBearerToken(token);
  }
  const response = await fetch(dataApiUrl(path), { headers, credentials: 'include' });
  if (!response.ok) throw new ApiError(await response.text().catch(() => `Download failed (${response.status})`), response.status);
  return response.blob();
}
