import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { apiApp } from '../../functions/api/app';
import { getSupabaseConfig, type WorkerApiEnv } from '../../functions/api/_shared/env';

const testEnv: WorkerApiEnv = {
  SUPABASE_URL: 'https://example.supabase.co/',
  SUPABASE_ANON_KEY: 'test-anon-key',
};

describe('Cloudflare Workers Hono API Boilerplate (#63)', () => {
  describe('Hono apiApp routing', () => {
    it('serves GET /api/v1/health', async () => {
      const res = await apiApp.request('/api/v1/health', {}, testEnv);
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toContain('application/json');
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

    it('registers all API routes under /api/v1/* (except allowlisted legacy /api/send-report)', () => {
      const legacyAllowlist = new Set(['/api/send-report']);
      expect(apiApp.routes.length).toBeGreaterThan(0);

      for (const route of apiApp.routes) {
        expect(route.path.startsWith('/api/')).toBe(true);
        if (!legacyAllowlist.has(route.path)) {
          expect(route.path.startsWith('/api/v1/')).toBe(true);
        }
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
