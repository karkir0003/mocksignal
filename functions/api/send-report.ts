import {
  buildStripeTipUrl,
  buildScorecardReportUrl,
  buildCandidateHistoryLoginUrl,
} from '../../src/lib/constants';
import { verifyBearerAuth } from './_shared/auth';
import type { WorkerApiEnv } from './_shared/env';

interface Env extends WorkerApiEnv {
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
  APP_URL?: string;
  VITE_APP_URL?: string;
  STRIPE_TIP_URL?: string;
  VITE_STRIPE_TIP_URL?: string;
}

interface SendReportPayload {
  evaluationId: string;
  candidateEmail: string;
  candidateName: string;
  interviewTypeName: string;
  questionTitle: string;
  publicToken: string;
}

export const onRequestPost = async (context: {
  request: Request;
  env: Env;
}): Promise<Response> => {
  const { request, env } = context;

  // 1. Verify JWT and caller role fail-closed (admins and interviewers only)
  const auth = await verifyBearerAuth(request, env);
  if (!auth.ok) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (auth.status === 401) {
      headers['WWW-Authenticate'] = 'Bearer';
    }
    return new Response(JSON.stringify({ error: auth.error }), {
      status: auth.status,
      headers,
    });
  }

  if (!auth.context.capabilities.canGrade) {
    return new Response(JSON.stringify({ error: 'Forbidden: caller is not authorized' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // 2. Parse and validate body
  let body: Partial<SendReportPayload>;
  try {
    body = (await request.json()) as Partial<SendReportPayload>;
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON request body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const { candidateEmail, candidateName, interviewTypeName, questionTitle, publicToken } = body;

    if (!candidateEmail || !publicToken || !candidateName) {
      return new Response(JSON.stringify({ error: 'Missing required payload parameters' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const origin = env.VITE_APP_URL || env.APP_URL || new URL(request.url).origin;
    const cleanUrl = `${origin}/r/${publicToken}`;
    const reportUrl = buildScorecardReportUrl(origin, publicToken, 'view_scorecard_cta');
    const directUrl = buildScorecardReportUrl(origin, publicToken, 'direct_url_link');
    const stripeTipUrl = buildStripeTipUrl(
      'email',
      'stripe_tip_email',
      env.STRIPE_TIP_URL || env.VITE_STRIPE_TIP_URL
    );
    const historyLoginUrl = buildCandidateHistoryLoginUrl(origin, 'candidate_history_cta');
    const resendApiKey = env.RESEND_API_KEY;

    if (!resendApiKey) {
      return new Response(
        JSON.stringify({
          success: true,
          simulated: true,
          message: 'RESEND_API_KEY not configured; email simulation logged',
          reportUrl,
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }

    // 4. Send email via Resend API
    const fromAddress = env.RESEND_FROM_EMAIL || 'MockSignal <onboarding@resend.dev>';
    const emailRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [candidateEmail],
        subject: `Your Mock Interview Feedback: ${interviewTypeName} — ${questionTitle}`,
        tags: [
          { name: 'category', value: 'feedback_report' },
          { name: 'track', value: (interviewTypeName || 'general').toLowerCase().replace(/[^a-z0-9_-]/g, '_') },
        ],
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #1e293b; background-color: #ffffff;">
            <div style="margin-bottom: 24px;">
              <span style="display: inline-block; background-color: #e0f2fe; color: #0369a1; font-weight: 600; font-size: 12px; padding: 4px 10px; border-radius: 9999px; text-transform: uppercase; letter-spacing: 0.05em;">
                ${interviewTypeName}
              </span>
            </div>
            <h1 style="color: #0f172a; font-size: 22px; margin-top: 0; margin-bottom: 12px; font-weight: 700;">
              Hi ${candidateName},
            </h1>
            <p style="font-size: 15px; line-height: 1.6; color: #334155; margin-bottom: 20px;">
              Your mock interview evaluation for <strong>${questionTitle}</strong> has been finalized and is ready for review.
            </p>
            <div style="margin: 28px 0;">
              <a href="${reportUrl}" style="background-color: #0284c7; color: #ffffff; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 15px; display: inline-block; box-shadow: 0 1px 2px 0 rgba(0, 0, 0, 0.05);">
                View Your Scorecard & Feedback →
              </a>
            </div>
            <div style="background-color: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; padding: 14px 18px; margin: 24px 0;">
              <p style="font-size: 13px; color: #78350f; margin: 0; line-height: 1.5;">
                💸 <strong>Loving MockSignal?</strong> Feel free to leave a <a href="${stripeTipUrl}" style="color: #b45309; font-weight: 700; text-decoration: underline;">tip on Stripe</a> — it directly supports the care put into each evaluation and making MockSignal the go-to mock interview platform for candidates.
              </p>
            </div>
            <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin: 24px 0;">
              <p style="font-size: 13px; color: #475569; margin: 0; line-height: 1.5;">
                💡 <strong>Track your progression:</strong> You can view this report anytime without logging in. If you complete multiple mock interviews, <a href="${historyLoginUrl}" style="color: #0284c7; font-weight: 600; text-decoration: underline;">sign in at the platform</a> using <strong>${candidateEmail}</strong> to view your longitudinal progression and historical rubrics.
              </p>
            </div>
            <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 28px 0;" />
            <p style="font-size: 12px; color: #94a3b8; margin: 0; line-height: 1.5; word-break: break-all;">
              Direct link: <a href="${directUrl}" style="color: #64748b; text-decoration: underline;">${cleanUrl}</a>
            </p>
          </div>
        `,
      }),
    });

    if (!emailRes.ok) {
      const errText = await emailRes.text();
      return new Response(JSON.stringify({ error: `Resend API error: ${errText}` }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const emailJson = await emailRes.json();
    return new Response(JSON.stringify({ success: true, resend: emailJson }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: unknown) {
    const error = err as Error;
    return new Response(JSON.stringify({ error: error.message || 'Internal server error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

