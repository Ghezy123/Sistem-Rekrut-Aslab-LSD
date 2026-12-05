import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const baseSecurityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

// frame-src & object-src allow blob: so authentic uploaded PDF files render in inline preview iframe
const devCsp =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; frame-src 'self' blob: http: https:; object-src 'self' blob:; connect-src 'self' http: https: ws: wss:; base-uri 'self'; form-action 'self'; frame-ancestors 'self';";

const prodCsp =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; frame-src 'self' blob: https:; object-src 'self' blob:; connect-src 'self' https:; base-uri 'self'; form-action 'self'; frame-ancestors 'self';";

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
