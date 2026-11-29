import { useState, useMemo } from 'react';
import { ChevronDown, MessageSquareQuote } from 'lucide-react';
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
 * 1. Clear, high-contrast, easily readable description (the core rubric criteria standard).
 * 2. In compact contexts (cards/table cells), "Sounds like" is an expandable helper pill
 *    so it doesn't crowd out the core standard text, while remaining 1 click away for clarity.
 * 3. In non-compact contexts (e.g. full scorecard hero or expanded drawer), it renders
 *    as a crisp, elegant quote callout.
 */
export function RubricScaleDescription({
  value,
  className = '',
  compact = false,
}: RubricScaleDescriptionProps) {
  const { description, example } = useMemo(() => normalizeRubricScale(value), [value]);
  const [isExampleOpen, setIsExampleOpen] = useState(false);

  if (!description && !example) {
    return <span className="italic text-slate-400 text-xs">No description provided</span>;
  }

  return (
    <div className={`space-y-2 text-left w-full ${className}`}>
      {description && (
        <p
          className={`font-normal text-slate-800 leading-snug tracking-normal selection:bg-blue-100 ${
            compact ? 'text-xs' : 'text-sm leading-relaxed text-slate-900 font-medium'
          }`}
        >
          {description}
        </p>
      )}

      {example && (
        <div className="pt-1">
          {compact ? (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsExampleOpen((prev) => !prev);
                }}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold transition border ${
                  isExampleOpen
                    ? 'bg-blue-100/80 text-blue-800 border-blue-300'
                    : 'bg-slate-100/80 text-slate-600 hover:text-blue-700 hover:bg-blue-50 border-slate-200'
                }`}
                title="Toggle auditory quote example"
              >
                <MessageSquareQuote className="h-3 w-3 text-blue-600 shrink-0" />
                <span>{isExampleOpen ? 'Hide example' : 'Sounds like...'}</span>
                <ChevronDown
                  className={`h-3 w-3 text-slate-400 transition-transform ${
                    isExampleOpen ? 'rotate-180 text-blue-600' : ''
                  }`}
                />
              </button>

              {isExampleOpen && (
                <div
                  className="rounded-lg bg-blue-50/70 border border-blue-200/80 p-2 text-xs leading-relaxed text-slate-800 shadow-2xs animate-in fade-in slide-in-from-top-1 duration-150"
                  onClick={(e) => e.stopPropagation()}
                >
                  <p className="italic font-serif text-slate-800 text-[11px] leading-snug">
                    "{example}"
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-lg bg-slate-50 border border-slate-200/80 border-l-3 border-l-blue-600 p-3 space-y-1 text-xs">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-700">
                <MessageSquareQuote className="h-3.5 w-3.5" />
                <span>What it sounds like</span>
              </div>
              <p className="italic font-serif text-slate-800 text-xs sm:text-[13px] leading-relaxed">
                "{example}"
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
