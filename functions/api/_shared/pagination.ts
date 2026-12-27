export interface Page {
  limit: number;
  offset: number;
}

/** Reads `limit` and `offset` query parameters, or explains which one is invalid. */
export function parsePage(
  query: { limit?: string; offset?: string },
  { defaultLimit, maxLimit }: { defaultLimit: number; maxLimit: number }
): { ok: true; page: Page } | { ok: false; error: string } {
  const limit = parseWholeNumber(query.limit, defaultLimit);
  if (limit === null || limit < 1 || limit > maxLimit) {
    return { ok: false, error: 'Invalid limit parameter' };
  }

  const offset = parseWholeNumber(query.offset, 0);
  if (offset === null) {
    return { ok: false, error: 'Invalid offset parameter' };
  }

  return { ok: true, page: { limit, offset } };
}

function parseWholeNumber(raw: string | undefined, fallback: number): number | null {
  if (raw === undefined) return fallback;
  const value = /^\d+$/.test(raw) ? Number(raw) : NaN;
  // Postgres integers stop here
  return value <= 2_147_483_647 ? value : null;
}
