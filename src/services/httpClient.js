/**
 * Production HTTP Client for RekrutAslab Backend Integration.
 * Reads VITE_API_BASE_URL from environment variables.
 * Handles JSON & multipart/form-data (PDF file uploads), Bearer tokens, timeouts, and 401 expiry.
 */

const TOKEN_KEY = 'rekrutaslab_auth_token';
const DEFAULT_TIMEOUT = Number(import.meta.env.VITE_REQUEST_TIMEOUT_MS) || 15000;

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
export const IS_REMOTE_API = Boolean(API_BASE_URL);

let onUnauthorizedCallback = null;

export function setUnauthorizedHandler(fn) {
  onUnauthorizedCallback = fn;
}

export function getAuthToken() {
  try {
    return window.sessionStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setAuthToken(token) {
  try {
    if (token) window.sessionStorage.setItem(TOKEN_KEY, token);
    else window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Ignore storage restriction in private windows
  }
}

export class ApiError extends Error {
  constructor(message, status = 0, details = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

async function parseErrorMessage(res) {
  try {
    const data = await res.json();
    return {
      message: data?.message || data?.error || `Terjadi kesalahan (${res.status}).`,
      details: data?.errors || data?.details || null,
    };
  } catch {
    return { message: `Permintaan gagal (${res.status} ${res.statusText}).`, details: null };
  }
}

export async function request(path, options = {}) {
  const {
    method = 'GET',
    body,
    headers = {},
    responseType = 'json', // 'json' | 'blob'
    timeout = DEFAULT_TIMEOUT,
    credentials = 'include',
  } = options;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeout);

  const token = getAuthToken();
  const finalHeaders = {
    Accept: responseType === 'blob' ? 'application/pdf,application/octet-stream,*/*' : 'application/json',
    ...headers,
  };

  if (token) {
    finalHeaders.Authorization = `Bearer ${token}`;
  }

  let payload;
  if (body instanceof FormData) {
    // Let browser set multipart boundary automatically
    payload = body;
  } else if (body !== undefined && body !== null) {
    finalHeaders['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: finalHeaders,
      body: payload,
      signal: controller.signal,
      credentials,
    });

    if (res.status === 401) {
      setAuthToken('');
      if (onUnauthorizedCallback) onUnauthorizedCallback();
      const err = await parseErrorMessage(res);
      throw new ApiError(err.message || 'Sesi berakhir. Silakan login kembali.', 401, err.details);
    }

    if (!res.ok) {
      const err = await parseErrorMessage(res);
      throw new ApiError(err.message, res.status, err.details);
    }

    if (res.status === 204) return null;
    if (responseType === 'blob') return res.blob();
    return res.json();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err?.name === 'AbortError') {
      throw new ApiError('Koneksi timeout. Periksa server backend.', 408);
    }
    throw new ApiError('Tidak dapat terhubung ke server backend.', 0);
  } finally {
    window.clearTimeout(timer);
  }
}

export const http = {
  get: (path, opts) => request(path, { ...opts, method: 'GET' }),
  post: (path, body, opts) => request(path, { ...opts, method: 'POST', body }),
  put: (path, body, opts) => request(path, { ...opts, method: 'PUT', body }),
  patch: (path, body, opts) => request(path, { ...opts, method: 'PATCH', body }),
  delete: (path, opts) => request(path, { ...opts, method: 'DELETE' }),
  blob: (path, opts) => request(path, { ...opts, method: 'GET', responseType: 'blob' }),
};
