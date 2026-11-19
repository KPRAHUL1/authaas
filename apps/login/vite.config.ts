import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The hosted login UI shares one origin (the auth domain) with the OIDC issuer.
// In development Vite plays the role the load balancer plays in AWS: it routes protocol
// and API paths to the API and serves the UI for everything else.
const api = { target: process.env.API_INTERNAL_URL ?? 'http://localhost:4000', xfwd: true };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 3001,
    strictPort: true,
    proxy: {
      '/oidc': api,
      '^/interaction/[^/]+/api': api,
    },
  },
  build: { sourcemap: true },
});
