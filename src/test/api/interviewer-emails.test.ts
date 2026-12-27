import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import {
  createSyntheticJwksFixture,
  jwksJsonResponse,
  type SyntheticJwksFixture,
} from './_shared/jwks-test-helper';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const REVIEW = `/api/v1/interviewers/${USER_ID}`;
const ROLE = `/api/v1/users/${USER_ID}/role`;
const RESEND = `${REVIEW}/notification`;
const SUPPORT = 'support@mocksignal.dev';
const REASON = 'Internal <b>note</b>';

const contact = (status: string, extra = {}) => ({
  email: 'person@mocksignal.dev',
  name: 'Alex <i>R</i>',
  status,
  review_reason: REASON,
  notification_status: 'failed',
  ...extra,
});

describe('Interviewer emails', () => {
  let jwks: SyntheticJwksFixture;

  beforeAll(async () => {
    jwks = await createSyntheticJwksFixture('interviewer-emails-kid');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  interface StubOptions {
    role?: string;
    changed?: boolean;
    contact?: Response;
    /** What Resend answers. An Error is a network failure. */
    resend?: Response | Error;
    record?: Response;
  }

  /** Answers every outside call, and returns the emails sent and the results recorded. */
  function stubServices(options: StubOptions = {}) {
    const role = options.role ?? 'admin';
    const emails: Record<string, any>[] = [];
    const recorded: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === jwks.jwksUrl) return jwksJsonResponse(jwks);
        if (url.includes('/rest/v1/profiles')) {
          const now = '2026-01-01T00:00:00Z';
          return Response.json([
            { id: 'caller-1', email: 'caller@mocksignal.dev', role, created_at: now, email_confirmed_at: now },
          ]);
        }
        if (/\/rpc\/(approve_interviewer|set_user_role)$/.test(url)) {
          return Response.json({ user_id: USER_ID, changed: options.changed ?? true });
        }
        if (url.endsWith('/rpc/get_interviewer_contact')) {
          return options.contact ?? Response.json(contact('approved'));
        }
        if (url.endsWith('/rpc/record_interviewer_notification')) {
          recorded.push(JSON.parse(String(init?.body)).p_status);
          return options.record ?? Response.json({});
        }
        if (url === 'https://api.resend.com/emails') {
          emails.push(JSON.parse(String(init?.body)));
          if (options.resend instanceof Error) throw options.resend;
          return options.resend ?? Response.json({ id: 'email-1' });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      })
    );
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    return { emails, recorded };
  }

  async function call(method: string, path: string, body?: unknown, env = {}) {
    return apiApp.request(
      path,
      {
        method,
        headers: { Authorization: await jwks.signBearerToken({ email: 'caller@mocksignal.dev' }) },
        body: body ? JSON.stringify(body) : undefined,
      },
      {
        SUPABASE_URL: jwks.supabaseUrl,
        SUPABASE_ANON_KEY: 'test-anon-key',
        VITE_APP_URL: 'https://mocksignal.dev',
        RESEND_API_KEY: 'test-key',
        VITE_SUPPORT_EMAIL: SUPPORT,
        ...env,
      }
    );
  }
  const approve = (env = {}) => call('PATCH', REVIEW, { decision: 'approved', reason: 'x' }, env);

  it.each([
    ['approved', "You're now a MockSignal interviewer", 'utm_campaign=interviewer_onboarding'],
    ['denied', 'Update on your MockSignal interviewer application', 'Internal &lt;b&gt;note&lt;/b&gt;'],
    ['revoked', 'Your MockSignal interviewer access has ended', 'Candidates can still open the scorecards'],
  ])('sends the %s email', async (status, subject, text) => {
    const { emails, recorded } = stubServices({ contact: Response.json(contact(status)) });
    const res = await approve();

    expect(await res.json()).toMatchObject({ changed: true, notification: 'sent' });
    expect(recorded).toEqual(['sent']);
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({
      to: ['person@mocksignal.dev'],
      subject,
      reply_to: SUPPORT,
      tags: [
        { name: 'category', value: 'interviewer_status' },
        { name: 'decision', value: status },
      ],
    });
    expect(emails[0].html).toContain(text);
    expect(emails[0].html).toContain('Hi Alex &lt;i&gt;R&lt;/i&gt;,');
    // Only a denied applicant sees the reason
    expect(emails[0].html.includes('Internal')).toBe(status === 'denied');
  });

  it.each(['approved', 'denied', 'revoked'])(
    'does not invite replies to the %s email without a support address',
    async (status) => {
      const { emails } = stubServices({ contact: Response.json(contact(status, { name: null })) });
      await approve({ VITE_SUPPORT_EMAIL: undefined });
      expect(emails[0]).not.toHaveProperty('reply_to');
      expect(emails[0].html).not.toMatch(/reply/i);
      expect(emails[0].html).toContain('Hi,');
    }
  );

  it('sends an email after a role change', async () => {
    const { emails } = stubServices({ contact: Response.json(contact('revoked')) });
    const res = await call('PATCH', ROLE, { role: 'candidate', reason: 'x' });
    expect(await res.json()).toMatchObject({ notification: 'sent' });
    expect(emails).toHaveLength(1);
  });

  it.each([
    ['a repeated review', REVIEW, { decision: 'approved', reason: 'x' }],
    ['a repeated role change', ROLE, { role: 'interviewer', reason: 'x' }],
  ])('sends nothing for %s', async (_name, path, body) => {
    const { emails, recorded } = stubServices({ changed: false });
    const res = await call('PATCH', path, body);
    expect(await res.json()).toEqual({ user_id: USER_ID, changed: false });
    expect([emails, recorded]).toEqual([[], []]);
  });

  it.each<[string, StubOptions]>([
    ['Resend refuses', { resend: new Response('no', { status: 500 }) }],
    ['Resend cannot be reached', { resend: new Error('socket hang up') }],
    ['the contact cannot be loaded', { contact: new Response('{}', { status: 500 }) }],
  ])('keeps the decision and records a failure when %s', async (_name, options) => {
    const { recorded } = stubServices(options);
    const res = await approve();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ changed: true, notification: 'failed' });
    expect(recorded).toEqual(['failed']);
  });

  it('still reports the email as sent when the result cannot be recorded', async () => {
    stubServices({ record: new Response('{}', { status: 500 }) });
    expect(await (await approve()).json()).toMatchObject({ notification: 'sent' });
  });

  it('sends and records nothing without a Resend key', async () => {
    const { emails, recorded } = stubServices();
    const res = await approve({ RESEND_API_KEY: '' });
    expect(await res.json()).toMatchObject({ notification: 'simulated' });
    expect([emails, recorded]).toEqual([[], []]);
  });

  describe('POST /interviewers/:userId/notification', () => {
    it('resends a failed email', async () => {
      const { emails, recorded } = stubServices();
      const res = await call('POST', RESEND);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ user_id: USER_ID, notification: 'sent' });
      expect(emails).toHaveLength(1);
      expect(recorded).toEqual(['sent']);
    });

    it.each<[string, number, StubOptions, string?]>([
      ['the user id is invalid', 400, {}, '/api/v1/interviewers/nope/notification'],
      ['the caller is an interviewer', 403, { role: 'interviewer' }],
      ['the caller is a candidate', 403, { role: 'candidate' }],
      ['there is no record', 404, { contact: Response.json({ code: 'PT404' }, { status: 404 }) }],
      ['the function is missing', 502, { contact: Response.json({ code: 'PGRST202' }, { status: 404 }) }],
      ['the email was already sent', 409, { contact: Response.json(contact('denied', { notification_status: 'sent' })) }],
      ['no email was attempted', 409, { contact: Response.json(contact('approved', { notification_status: 'none' })) }],
    ])('sends nothing when %s (%i)', async (_name, status, options, path = RESEND) => {
      const { emails } = stubServices(options);
      expect((await call('POST', path)).status).toBe(status);
      expect(emails).toEqual([]);
    });

    it('returns 502 when it fails again', async () => {
      const { recorded } = stubServices({ resend: new Response('no', { status: 500 }) });
      expect((await call('POST', RESEND)).status).toBe(502);
      expect(recorded).toEqual(['failed']);
    });
  });
});
