import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findQuestionByTrackAndTitle,
  getCandidateHistory,
} from '../../../../functions/api/_shared/queries';

const config = { supabaseUrl: 'https://test.supabase.co', supabaseAnonKey: 'anon' };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('getCandidateHistory', () => {
  it('matches the email exactly, so `_` is not a wildcard', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('[]'));

    await getCandidateHistory(config, { token: 'jwt', email: ' Sam_Lee@Example.com ' });

    const url = new URL(String(fetchSpy.mock.calls[0][0]));
    expect(url.searchParams.get('candidates.email')).toBe('eq.sam_lee@example.com');
  });
});

describe('findQuestionByTrackAndTitle', () => {
  it('matches regardless of case, escapes wildcards, and drops rows that only match a wildcard', async () => {
    const match = { id: 'q-1', interview_type_id: 't-1', title: '100% C* Parser', is_active: false };
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify([{ ...match, id: 'q-2', title: '100% C++ Parser' }, match]))
      );

    const res = await findQuestionByTrackAndTitle(config, {
      token: 'jwt',
      interviewTypeId: 't-1',
      title: '100% c* parser',
    });

    const url = new URL(String(fetchSpy.mock.calls[0][0]));
    expect(url.searchParams.get('title')).toBe('ilike.100\\% c* parser');
    expect(res.data).toEqual([match]);
  });
});
