import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const baseSecurityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'X-Permitted-Cross-Domain-Policies': 'none',
};

// PDF files are fetched via httpClient as Blobs and rendered via blob: URLs inside iframe
const devCsp =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https://injyvbdekhprgfrtovan.supabase.co http://localhost:* http://127.0.0.1:*; frame-src 'self' blob:; object-src blob:; connect-src 'self' http: https: ws: wss:; base-uri 'self'; form-action 'self'; frame-ancestors 'self';";

const prodCsp =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https://injyvbdekhprgfrtovan.supabase.co; frame-src 'self' blob:; object-src blob:; connect-src 'self' https:; base-uri 'self'; form-action 'self'; frame-ancestors 'self';";

export default defineConfig({
  plugins: [react()],
  server: {
    headers: {
      ...baseSecurityHeaders,
      'Content-Security-Policy': devCsp,
    },
  },
  preview: {
    headers: {
      ...baseSecurityHeaders,
      'Content-Security-Policy': prodCsp,
    },
  },
});
