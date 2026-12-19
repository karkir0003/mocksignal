import { describe, it, expect } from 'vitest';
import { normalizeRubricScale, isValidScaleValue } from '../../components/common/RubricScaleDescription';

describe('RubricScaleDescription normalization & validation', () => {
  it('handles structured { description, example } object format cleanly', () => {
    const input = {
      description: 'Answered directly with a complete STAR story and clear personal contribution.',
      example: 'Checkout was timing out under load, so I added request retries and our error rate dropped.',
    };
    const parsed = normalizeRubricScale(input);
    expect(parsed.description).toBe(input.description);
    expect(parsed.example).toBe(input.example);
    expect(isValidScaleValue(input)).toBe(true);
  });

  it('strips redundant outer quotes from structured object examples without altering mixed quotes', () => {
    const wrapped = normalizeRubricScale({
      description: 'Built a working brute-force solution.',
      example: '"I can do this in O(n^2) with nested loops."',
    });
    expect(wrapped.example).toBe('I can do this in O(n^2) with nested loops.');

    const mixed = normalizeRubricScale({
      description: 'Guessed Big-O inaccurately.',
      example: '"It has two loops so maybe O(n)?" or cannot explain stack space.',
    });
    expect(mixed.example).toBe('"It has two loops so maybe O(n)?" or cannot explain stack space.');
  });

  it('handles legacy plain string descriptions without examples', () => {
    const input = 'Meets bar — reaches optimal or near-optimal approach with minor nudges; handles main cases';
    const parsed = normalizeRubricScale(input);
    expect(parsed.description).toBe(input);
    expect(parsed.example).toBeNull();
    expect(isValidScaleValue(input)).toBe(true);
  });

  it('normalizes markdown blockquote string format', () => {
    const input = 'Answered directly with complete STAR.\n\n> "To fix checkout timeouts, I compared queuing vs. caching."';
    const parsed = normalizeRubricScale(input);
    expect(parsed.description).toBe('Answered directly with complete STAR.');
    expect(parsed.example).toBe('To fix checkout timeouts, I compared queuing vs. caching.');
  });

  it('normalizes inline "What it sounds like:" format', () => {
    const input = 'Answered directly with complete STAR. What it sounds like: "To fix checkout timeouts, I compared queuing vs. caching."';
    const parsed = normalizeRubricScale(input);
    expect(parsed.description).toBe('Answered directly with complete STAR.');
    expect(parsed.example).toBe('To fix checkout timeouts, I compared queuing vs. caching.');
  });

  it('validates empty or invalid scale values', () => {
    expect(isValidScaleValue('')).toBe(false);
    expect(isValidScaleValue('   ')).toBe(false);
    expect(isValidScaleValue(null)).toBe(false);
    expect(isValidScaleValue(undefined)).toBe(false);
    expect(isValidScaleValue({ description: '', example: 'some quote' })).toBe(false);
  });
});
