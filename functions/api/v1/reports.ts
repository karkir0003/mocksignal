import { Hono } from 'hono';
import { wrapTime } from 'hono/timing';
import {
  buildCandidateHistoryLoginUrl,
  buildScorecardReportUrl,
  buildStripeTipUrl,
} from '../../../src/lib/constants';
import { requireAuth, type WorkerHonoEnv } from '../_shared/auth';
import { getSupabaseConfig, type WorkerApiEnv } from '../_shared/env';
import { fetchSupabaseJson } from '../_shared/supabase';
import { escapeHtml, isValidUuid, sanitizeEmailHeaderText } from '../_shared/validation';
import { logError, truncate } from '../_shared/log';

interface ReportsEnv extends WorkerApiEnv {
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
  APP_URL?: string;
  VITE_APP_URL?: string;
  STRIPE_TIP_URL?: string;
  VITE_STRIPE_TIP_URL?: string;
}

interface ReportsHonoEnv {
  Bindings: ReportsEnv;
  Variables: WorkerHonoEnv['Variables'];
}

interface EvaluationCandidateRecord {
  email?: string | null;
  full_name?: string | null;
}

interface EvaluationLookupRow {
  id: string;
  public_token: string;
  interview_type_name: string;
  question_title: string;
  candidates?: EvaluationCandidateRecord | EvaluationCandidateRecord[] | null;
}

export const reportsRoutes = new Hono<ReportsHonoEnv>();

reportsRoutes.use('*', requireAuth);

/**
 * POST /api/v1/reports
 * Verifies evaluation ownership/existence in Postgres, renders HTML-escaped email content,
 * and dispatches the candidate feedback report via Resend (or simulates when RESEND_API_KEY is unset).
 */
reportsRoutes.post('/', async (c) => {
  const { token, profile, capabilities } = c.get('auth');
  if (!capabilities.canGrade) {
    return c.json({ error: 'Forbidden: caller is not authorized' }, 403);
  }

  let body: { evaluationId?: unknown };
  try {
    body = (await c.req.json()) as { evaluationId?: unknown };
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  const evaluationId =
    typeof body?.evaluationId === 'string' ? body.evaluationId.trim() : undefined;
  if (!isValidUuid(evaluationId)) {
    return c.json({ error: 'Invalid or missing evaluationId' }, 400);
  }

  const config = getSupabaseConfig(c.env);
  if (!config) {
    return c.json({ error: 'Internal server error' }, 500);
  }

  // RLS also lets interviewers read feedback they received, so limit reports to sessions they graded.
  const ownerFilter =
    profile.role === 'admin' ? '' : `&interviewer_id=eq.${encodeURIComponent(profile.id)}`;

  try {
    const evalRes = await wrapTime(
      c,
      'db_evaluation',
      fetchSupabaseJson<EvaluationLookupRow[]>(
        config,
        `/rest/v1/evaluations?id=eq.${encodeURIComponent(evaluationId)}${ownerFilter}&select=id,public_token,interview_type_name,question_title,candidates(email,full_name)`,
        { token }
      ),
      'Evaluation lookup'
    );

    if (!evalRes.ok) {
      return c.json({ error: 'Failed to load evaluation record' }, 502);
    }

    const evaluation = Array.isArray(evalRes.data) ? evalRes.data[0] : undefined;
    if (!evaluation) {
      return c.json({ error: 'Evaluation not found' }, 404);
    }

    const candidate = Array.isArray(evaluation.candidates)
      ? evaluation.candidates[0]
      : evaluation.candidates;
    const candidateEmail = candidate?.email?.trim();
    const candidateName = candidate?.full_name?.trim() || 'Candidate';
    const publicToken = evaluation.public_token?.trim();

    if (!candidateEmail) {
      return c.json({ error: 'Candidate email is missing for this evaluation' }, 422);
    }
    if (!isValidUuid(publicToken)) {
      return c.json({ error: 'Evaluation record has an invalid public token' }, 500);
    }

    const interviewTypeName = evaluation.interview_type_name?.trim() || 'Mock Interview';
    const questionTitle = evaluation.question_title?.trim() || 'Interview Session';

    const origin = c.env.VITE_APP_URL || c.env.APP_URL || new URL(c.req.url).origin;
    const cleanUrl = `${origin}/r/${publicToken}`;
    const reportUrl = buildScorecardReportUrl(origin, publicToken, 'view_scorecard_cta');
    const directUrl = buildScorecardReportUrl(origin, publicToken, 'direct_url_link');
    const stripeTipUrl = buildStripeTipUrl(
      'email',
      'stripe_tip_email',
      c.env.STRIPE_TIP_URL || c.env.VITE_STRIPE_TIP_URL
    );
    const historyLoginUrl = buildCandidateHistoryLoginUrl(origin, 'candidate_history_cta');
    const resendApiKey = c.env.RESEND_API_KEY;

    if (!resendApiKey) {
      return c.json({
        success: true,
        simulated: true,
        message: 'RESEND_API_KEY not configured; email simulation logged',
        reportUrl,
      });
    }

    const safeType = escapeHtml(interviewTypeName);
    const safeName = escapeHtml(candidateName);
    const safeQuestion = escapeHtml(questionTitle);
    const safeEmail = escapeHtml(candidateEmail);
    const safeCleanUrl = escapeHtml(cleanUrl);
    const safeReportUrl = escapeHtml(reportUrl);
    const safeDirectUrl = escapeHtml(directUrl);
    const safeStripeUrl = escapeHtml(stripeTipUrl);
    const safeHistoryUrl = escapeHtml(historyLoginUrl);

    const subject = sanitizeEmailHeaderText(
      `Your Mock Interview Feedback: ${interviewTypeName} — ${questionTitle}`
    );
    const fromAddress = c.env.RESEND_FROM_EMAIL || 'MockSignal <onboarding@resend.dev>';

    const emailRes = await wrapTime(
      c,
      'resend_send',
      fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromAddress,
          to: [candidateEmail],
          subject,
          tags: [
            { name: 'category', value: 'feedback_report' },
            {
              name: 'track',
              value: interviewTypeName.toLowerCase().replace(/[^a-z0-9_-]/g, '_'),
            },
          ],
          html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #1e293b; background-color: #ffffff;">
            <div style="margin-bottom: 24px;">
              <span style="display: inline-block; background-color: #e0f2fe; color: #0369a1; font-weight: 600; font-size: 12px; padding: 4px 10px; border-radius: 9999px; text-transform: uppercase; letter-spacing: 0.05em;">
                ${safeType}
              </span>
            </div>
            <h1 style="color: #0f172a; font-size: 22px; margin-top: 0; margin-bottom: 12px; font-weight: 700;">
              Hi ${safeName},
            </h1>
            <p style="font-size: 15px; line-height: 1.6; color: #334155; margin-bottom: 20px;">
              Your mock interview evaluation for <strong>${safeQuestion}</strong> has been finalized and is ready for review.
            </p>
            <div style="margin: 28px 0;">
              <a href="${safeReportUrl}" style="background-color: #0284c7; color: #ffffff; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 15px; display: inline-block; box-shadow: 0 1px 2px 0 rgba(0, 0, 0, 0.05);">
                View Your Scorecard & Feedback →
              </a>
            </div>
            <div style="background-color: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; padding: 14px 18px; margin: 24px 0;">
              <p style="font-size: 13px; color: #78350f; margin: 0; line-height: 1.5;">
                💸 <strong>Loving MockSignal?</strong> Feel free to leave a <a href="${safeStripeUrl}" style="color: #b45309; font-weight: 700; text-decoration: underline;">tip on Stripe</a> — it directly supports the care put into each evaluation and making MockSignal the go-to mock interview platform for candidates.
              </p>
            </div>
            <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin: 24px 0;">
              <p style="font-size: 13px; color: #475569; margin: 0; line-height: 1.5;">
                💡 <strong>Track your progression:</strong> You can view this report anytime without logging in. If you complete multiple mock interviews, <a href="${safeHistoryUrl}" style="color: #0284c7; font-weight: 600; text-decoration: underline;">sign in at the platform</a> using <strong>${safeEmail}</strong> to view your longitudinal progression and historical rubrics.
              </p>
            </div>
            <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 28px 0;" />
            <p style="font-size: 12px; color: #94a3b8; margin: 0; line-height: 1.5; word-break: break-all;">
              Direct link: <a href="${safeDirectUrl}" style="color: #64748b; text-decoration: underline;">${safeCleanUrl}</a>
            </p>
          </div>
        `,
        }),
      }),
      'Resend email API'
    );

    if (!emailRes.ok) {
      // Resend error bodies are `{ statusCode, name, message }`; never log the recipient or HTML.
      let resendError: { name?: unknown; message?: unknown } | null = null;
      try {
        resendError = (await emailRes.json()) as { name?: unknown; message?: unknown };
      } catch {
        await emailRes.body?.cancel().catch(() => undefined);
      }
      console.error({
        event: 'resend_error',
        status: emailRes.status,
        name: typeof resendError?.name === 'string' ? resendError.name : null,
        message: typeof resendError?.message === 'string' ? truncate(resendError.message) : null,
      });
      return c.json({ error: 'Failed to dispatch feedback email' }, 502);
    }

    const emailJson = await emailRes.json();
    return c.json({ success: true, resend: emailJson });
  } catch (err) {
    logError('reports.send', err, c);
    return c.json({ error: 'Failed to process feedback report request' }, 500);
  }
});
