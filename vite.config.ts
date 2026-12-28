import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    const backendTarget = env.VITE_BACKEND_ORIGIN || 'http://127.0.0.1:8000';
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
        allowedHosts: true,
        proxy: {
          '/api': {
            target: backendTarget,
            changeOrigin: true,
          },
          '/media': {
            target: backendTarget,
            changeOrigin: true,
          },
        },
        watch: {
          ignored: [
            '**/Exam Proactor/**',
            '**/.venv/**',
            '**/node_modules/**',
            '**/__pycache__/**',
            '**/dist/**',
            '**/*.sqlite3',
            '**/*.log',
          ],
        },
      },
      plugins: [react()],
      define: {
        'process.env.API_KEY': JSON.stringify(env.GEMINI_API_KEY),
        'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
        'process.env.REACT_APP_PROCTORING_API_URL': JSON.stringify(env.REACT_APP_PROCTORING_API_URL),
        'process.env.VITE_TURN_URL': JSON.stringify(env.VITE_TURN_URL),
        'process.env.VITE_TURN_USERNAME': JSON.stringify(env.VITE_TURN_USERNAME),
        'process.env.VITE_TURN_CREDENTIAL': JSON.stringify(env.VITE_TURN_CREDENTIAL),
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      },
      build: {
        target: 'es2020',
        sourcemap: false,
        chunkSizeWarningLimit: 1200,
        rollupOptions: {
          output: {
            manualChunks: {
              'vendor-react': ['react', 'react-dom'],
              'vendor-icons': ['lucide-react'],
              'vendor-tfjs': ['@tensorflow/tfjs', '@tensorflow-models/coco-ssd', '@tensorflow-models/face-landmarks-detection'],
              'vendor-qr': ['qrcode'],
            },
          },
        },
      },
    };
});
