# Afterlight codebase audit

Reviewed commit `69c6bed` on December 12, 2026. The review covered local and hosted application routes, authentication, library and history storage, migrations, catalog integrations, video providers, the player, scheduled workflows, and dependencies.

The largest demonstrated performance issue is Home reading complete watch history to display 12 titles. The first security patches should enforce streaming limits on upstream provider responses and close the local media file-opening race. The review found no confirmed high- or critical-severity issue in the checked paths.

## Remediation

The follow-up work addressed S1–S4, P1–P4, and C1–C4. The script CSP runs in report-only mode. FlixCloud frames have an enforced sandbox. AniKoto's MegaPlay embeds use their previous iframe settings for playback compatibility, and Afterlight restricts them to validated MegaPlay episode links. Local streaming uses the verified file handle and fails closed if a filesystem supplies no usable file identity. Hosted database constraints cover new writes and retain legacy rows.

On December 13, a local production build opened a live AniKoto MegaPlay episode in Edge and the video clock advanced. With the sandbox enabled, the same embed loaded without creating a video element under either referrer policy tested. A separate fixture check verified that pressing Play mounted the iframe with its restored settings and recorded the episode in watch history.

The production build review also found the default SQLite database in a Next.js route file trace. The build configuration excludes workspace runtime data and environment files from deployment traces, with a test that checks the manifests. [Next.js output tracing](https://nextjs.org/docs/app/api-reference/config/next-config-js/output).

The two new Supabase migrations must be applied before deploying the matching app. The local database upgrades on open. The GitHub workflow adds application and native PostgreSQL verification.

## Security

### S1. Medium · Provider response size limits apply after buffering

The Anivexa and community wrapper adapters reject a declared body above 512,000 bytes, then call `response.text()` before enforcing their next limit. An absent length or a compressed response can allow the decoded body to grow well past the intended budget. Hosts come from provider configuration, so this is an availability risk tied to enabled upstreams. Concurrent playback lookups compound memory use. Stream and count decoded bytes, cancel the reader when the cap is reached, and keep the existing deadlines. Apply endpoint-appropriate limits to other upstream JSON readers as well. [Anivexa fetch](src/server/providers/anivexa.ts#L83), [community wrapper fetch](src/server/providers/community-wrapper.ts#L104), [catalog fetch](src/server/catalog-request.ts#L24).

### S2. Low · Local media containment is checked before the stream opens

The app resolves an indexed path and checks containment, then separately stats and opens the pathname. A process with write access to the library could swap a file or directory entry before the open. The route is local-mode and loopback-gated, and the risk requires a concurrent filesystem change. Open once, check containment and file type against that opened file with a Windows-safe strategy that accounts for junctions and reparse points, and derive the range headers and stream from the same handle. [Local path validation](src/server/providers/local.ts#L15), [media route](src/app/api/media/%5Bid%5D/route.ts#L20).

### S3. Low · Hosted database validation is weaker than API validation

Authenticated roles have direct write grants to their own library, progress, and settings rows. RLS enforces ownership, while the database accepts broader JSON shapes and progress values than the Next.js API. Invalid own-account records can break UI assumptions, and oversized snapshots increase storage and response work. Add database constraints for required snapshot fields, bounds, and settings shape, or route writes through a validated database interface with narrower grants. Audit existing rows before enforcing new constraints. [Hosted table definitions and grants](supabase/migrations/202612090001_hosted_user_data.sql#L4), [application validation](src/server/library/store.ts#L20), [hosted reads](src/server/hosted/library.ts#L36).

### S4. Low · Browser policy leaves script and community iframe capabilities open

The CSP restricts iframe origins and blocks objects and framing of Afterlight. It has no `script-src` or `default-src`, and the third-party community player has no iframe sandbox. Add a nonce- or hash-based script policy after putting it through report-only testing. Test a minimal iframe sandbox and reduced referrer sharing with each provider before enforcement. This is defense in depth. [CSP](next.config.ts#L20), [community iframe](src/components/playback/CommunityEpisode.tsx#L34), [inline theme bootstrap](src/app/layout.tsx#L24).

## Critical-path performance

### P1. Medium · Home and Library read much more history than they display

Home waits for the entire library and every progress row, then picks at most 12 recent titles and 12 saved titles. The grouped history endpoint also reads every progress row before applying its limit. My Library transfers both datasets on every initial load and refresh, including when the History tab is closed, and renders every history card when it opens. Add storage-level queries for recent distinct titles and a limited watchlist, then fetch and paginate each Library tab independently. Preserve the current recency ordering and ties.

An in-memory SQLite fixture with 10,000 progress rows across 500 titles produced about 2.12 MB of serialized raw rows for the complete read and 2.56 KB for the 12 retained rows. Those are fixture data sizes. At the current hosted page size, the same row count implies 21 sequential progress requests, including the empty terminal page, plus the library-entry reads. [Home](src/app/page.tsx#L18), [grouped history API](src/app/api/store/%5B...action%5D/route.ts#L64), [hosted pagination](src/server/hosted/library.ts#L26), [SQLite history](src/server/library/store.ts#L45), [Library UI](src/components/catalog/library.tsx#L45).

### P2. Medium · Hosted requests verify the same identity twice

The proxy calls `auth.getUser()`, and protected routes such as the store API and Home then create another client and call `auth.getUser()` again. These serial calls add Supabase Auth latency to page opens, playback-source resolution, and progress writes. Preserve independent authorization at the data boundary. Use verified claims where identity alone is needed if the project uses asymmetric signing keys, and retain a fresh user lookup where current user metadata or the required revocation behavior calls for it. Measure the round trips in hosted traces. [Proxy](src/proxy.ts#L21), [session helper](src/server/hosted/auth.ts#L34), [store authorization](src/app/api/store/%5B...action%5D/route.ts#L26), [Supabase verification methods](https://supabase.com/docs/reference/javascript/auth-getclaims).

### P3. Medium · The watch bundle waits for slow providers and episode discovery

Provider resolution waits for every eligible provider to settle. The watch bundle then also waits for episode discovery, preferences, and progress before returning. Anivexa already has a deferred path, but another slow provider can still delay an available source. Give initial resolution a short time budget, return ready sources, and load slower providers and optional episode discovery independently. Retain source preference and expose a pending state while alternatives continue loading. [Provider aggregation](src/server/providers/index.ts#L95), [watch response](src/app/api/store/%5B...action%5D/route.ts#L77).

### P4. Medium · Local scans block the Node server

Indexing runs synchronous filesystem traversal, real-path checks, and a SQLite transaction inside the API request. The scan allows up to 60,000 directory entries, and a slow disk can stall unrelated requests while traversal runs. Use a worker or background job with bounded traversal, and keep the atomic index replacement. During playback, query only the requested episode and use an existence query for provider matching to reduce synchronous work. [Index route](src/app/api/store/%5B...action%5D/route.ts#L196), [local provider reads](src/server/providers/local.ts#L35), [scanner](src/server/providers/local.ts#L75).

## Correctness and maintenance

### C1. Medium · Older progress writes can overwrite a newer position

Timed saves, pause, media end, and page exit can issue overlapping writes. The server uses its own receipt time and unconditionally upserts measured progress, so a late request can overwrite a later playback position, including a completion or a deliberate backward seek. Serialize and coalesce writes within a player session and use a conditional update with a playback-session revision in both stores. Include out-of-order and backward-seek cases in verification. [Player saves](src/components/playback/Playback.tsx#L174), [player exit and pause saves](src/components/playback/Playback.tsx#L261), [SQLite upsert](src/server/library/store.ts#L89), [hosted upsert](src/server/hosted/library.ts#L84).

### C2. Medium · Home fails when personal storage fails

Home catches catalog failure but awaits the library in the same `Promise.all` with no storage fallback. A failed Supabase or SQLite read can therefore take out the catalog and the open-film entry point on Home. Give the personal sections their own loading and error states so catalog content can render independently. [Home load](src/app/page.tsx#L18), [hosted storage error handling](src/server/hosted/library.ts#L13).

### C3. Low · Provider and storage failures can look like empty playback

The watch route converts rejected provider calls to empty results and maps unexpected GET failures to a generic database error. That makes it hard to tell whether an episode has no source, a provider is unavailable, or a separate request failed. Preserve partial results and return an explicit pending or unavailable status when appropriate. Record structured provider outcomes and timings without logging full source URLs or credentials. [Watch and store route](src/app/api/store/%5B...action%5D/route.ts#L89), [provider aggregation](src/server/providers/index.ts#L95).

### C4. Low · The pgTAP test plan has the wrong assertion count

The SQL contract suite declares 29 assertions and contains 30. Use explicit schema and table argument types or add a description to the table checks to make the intended pgTAP overload unambiguous. Correct the plan and add the real PostgreSQL suite to CI alongside lint, type checks, Node tests, and the build. The current repository has no checked-in CI workflow running these gates. [SQL test](supabase/tests/hosted_data_contract.test.sql#L3), [pgTAP table assertions](https://pgtap.org/documentation.html#has_table).

## Verification

| Check | Result |
| --- | --- |
| Node.js and pnpm | 24.15.0 and pinned pnpm 10.33.4 |
| Lint, type check, production build | Passed |
| Node integration and unit tests | 51 passed, including hosted ownership, request limits, provider fallbacks, and local range streaming |
| npm advisory scan | Zero advisories across 665 dependencies reported by the registry |
| History scaling | Verified row counts and serialized fixture sizes using in-memory SQLite |
| Native Supabase pgTAP | Assertion count checked statically. Docker was unavailable for execution. |
| Live deployment and browser performance | Deployed Vercel/Supabase settings, real provider behavior, and browser performance timings remain unverified. |

The initial type check was blocked by filesystem sandboxing and passed outside it. The registry audit also required an approved network retry. The audit adds this report only.
