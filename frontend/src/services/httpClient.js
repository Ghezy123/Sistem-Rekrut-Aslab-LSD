/**
 * Production HTTP Client for RekrutAslab Backend Integration.
 * Reads VITE_API_BASE_URL from environment variables.
 * - Validates API_BASE_URL scheme (http/https only) & relative path safety (prevents token leakage/SSRF)
 * - Handles JSON & multipart/form-data (PDF file uploads), Bearer tokens, timeouts, and 401 expiry
 * - Supports skipAuthHandler for login/session probe so wrong passwords don't trigger session-expired toast
 */

import { isSafeApiPath } from '../utils/security';

const TOKEN_KEY = 'rekrutaslab_auth_token';
const DEFAULT_TIMEOUT = Math.max(
  3000,
  Math.min(60000, Number(import.meta.env.VITE_REQUEST_TIMEOUT_MS) || 15000)
);

function normalizeBaseUrl(raw) {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed || trimmed.includes('\\')) return '';
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? '' : trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.search || parsed.hash || parsed.username || parsed.password) return '';
    if (parsed.protocol === 'https:') return trimmed;
    if (parsed.protocol === 'http:') {
      const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
      if (import.meta.env.PROD && !isLocal) return '';
      return trimmed;
    }
  } catch {
    return '';
  }
  return '';
}

export const API_BASE_URL = normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL);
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
    if (token && typeof token === 'string') window.sessionStorage.setItem(TOKEN_KEY, token);
    else window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Ignore storage restriction in private windows
  }
}

export class ApiError extends Error {
  constructor(message, status = 0, details = null, code = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
    this.code = code;
  }
}

async function parseErrorMessage(res) {
  try {
    const text = await res.text();
    if (!text) {
      return { message: `Permintaan gagal (${res.status}).`, details: null, code: null };
    }
    const data = JSON.parse(text);
    const msg =
      typeof data?.message === 'string' && data.message.trim()
        ? data.message
        : typeof data?.error === 'string' && data.error.trim()
        ? data.error
        : `Terjadi kesalahan (${res.status}).`;
    return {
      message: msg,
      details: data?.errors || data?.details || null,
      code: typeof data?.code === 'string' ? data.code : null,
    };
  } catch {
    return {
      message: `Permintaan gagal (${res.status} ${res.statusText || ''}).`.trim(),
      details: null,
      code: null,
    };
  }
}

export async function request(path, options = {}) {
  if (!isSafeApiPath(path)) {
    throw new ApiError('Path endpoint tidak valid.', 400);
  }

  const {
    method = 'GET',
    body,
    headers = {},
    responseType = 'json', // 'json' | 'blob'
    timeout = DEFAULT_TIMEOUT,
    credentials = 'include',
    skipAuthHandler = false,
    omitAuth = false,
  } = options;

  const token = omitAuth ? '' : getAuthToken();
  const finalHeaders = {
    Accept: responseType === 'blob' ? 'application/pdf,application/octet-stream' : 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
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

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeout);

  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: finalHeaders,
      body: payload,
      signal: controller.signal,
      credentials,
    });

    if (res.status === 401) {
      const err = await parseErrorMessage(res);
      const matchesActiveToken = token ? getAuthToken() === token : true;
      if (!skipAuthHandler && matchesActiveToken) {
        setAuthToken('');
        if (onUnauthorizedCallback) onUnauthorizedCallback();
      }
      throw new ApiError(err.message || 'Sesi berakhir. Silakan login kembali.', 401, err.details);
    }

    if (!res.ok) {
      const err = await parseErrorMessage(res);
      throw new ApiError(err.message, res.status, err.details, err.code);
    }

    if (res.status === 204) return null;
    if (responseType === 'blob') return res.blob();

    const rawText = await res.text();
    if (!rawText) return null;
    try {
      return JSON.parse(rawText);
    } catch {
      throw new ApiError('Format respons server tidak valid (bukan JSON).', 502);
    }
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
