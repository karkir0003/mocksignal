/// <reference types="vitest" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { handleApiRequest } from './functions/api/router';
import type { WorkerApiEnv } from './functions/api/_shared/http';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');

  return {
    plugins: [
      react(),
      {
        name: 'local-worker-api-proxy',
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost:5173'}`);
            if (!reqUrl.pathname.startsWith('/api/')) {
              next();
              return;
            }

            try {
              const method = (req.method || 'GET').toUpperCase();
              const headers = new Headers();
              for (const [key, value] of Object.entries(req.headers)) {
                if (typeof value === 'string') {
                  headers.set(key, value);
                } else if (Array.isArray(value)) {
                  headers.set(key, value.join(', '));
                }
              }

              let body: ArrayBuffer | undefined;
              if (method !== 'GET' && method !== 'HEAD') {
                const chunks: Buffer[] = [];
                for await (const chunk of req) {
                  chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
                }
                if (chunks.length > 0) {
                  const combined = Buffer.concat(chunks);
                  body = combined.buffer.slice(
                    combined.byteOffset,
                    combined.byteOffset + combined.byteLength
                  );
                }
              }

              const webRequest = new Request(reqUrl.toString(), {
                method,
                headers,
                body,
              });
              const mergedEnv: WorkerApiEnv = {
                ...env,
                ...(process.env as Partial<WorkerApiEnv>),
              };

              const apiResponse = await handleApiRequest(webRequest, mergedEnv);
              if (!apiResponse) {
                next();
                return;
              }

              res.statusCode = apiResponse.status;
              apiResponse.headers.forEach((value, key) => {
                res.setHeader(key, value);
              });
              res.end(Buffer.from(await apiResponse.arrayBuffer()));
            } catch (err: unknown) {
              const error = err as Error;
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: error.message || 'Internal server error' }));
            }
          });
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-react': ['react', 'react-dom', 'react-router-dom'],
            'vendor-markdown': ['react-markdown', 'remark-gfm'],
            'vendor-supabase': ['@supabase/supabase-js'],
            'vendor-icons': ['lucide-react'],
          },
        },
      },
    },
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: './src/test/setup.ts',
    },
  };
});
