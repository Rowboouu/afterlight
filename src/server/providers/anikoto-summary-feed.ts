export const summaryFeedUrl = 'https://anikotoapi.site/recent-anime';
export const summaryPageSize = 100;
export const summaryPageDelayMs = 2_500;

export type SummaryPage = {
  rows: { providerId: number; malId?: number; sub: number | null; dub: number | null }[];
  pagination: { page: number; per_page: number; total: number; total_pages: number };
};

export function parseSummaryPage(payload: unknown, page: number): SummaryPage {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error(`Anikoto page ${page} returned an invalid response`);
  const response = payload as { ok?: unknown; data?: unknown; pagination?: unknown };
  if (response.ok !== true || !Array.isArray(response.data)) throw new Error(`Anikoto page ${page} returned an invalid response`);
  const pagination = response.pagination as Record<string, unknown> | undefined;
  if (pagination?.page !== page || pagination.per_page !== summaryPageSize ||
      !Number.isSafeInteger(pagination.total) || (pagination.total as number) < 1 ||
      pagination.total_pages !== Math.ceil((pagination.total as number) / summaryPageSize) ||
      page > (pagination.total_pages as number) ||
      response.data.length !== Math.min(summaryPageSize, (pagination.total as number) - (page - 1) * summaryPageSize)) {
    throw new Error(`Anikoto page ${page} returned incomplete or invalid pagination`);
  }
  const rows = response.data.map((raw: unknown) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`Anikoto page ${page} contains an invalid row`);
    const row = raw as Record<string, unknown>;
    const providerId = readPositiveId(row.id);
    if (providerId === undefined) throw new Error(`Anikoto page ${page} contains an invalid series ID`);
    return { providerId, malId: readPositiveId(row.mal_id), sub: readCount(row.is_sub), dub: readCount(row.is_dub) };
  });
  return {
    rows,
    pagination: {
      page: pagination.page as number,
      per_page: pagination.per_page as number,
      total: pagination.total as number,
      total_pages: pagination.total_pages as number,
    },
  };
}

export function createSummaryAccumulator() {
  const rows = new Map<number, { sub: number | null; dub: number | null }>();
  const seen = new Set<number>();
  let total: number | undefined;
  return {
    rows,
    addPage(page: SummaryPage): void {
      total ??= page.pagination.total;
      if (page.pagination.total !== total) throw new Error('Anikoto catalog changed during sync; keeping the previous snapshot');
      for (const row of page.rows) {
        if (seen.has(row.providerId)) throw new Error(`Anikoto repeated series ${row.providerId} during pagination`);
        seen.add(row.providerId);
        if (row.malId === undefined) continue;
        const previous = rows.get(row.malId);
        rows.set(row.malId, { sub: previous?.sub ?? row.sub, dub: previous?.dub ?? row.dub });
      }
    },
  };
}

export function summaryRetryDelay(response: Response, attempt: number): number {
  const header = response.headers.get('retry-after');
  if (header) {
    const seconds = Number(header);
    const until = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
    if (Number.isFinite(until) && until > 0) return until;
  }
  return Math.min(2_000 * 2 ** attempt, 120_000);
}

function readPositiveId(value: unknown): number | undefined {
  const id = typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(id) && (id as number) > 0 ? id as number : undefined;
}

function readCount(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : null;
}
