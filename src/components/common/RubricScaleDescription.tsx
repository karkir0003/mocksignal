import { useMemo } from 'react';
import { Quote } from 'lucide-react';
import { RubricScaleValue } from '../../types';

interface RubricScaleDescriptionProps {
  value: RubricScaleValue | undefined | null;
  className?: string;
  compact?: boolean;
}

export interface ParsedRubricScale {
  description: string;
  example: string | null;
}

/**
 * Normalizes any RubricScaleValue (either a structured object or a legacy string)
 * into a uniform { description, example } model.
 */
export function normalizeRubricScale(value: RubricScaleValue | undefined | null): ParsedRubricScale {
  if (!value) {
    return { description: '', example: null };
  }

  // Case 1: Structured Object { description, example }
  if (typeof value === 'object') {
    const description = (value.description || '').trim();
    const example = value.example ? value.example.trim() : null;
    return { description, example };
  }

  // Case 2: Legacy or Plain String
  const str = String(value).trim();
  if (!str) {
    return { description: '', example: null };
  }

  // Check for markdown blockquote (e.g. `\n> quote`)
  const blockquoteIndex = str.indexOf('\n>');
  if (blockquoteIndex !== -1) {
    const description = str.slice(0, blockquoteIndex).trim();
    const rawQuote = str.slice(blockquoteIndex + 2).trim();
    const cleaned = rawQuote.replace(/^["'\s]+|["'\s]+$/g, '').trim();
    return { description, example: cleaned || null };
  }

  // Check for inline (e.g. "quote") or What it sounds like: "quote"
  const inlineIndex = str.search(/(?:\(e\.g\.|What it sounds like:)/i);
  if (inlineIndex !== -1) {
    const description = str.slice(0, inlineIndex).replace(/[—\-:]\s*$/, '').trim();
    const rawQuote = str.slice(inlineIndex);
    const quoteMatch = rawQuote.match(/["“](.+?)["”]/s);
    if (quoteMatch && quoteMatch[1]) {
      return { description, example: quoteMatch[1].trim() };
    }
  }

  return { description: str, example: null };
}

/**
 * Validates that a scale value has a non-empty description.
 */
export function isValidScaleValue(value: RubricScaleValue | undefined | null): boolean {
  if (!value) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (typeof value === 'object') return Boolean(value.description && value.description.trim().length > 0);
  return false;
}

/**
 * Beautifully renders a rubric scale item:
 * 1. The behavioral definition description.
 * 2. An elegant, subtle quote badge / callout if an auditory quote example is provided.
 */
export function RubricScaleDescription({
  value,
  className = '',
  compact = false,
}: RubricScaleDescriptionProps) {
  const { description, example } = useMemo(() => normalizeRubricScale(value), [value]);

  if (!description && !example) {
    return <span className="italic text-slate-400 text-[11px]">No description provided</span>;
  }

  return (
    <div className={`space-y-1.5 ${className}`}>
      {description && (
        <p className={`text-slate-700 leading-relaxed ${compact ? 'text-[11px] line-clamp-3' : 'text-xs'}`}>
          {description}
        </p>
      )}

      {example && (
        <div
          className={`rounded-lg bg-blue-50/70 border border-blue-100/90 text-blue-900 flex items-start gap-1.5 p-1.5 ${
            compact ? 'text-[10px]' : 'text-xs'
          }`}
        >
          <Quote className="h-3 w-3 text-blue-500 shrink-0 mt-0.5 opacity-80" />
          <p className="italic font-serif leading-snug line-clamp-2">
            "{example}"
          </p>
        </div>
      )}
    </div>
  );
}
