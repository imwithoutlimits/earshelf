import { getAuthBearerToken, resolveAuthBaseUrl } from '../../../packages/shared/src/authClient';
import { getGeminiConsentHeader } from '@wells/auth';
import { ApiError, authClient } from './api';

const DEFAULT_DATA_API_URL = 'https://earshelf-api.buildingsaasapps.workers.dev';
export const DATA_API_BASE_URL = resolveAuthBaseUrl(
  (import.meta as any).env?.VITE_DATA_API_URL || (import.meta as any).env?.VITE_AUTH_URL,
  DEFAULT_DATA_API_URL,
);

export function dataApiUrl(path: string): string {
  return `${DATA_API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

async function dataFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {});
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
  if (init.body && !isFormData && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!headers.has('X-App-Source')) headers.set('X-App-Source', 'earshelf');
  if (!headers.has('X-AI-Gemini-Consent')) headers.set('X-AI-Gemini-Consent', await getGeminiConsentHeader(authClient, 'earshelf'));
  if (!headers.has('Authorization')) {
    const token = await getAuthBearerToken(authClient);
    if (token) headers.set('Authorization', `Bearer ${token}`);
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
export const dataApiUpload = (path: string, file: Blob | File, contentEncoding?: 'gzip') => {
  // R2 upload streams the raw body; do not wrap it in multipart FormData.
  const headers: Record<string, string> = { 'Content-Type': file.type || 'application/octet-stream' };
  if (contentEncoding) headers['Content-Encoding'] = contentEncoding;
  return dataFetch<unknown>(path, { method: 'POST', headers, body: file });
};
export async function dataApiDownload(path: string): Promise<Blob> {
  const headers = new Headers({ 'X-App-Source': 'earshelf' });
  headers.set('X-AI-Gemini-Consent', await getGeminiConsentHeader(authClient, 'earshelf'));
  const token = await getAuthBearerToken(authClient);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(dataApiUrl(path), { headers, credentials: 'include' });
  if (!response.ok) throw new ApiError(await response.text().catch(() => `Download failed (${response.status})`), response.status);
  return response.blob();
}
