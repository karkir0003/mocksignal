import fs from 'fs';
import path from 'path';
import { describe, it, expect, vi } from 'vitest';
import worker from '../../../server/index';
import { apiApp, createApiApp } from '../../../functions/api/app';
import { getSupabaseConfig, type WorkerApiEnv } from '../../../functions/api/_shared/env';

const testEnv: WorkerApiEnv = {
  SUPABASE_URL: 'https://example.supabase.co/',
  SUPABASE_ANON_KEY: 'test-anon-key',
};

function collectTsFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('Cloudflare Workers Hono API Boilerplate (#63)', () => {
  describe('Hono apiApp routing & error handling', () => {
    it('serves GET /api/v1/health', async () => {
      const res = await apiApp.request('/api/v1/health', {}, testEnv);
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toContain('application/json');
      expect(res.headers.get('Server-Timing')).toContain('total;dur=');
      expect(await res.json()).toEqual({
        ok: true,
        service: 'mocksignal-api',
        version: 'v1',
      });
    });

    it('returns 404 JSON for unknown /api/* paths', async () => {
      const res = await apiApp.request('/api/v1/does-not-exist', {}, testEnv);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'API endpoint not found' });
    });

    it('returns 404 JSON for unsupported methods on /api/v1/health', async () => {
      const res = await apiApp.request('/api/v1/health', { method: 'POST' }, testEnv);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'API endpoint not found' });
    });

    it('routes POST /api/v1/reports through Hono requireAuth middleware', async () => {
      const res = await apiApp.request('/api/v1/reports', { method: 'POST' }, testEnv);
      expect(res.status).toBe(401);
      expect(res.headers.get('WWW-Authenticate')).toBe('Bearer');
      expect(await res.json()).toEqual({ error: 'Missing or invalid Authorization header' });
    });

    it('returns 500 JSON via Hono onError when a route handler throws', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const app = createApiApp();
      app.get('/v1/boom', () => {
        throw new Error('Synthetic handler failure');
      });

      const res = await app.request('/api/v1/boom', {}, testEnv);
      expect(res.status).toBe(500);
      // The raw exception message must not leak to clients; it is logged instead.
      expect(await res.json()).toEqual({ error: 'Internal server error' });
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'api_error',
          scope: 'unhandled',
          method: 'GET',
          error: expect.objectContaining({
            name: 'Error',
            message: 'Synthetic handler failure',
          }),
        })
      );
      consoleErrorSpy.mockRestore();
    });
  });

  describe('server/index.ts Worker entrypoint', () => {
    it('routes /api/* requests to Hono without invoking ASSETS', async () => {
      const assetsFetch = vi.fn().mockResolvedValue(new Response('<html>SPA</html>'));
      const req = new Request('https://mocksignal.example.com/api/v1/health');
      const res = await worker.fetch(req, {
        ...testEnv,
        ASSETS: { fetch: assetsFetch },
      });

      expect(assetsFetch).not.toHaveBeenCalled();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        ok: true,
        service: 'mocksignal-api',
        version: 'v1',
      });
    });

    it('delegates non-API paths to env.ASSETS.fetch', async () => {
      const spaResponse = new Response('<html>SPA</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
      const assetsFetch = vi.fn().mockResolvedValue(spaResponse);
      const req = new Request('https://mocksignal.example.com/r/some-token');
      const res = await worker.fetch(req, {
        ...testEnv,
        ASSETS: { fetch: assetsFetch },
      });

      expect(assetsFetch).toHaveBeenCalledTimes(1);
      expect(assetsFetch).toHaveBeenCalledWith(req);
      expect(res).toBe(spaResponse);
    });
  });

  describe('API & Wrangler conventions guard', () => {
    it('configures wrangler.json with server/index.ts and run_worker_first for /api/*', () => {
      const wranglerRaw = fs.readFileSync(path.resolve('wrangler.json'), 'utf-8');
      const wrangler = JSON.parse(wranglerRaw) as {
        main?: string;
        assets?: {
          not_found_handling?: string;
          run_worker_first?: string[] | boolean;
        };
      };

      expect(wrangler.main).toBe('server/index.ts');
      expect(wrangler.assets?.not_found_handling).toBe('single-page-application');
      expect(wrangler.assets?.run_worker_first).toContain('/api/*');
    });

    it('registers all API endpoints under /api/v1/*', () => {
      expect(apiApp.routes.length).toBeGreaterThan(0);

      for (const route of apiApp.routes) {
        expect(route.path.startsWith('/api/')).toBe(true);
        // Allow top-level cross-cutting /api/* middleware (e.g., hono/timing)
        if (route.method === 'ALL' && route.path === '/api/*') {
          continue;
        }
        expect(route.path.startsWith('/api/v1/')).toBe(true);
      }
    });

    it('keeps functions/ and server/ free of Node-only built-in imports', () => {
      const serverFiles = [
        ...collectTsFiles(path.resolve('functions')),
        ...collectTsFiles(path.resolve('server')),
      ];
      const forbiddenImportPattern =
        /(?:from|import)\s+['"](?:node:[^'"]+|fs|path|http|https|net|tls|child_process)['"]/;

      expect(serverFiles.length).toBeGreaterThan(0);
      for (const file of serverFiles) {
        const content = fs.readFileSync(file, 'utf-8');
        expect(content, `${file} must not import Node-only modules`).not.toMatch(
          forbiddenImportPattern
        );
      }
    });
  });

  describe('shared env helpers', () => {
    it('normalizes Supabase URL and resolves publishable/anon keys', () => {
      expect(getSupabaseConfig(testEnv)).toEqual({
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'test-anon-key',
      });
      expect(
        getSupabaseConfig({
          VITE_SUPABASE_URL: 'https://vite.supabase.co',
          VITE_SUPABASE_PUBLISHABLE_KEY: 'pub-key',
        })
      ).toEqual({
        supabaseUrl: 'https://vite.supabase.co',
        supabaseAnonKey: 'pub-key',
      });
      expect(getSupabaseConfig({})).toBeNull();
    });
  });
});
