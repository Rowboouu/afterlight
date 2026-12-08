import * as store from '../src/server/library/anikoto-availability.ts';

const source = 'https://anikotoapi.site/recent-anime';
const pageSize = 100;
const timeoutMs = 15_000;
const pageDelayMs = 2_500;
const maxRetries = 5;
const maxBackoffMs = 120_000;
const intervalMs = 23 * 60 * 60 * 1_000;
const runLimitMs = 18 * 60_000;
const force = process.argv.slice(2).includes('--force');
if (process.argv.slice(2).some(arg => arg !== '--force')) throw new Error('Usage: pnpm run sync:anikoto [--force]');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function retryDelay(response, attempt) {
  const header = response.headers.get('retry-after');
  if (header) {
    const seconds = Number(header);
    const until = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
    if (Number.isFinite(until) && until > 0) return until;
  }
  return Math.min(2_000 * 2 ** attempt, maxBackoffMs);
}

function parsePayload(payload, page) {
  if (!payload || payload.ok !== true || !Array.isArray(payload.data)) throw new Error(`Anikoto page ${page} returned an invalid response`);
  const pagination = payload.pagination;
  if (pagination?.page !== page || pagination.per_page !== pageSize ||
      !Number.isSafeInteger(pagination.total) || pagination.total < 1 ||
      pagination.total_pages !== Math.ceil(pagination.total / pageSize) || page > pagination.total_pages ||
      payload.data.length !== Math.min(pageSize, pagination.total - (page - 1) * pageSize)) {
    throw new Error(`Anikoto page ${page} returned incomplete or invalid pagination`);
  }
  const rows = [];
  for (const raw of payload.data) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`Anikoto page ${page} contains an invalid row`);
    const providerId = readPositiveId(raw.id);
    if (providerId === undefined) throw new Error(`Anikoto page ${page} contains an invalid series ID`);
    rows.push({ providerId, malId: readPositiveId(raw.mal_id), sub: readCount(raw.is_sub), dub: readCount(raw.is_dub) });
  }
  return { rows, pagination };
}

function readPositiveId(value) {
  const id = typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

function readCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

async function fetchPage(page, deadline) {
  for (let attempt = 0; ; attempt++) {
    while (!store.takeAnikotoRequestSlot()) await pause(pageDelayMs, deadline);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('Anikoto summary sync exceeded its time limit');
    let response;
    try {
      response = await fetch(`${source}?page=${page}&per_page=${pageSize}`, {
        method: 'GET', headers: { accept: 'application/json' }, cache: 'no-store', redirect: 'error',
        signal: AbortSignal.timeout(Math.min(remaining, timeoutMs)),
      });
    } catch (error) {
      if (attempt >= maxRetries) throw new Error(`Unable to fetch Anikoto page ${page}`, { cause: error });
      await pause(Math.min(2_000 * 2 ** attempt, maxBackoffMs), deadline);
      continue;
    }
    if (response.ok) return parsePayload(await response.json(), page);
    if (attempt >= maxRetries || ![408, 425, 429, 500, 502, 503, 504].includes(response.status)) {
      throw new Error(`Anikoto returned HTTP ${response.status} on page ${page}`);
    }
    const delay = retryDelay(response, attempt);
    console.warn(`Anikoto page ${page} returned ${response.status}; retrying in ${Math.ceil(delay / 1000)}s`);
    await pause(delay, deadline);
  }
}

async function pause(delay, deadline) {
  if (Date.now() + delay >= deadline) throw new Error('Anikoto summary sync exceeded its time limit');
  await sleep(delay);
}

const lastSync = store.lastAnikotoSummarySync();
if (!force && lastSync !== undefined && Date.now() - lastSync < intervalMs) {
  console.log(`Anikoto summary is current (last sync ${new Date(lastSync).toLocaleString()}). Use --force to refresh.`);
  process.exit(0);
}
if (!store.tryStartAnikotoSummarySync()) {
  console.log('Another Anikoto summary sync is already running.');
  process.exit(0);
}

try {
  const deadline = Date.now() + runLimitMs;
  const rows = new Map();
  const seen = new Set();
  let total;
  for (let page = 1; ; page++) {
    const { rows: pageRows, pagination } = await fetchPage(page, deadline);
    total ??= pagination.total;
    if (pagination.total !== total) throw new Error('Anikoto catalog changed during sync; keeping the previous snapshot');
    for (const { providerId, malId, sub, dub } of pageRows) {
      if (seen.has(providerId)) throw new Error(`Anikoto repeated series ${providerId} during pagination`);
      seen.add(providerId);
      if (malId === undefined) continue;
      const prior = rows.get(malId);
      rows.set(malId, { sub: prior?.sub ?? sub, dub: prior?.dub ?? dub });
    }
    if (page % 20 === 0) console.log(`Fetched ${page} Anikoto pages (${rows.size} MAL IDs)`);
    if (page === pagination.total_pages) break;
    await pause(pageDelayMs, deadline);
  }
  if (rows.size === 0) throw new Error('Anikoto returned no records; refusing to replace the existing snapshot');
  store.replaceAnikotoSummary(rows, Date.now());
  console.log(`Saved ${rows.size} Anikoto availability records.`);
} finally {
  store.finishAnikotoSummarySync();
}
