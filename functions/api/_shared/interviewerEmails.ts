import type { Context } from 'hono';
import { wrapTime } from 'hono/timing';
import { buildInterviewerGradeUrl } from '../../../src/lib/constants';
import type { WorkerHonoEnv } from './auth';
import { sendEmail, type Email } from './email';
import { getAppOrigin, type SupabaseEnvConfig } from './env';
import { logError } from './log';
import {
  getInterviewerContact,
  recordInterviewerNotification,
  type InterviewerContact,
} from './queries';
import { escapeHtml } from './validation';

/** `simulated` means no email was sent because RESEND_API_KEY is not set. */
export type NotificationResult = 'sent' | 'failed' | 'simulated';

interface EmailOptions {
  gradeUrl: string;
  /** Without an address, the emails do not invite a reply. */
  supportEmail?: string;
}

const paragraph = (html: string) =>
  `<p style="font-size: 15px; line-height: 1.6; color: #334155; margin: 0 0 20px;">${html}</p>`;

/** Builds the email for the latest decision, or null while an application is pending. */
export function buildInterviewerEmail(
  contact: InterviewerContact,
  { gradeUrl, supportEmail }: EmailOptions
): Email | null {
  const ifReply = (text: string) => (supportEmail ? text : '');
  let subject: string;
  let paragraphs: string[];

  switch (contact.status) {
    case 'approved':
      subject = "You're now a MockSignal interviewer";
      paragraphs = [
        "You're all set to run mock interviews and share feedback on MockSignal.",
        `<a href="${escapeHtml(gradeUrl)}" style="background-color: #0284c7; color: #ffffff; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">Start grading →</a>`,
        `If MockSignal is already open, refresh the page to see your new tools.${ifReply(' Questions? Just reply to this email.')}`,
      ];
      break;
    case 'denied':
      subject = 'Update on your MockSignal interviewer application';
      paragraphs = [
        "Thank you for applying to be an interviewer. We're not able to approve your application at this time.",
        `<strong>Here's why:</strong> <span style="white-space: pre-line;">${escapeHtml(contact.review_reason ?? '')}</span>`,
        ifReply(
          "If you'd like us to take another look, reply to this email and tell us more about your interviewing experience."
        ),
      ];
      break;
    case 'revoked':
      // The admin's reason is internal, so it is left out
      subject = 'Your MockSignal interviewer access has ended';
      paragraphs = [
        "You no longer have interviewer access on MockSignal. Candidates can still open the scorecards you've written, and you can still sign in to see feedback you've received.",
        ifReply('If you have questions or think this is a mistake, just reply to this email.'),
      ];
      break;
    default:
      return null;
  }

  const greeting = contact.name ? `Hi ${escapeHtml(contact.name)},` : 'Hi,';
  return {
    to: contact.email,
    subject,
    html: `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; background-color: #ffffff;">
${[greeting, ...paragraphs, '— MockSignal'].filter(Boolean).map(paragraph).join('\n')}
</div>`,
    tags: [
      { name: 'category', value: 'interviewer_status' },
      { name: 'decision', value: contact.status },
    ],
    replyTo: supportEmail,
  };
}

/**
 * Emails someone about the latest decision and records the result.
 * It never throws, so a failed email cannot undo the decision.
 */
export async function sendInterviewerEmail(
  c: Context<WorkerHonoEnv>,
  config: SupabaseEnvConfig,
  params: { token: string; userId: string; contact?: InterviewerContact }
): Promise<NotificationResult> {
  const { token, userId } = params;
  const apiKey = c.env.RESEND_API_KEY;
  if (!apiKey) return 'simulated';

  let result: 'sent' | 'failed' = 'failed';
  try {
    const contact =
      params.contact ?? (await getInterviewerContact(config, { token, userId })).data;
    const email =
      contact &&
      buildInterviewerEmail(contact, {
        gradeUrl: buildInterviewerGradeUrl(getAppOrigin(c.env, c.req.url)),
        supportEmail: c.env.VITE_SUPPORT_EMAIL?.trim() || undefined,
      });
    if (email) {
      const res = await wrapTime(c, 'resend_send', sendEmail(c.env, apiKey, email), 'Resend email API');
      if (res.ok) result = 'sent';
    }
  } catch (err) {
    logError('interviewers.email', err, c);
  }

  try {
    await recordInterviewerNotification(config, { token, userId, status: result });
  } catch (err) {
    logError('interviewers.record_email', err, c);
  }
  return result;
}
