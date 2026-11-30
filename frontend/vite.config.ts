import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const isProd = mode === 'production';

  return {
    plugins: [react()],
    server: {
      host: true, // Listen on all network addresses (0.0.0.0) for mobile access
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:8000',
          changeOrigin: true,
          ws: true,
        },
      },
    },
    esbuild: isProd ? { drop: ['debugger'] } : undefined,
    build: {
      target: ['es2022', 'chrome100', 'safari15'],
      cssCodeSplit: true,
      chunkSizeWarningLimit: 800,
      sourcemap: false,
      minify: 'esbuild',
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-react': ['react', 'react-dom', 'react-router-dom'],
            'vendor-icons': ['lucide-react'],
            'vendor-supabase': ['@supabase/supabase-js'],
            'vendor-capacitor': [
              '@capacitor/core',
              '@capacitor/app',
              '@capacitor/browser',
              '@capacitor/screen-orientation',
              '@capacitor/status-bar',
            ],
          },
        },
      },
    },
  };
});
