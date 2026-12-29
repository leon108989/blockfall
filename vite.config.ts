import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    // Bind to IPv4 explicitly: by default Vite may listen only on ::1,
    // which browsers resolving localhost to 127.0.0.1 cannot reach.
    host: '127.0.0.1',
    port: 5173,
  },
});
