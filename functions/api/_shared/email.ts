import type { WorkerApiEnv } from './env';
import { truncate } from './log';

const RESEND_URL = 'https://api.resend.com/emails';
const DEFAULT_FROM = 'MockSignal <onboarding@resend.dev>';
const SEND_TIMEOUT_MS = 10_000;

export interface Email {
  to: string;
  subject: string;
  html: string;
  tags: { name: string; value: string }[];
  replyTo?: string;
}

/**
 * Sends an email through Resend. A refusal is logged and returned; a network error is thrown.
 */
export async function sendEmail(
  env: WorkerApiEnv,
  apiKey: string,
  email: Email
): Promise<{ ok: true; data: unknown } | { ok: false }> {
  const res = await fetch(RESEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.RESEND_FROM_EMAIL || DEFAULT_FROM,
      to: [email.to],
      subject: email.subject,
      tags: email.tags,
      html: email.html,
      ...(email.replyTo && { reply_to: email.replyTo }),
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (res.ok) return { ok: true, data: await res.json() };

  // Resend error bodies are `{ statusCode, name, message }`; never log the recipient or HTML.
  let error: { name?: unknown; message?: unknown } | null = null;
  try {
    error = (await res.json()) as { name?: unknown; message?: unknown };
  } catch {
    await res.body?.cancel().catch(() => undefined);
  }
  console.error({
    event: 'resend_error',
    status: res.status,
    name: typeof error?.name === 'string' ? error.name : null,
    message: typeof error?.message === 'string' ? truncate(error.message) : null,
  });
  return { ok: false };
}
