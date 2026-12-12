import * as store from '../src/server/library/anikoto-availability.ts';
import { readBoundedJson } from '../src/server/bounded-upstream.ts';
import { createSummaryAccumulator, parseSummaryPage, summaryFeedUrl, summaryPageDelayMs, summaryPageSize, summaryRetryDelay } from '../src/server/providers/anikoto-summary-feed.ts';

const timeoutMs = 15_000;
const pageDelayMs = summaryPageDelayMs;
const maxRetries = 5;
const maxBackoffMs = 120_000;
const intervalMs = 23 * 60 * 60 * 1_000;
const runLimitMs = 18 * 60_000;
const force = process.argv.slice(2).includes('--force');
if (process.argv.slice(2).some(arg => arg !== '--force')) throw new Error('Usage: pnpm run sync:anikoto [--force]');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fetchPage(page, deadline) {
  for (let attempt = 0; ; attempt++) {
    while (!store.takeAnikotoRequestSlot()) await pause(pageDelayMs, deadline);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('Anikoto summary sync exceeded its time limit');
    let response;
    try {
      response = await fetch(`${summaryFeedUrl}?page=${page}&per_page=${summaryPageSize}`, {
        method: 'GET', headers: { accept: 'application/json' }, cache: 'no-store', redirect: 'error',
        signal: AbortSignal.timeout(Math.min(remaining, timeoutMs)),
      });
    } catch (error) {
      if (attempt >= maxRetries) throw new Error(`Unable to fetch Anikoto page ${page}`, { cause: error });
      await pause(Math.min(2_000 * 2 ** attempt, maxBackoffMs), deadline);
      continue;
    }
    if (response.ok) return parseSummaryPage(await readBoundedJson(response, 512_000, 'Anikoto summary response is invalid or too large'), page);
    if (attempt >= maxRetries || ![408, 425, 429, 500, 502, 503, 504].includes(response.status)) {
      throw new Error(`Anikoto returned HTTP ${response.status} on page ${page}`);
    }
    const delay = summaryRetryDelay(response, attempt);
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
  const { rows, addPage } = createSummaryAccumulator();
  for (let page = 1; ; page++) {
    const summaryPage = await fetchPage(page, deadline);
    addPage(summaryPage);
    if (page % 20 === 0) console.log(`Fetched ${page} Anikoto pages (${rows.size} MAL IDs)`);
    if (page === summaryPage.pagination.total_pages) break;
    await pause(pageDelayMs, deadline);
  }
  if (rows.size === 0) throw new Error('Anikoto returned no records; refusing to replace the existing snapshot');
  store.replaceAnikotoSummary(rows, Date.now());
  console.log(`Saved ${rows.size} Anikoto availability records.`);
} finally {
  store.finishAnikotoSummarySync();
}
