import type {
  InterviewerSeniority,
  InterviewerStatus,
  InterviewType,
  InterviewingExperience,
} from '../types';
import { requestJson } from './apiClient';

export interface InterviewerApplication {
  seniority: InterviewerSeniority;
  experience: InterviewingExperience;
  /** Interview type slugs. */
  tracks: string[];
}

export interface MyInterviewerStatus {
  /** Null if they never applied. */
  interviewer: { status: InterviewerStatus } | null;
  support_email: string | null;
}

export function fetchMyInterviewerStatus(token: string | undefined): Promise<MyInterviewerStatus> {
  return requestJson('/api/v1/interviewers/me', '/api/v1/interviewers/me', token);
}

export async function fetchInterviewTypes(
  token: string | undefined
): Promise<Omit<InterviewType, 'is_active'>[]> {
  const body = await requestJson<{ interview_types: Omit<InterviewType, 'is_active'>[] }>(
    '/api/v1/interview-types',
    '/api/v1/interview-types',
    token
  );
  return body.interview_types;
}

export function applyAsInterviewer(
  token: string | undefined,
  application: InterviewerApplication
): Promise<unknown> {
  return requestJson('/api/v1/interviewers', '/api/v1/interviewers', token, {
    method: 'POST',
    body: JSON.stringify(application),
  });
}
