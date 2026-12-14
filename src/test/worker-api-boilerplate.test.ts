import { describe, it, expect } from 'vitest';
import { handleApiRequest } from '../../functions/api/router';
import {
  errorResponse,
  getSupabaseConfig,
  jsonResponse,
  type WorkerApiEnv,
} from '../../functions/api/_shared/http';

const testEnv: WorkerApiEnv = {
  SUPABASE_URL: 'https://example.supabase.co/',
  SUPABASE_ANON_KEY: 'test-anon-key',
};

describe('Cloudflare Workers API Boilerplate (#63)', () => {
  describe('handleApiRequest router', () => {
    it('returns null for non-API paths so SPA assets can handle them', async () => {
      const req = new Request('https://mocksignal.example.com/r/some-token');
      const res = await handleApiRequest(req, testEnv);
      expect(res).toBeNull();
    });

    it('serves GET /api/v1/health', async () => {
      const req = new Request('https://mocksignal.example.com/api/v1/health');
      const res = await handleApiRequest(req, testEnv);
      expect(res).not.toBeNull();
      expect(res!.status).toBe(200);
      expect(res!.headers.get('Content-Type')).toBe('application/json');
      expect(await res!.json()).toEqual({
        ok: true,
        service: 'mocksignal-api',
        version: 'v1',
      });
    });

    it('returns 404 JSON for unknown /api/* paths', async () => {
      const req = new Request('https://mocksignal.example.com/api/v1/does-not-exist');
      const res = await handleApiRequest(req, testEnv);
      expect(res!.status).toBe(404);
      expect(await res!.json()).toEqual({ error: 'API endpoint not found' });
    });

    it('returns 405 JSON with Allow header for unsupported methods', async () => {
      const req = new Request('https://mocksignal.example.com/api/v1/health', { method: 'POST' });
      const res = await handleApiRequest(req, testEnv);
      expect(res!.status).toBe(405);
      expect(res!.headers.get('Allow')).toBe('GET');
      expect(await res!.json()).toEqual({ error: 'Method not allowed' });
    });

    it('returns 405 for GET /api/send-report', async () => {
      const req = new Request('https://mocksignal.example.com/api/send-report', { method: 'GET' });
      const res = await handleApiRequest(req, testEnv);
      expect(res!.status).toBe(405);
      expect(res!.headers.get('Allow')).toBe('POST');
    });
  });

  describe('shared HTTP helpers', () => {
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

    it('builds JSON and error responses with expected headers and status', async () => {
      const okRes = jsonResponse({ hello: 'world' }, 201, { 'X-Custom': '1' });
      expect(okRes.status).toBe(201);
      expect(okRes.headers.get('Content-Type')).toBe('application/json');
      expect(okRes.headers.get('X-Custom')).toBe('1');
      expect(await okRes.json()).toEqual({ hello: 'world' });

      const errRes = errorResponse('Bad request', 400);
      expect(errRes.status).toBe(400);
      expect(await errRes.json()).toEqual({ error: 'Bad request' });
    });
  });
});
