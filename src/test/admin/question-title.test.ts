import { describe, it, expect } from 'vitest';
import { normalizeQuestionTitle } from '../../lib/questionTitle';

describe('normalizeQuestionTitle', () => {
  it('ignores case and outer spaces', () => {
    expect(normalizeQuestionTitle('  LRU Cache ')).toBe('lru cache');
  });

  it('keeps inner spacing, so differently spaced titles stay distinct', () => {
    expect(normalizeQuestionTitle('LruCache')).not.toBe(normalizeQuestionTitle('LRU Cache'));
  });
});
