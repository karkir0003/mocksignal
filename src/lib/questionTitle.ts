/**
 * Normalizes a question title for duplicate checks, ignoring case and outer spaces.
 * Mirrors `lower(trim(title))` in the `idx_questions_track_title_ci` Postgres index.
 */
export function normalizeQuestionTitle(title: string): string {
  return title.trim().toLowerCase();
}
