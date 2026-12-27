import { MAX_REASON_LENGTH } from '../../../src/lib/constants';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * Validates standard 8-4-4-4-12 UUID strings matching PostgreSQL `uuid` syntax.
 */
export function isValidUuid(value: string | undefined): value is string {
  return Boolean(value && UUID_REGEX.test(value));
}

/**
 * Checks the reason an admin gives for a role change or an application decision, and trims it.
 */
export function parseReason(
  value: unknown
): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (!reason) {
    return { ok: false, error: 'reason is required' };
  }
  if (reason.length > MAX_REASON_LENGTH) {
    return { ok: false, error: `reason must be at most ${MAX_REASON_LENGTH} characters` };
  }
  return { ok: true, reason };
}

/**
 * Escapes HTML special characters to prevent injection inside email templates.
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPE_MAP[char]);
}

/**
 * Strips CR/LF control characters to prevent email header/subject injection.
 */
export function sanitizeEmailHeaderText(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}
