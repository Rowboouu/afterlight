# Afterlight

Afterlight is an anime catalog and video library. AniList supplies catalog metadata, with Jikan as a fallback. The local app binds to `127.0.0.1` and uses SQLite for your library, history, preferences, media mappings, and episode counts. On Vercel, the same Next.js app uses Supabase for invite-only accounts, each account's library and preferences, and shared episode counts.

## Install on Windows

Install Node.js 24 LTS and pnpm 10.33.4, then open PowerShell in the project folder. [pnpm installation guide](https://pnpm.io/installation/).

```powershell
pnpm.cmd install
pnpm.cmd run db:init
pnpm.cmd run dev
```

Open [Afterlight on localhost](http://127.0.0.1:3000). Use `Ctrl+C` to stop the server. The `.cmd` suffix lets PowerShell run pnpm without changing its script execution policy. If Corepack is installed, you can also prefix the commands with `corepack.cmd pnpm` in place of `pnpm.cmd`.

For a production build on the same PC:

```powershell
pnpm.cmd run build
pnpm.cmd start
```

The database defaults to `data/anime.sqlite`. To set a different location, copy `.env.example` to `.env.local` and uncomment and edit `ANIME_DB_PATH`. Keep a backup of the database with the app stopped. Use `pnpm.cmd run dev --port 3001` or `pnpm.cmd start --port 3001` if port 3000 is occupied.

## Hosted mode on Vercel

1. Create a Supabase project. From the repository root, use the pinned CLI to apply the migrations and record their history. The migration policies make each account's library, progress, and preferences private.

   ```powershell
   pnpm.cmd supabase login
   pnpm.cmd supabase link --project-ref YOUR_PROJECT_REF
   pnpm.cmd supabase migration list --remote
   pnpm.cmd supabase db push --remote --dry-run
   pnpm.cmd supabase db push --remote
   ```

2. Import the repository into a personal Vercel project using the Next.js preset and Node.js 24. Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and the server-only `SUPABASE_SECRET_KEY` for the environment you deploy. Vercel automatically selects hosted mode. To test hosted mode on a PC, set `AFTERLIGHT_MODE=hosted` and the same Supabase variables in `.env.local`.
3. In Supabase Authentication, keep email sign-in enabled, disable public sign-ups, and create your first confirmed account under **Users**. Keep **Site URL** set to your production origin. Users can sign in with a username or email plus a password. Existing users can change their password from **Profile → Password** or request a recovery link through **Forgot password?**. [Password sign-in](https://supabase.com/docs/guides/auth/passwords)

   For password recovery, use the **Reset Password** template with `{{ .ConfirmationURL }}`. Add your production origin followed by `/auth/callback?next=%2Faccount%2Fsecurity%3Frecovery%3D1` to **Redirect URLs**. For local recovery, add the same callback on your local origin or use `http://127.0.0.1:3000/**` if that's the address you open. Open the link in the browser that requested it. Ordinary password sign-in works locally in hosted mode without an email redirect. Supabase's default mail service delivers only to project team addresses, so configure custom SMTP for recovery emails to friends. [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls) · [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)

For an existing deployment, apply pending migrations with `pnpm.cmd supabase db push --remote` before deploying the matching code. New hosted accounts start with empty libraries. Local media folders, custom streaming sources, and personal data saved in SQLite are available in local mode.

The library reads and ordered progress saves require the hosted library-query and account-data migrations. Account-data constraints apply to writes while retaining older rows. Opening the local SQLite database applies the progress revision column automatically.

### Invite people from Settings

Apply the account-invitations migration. To grant the first administrator role, copy your account's UUID from **Supabase → Authentication → Users**, then run this in the Supabase SQL Editor with your UUID. [Supabase user metadata](https://supabase.com/docs/guides/auth/managing-user-data)

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
  || '{"afterlight_role":"admin"}'::jsonb
where id = 'YOUR_AUTH_USER_ID'::uuid;
```

#### Set up invitation delivery in n8n

1. Add a **Webhook** node using **POST** and **Header Auth**. Set the header name to `Authorization` and its value to `Bearer <shared-secret>`. Set **Respond** to **Using 'Respond to Webhook' node**. [Webhook configuration](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/)
2. Connect a **Gmail → Message → Send** node with the sender mailbox credential and **Email Type** set to **HTML**. Map **To** to `{{ $json.body.to }}`, **Subject** to `{{ $json.body.subject }}`, and **Message** to `{{ $json.body.html }}`. Afterlight also sends `text` for workflows that need a plain-text body. Both versions contain the sign-in email, sign-in link, and 24-hour temporary password. Use **Stop Workflow** on Gmail errors. [Gmail Send operation](https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.gmail/message-operations/#send-a-message)
3. After Gmail, add **Respond to Webhook** with **Respond With → No Data** and **Response Code → 204**. Afterlight marks the invite as sent only when it receives `204` within 10 seconds. Turn off saving successful, failed, and manual executions and execution progress for this workflow. Use dummy payloads in manual tests. [Webhook response settings](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.respondtowebhook/) · [Workflow settings](https://docs.n8n.io/workflows/settings/)
4. Publish the workflow. Set `AFTERLIGHT_INVITE_WEBHOOK_URL` to the production HTTPS webhook URL and `AFTERLIGHT_INVITE_WEBHOOK_SECRET` to the shared secret in Vercel or `.env.local` for local hosted testing. Use the secret value without the `Bearer ` prefix. The Vercel deployment must be able to reach your n8n instance. Password recovery uses the SMTP configuration in Supabase.

Open **Afterlight → Settings → Invitations** and enter the invitee's email. The invitee signs in with their email and temporary password, then chooses a username, optional avatar, and permanent password. Afterlight creates their account when setup succeeds and the temporary password can no longer be used. If the setup session expires first, they can sign in again while the invitation is valid.

### Hosted authentication security

- New passwords must contain at least 15 characters, use at most 72 UTF-8 bytes (the bcrypt input limit), and include uppercase and lowercase letters, a digit, and an allowed symbol. This applies when setting or resetting a password. Existing passwords remain accepted for sign-in. In Supabase, open **Authentication → Sign In / Providers → Email** and set the minimum password length to **15** to cover password changes made directly through Supabase. [Password security](https://supabase.com/docs/guides/auth/password-security)
- If your Supabase plan supports it, enable **Leaked Password Protection** in the same Auth settings. Supabase documents this feature as available on Pro and above. [Password security](https://supabase.com/docs/guides/auth/password-security)
- Hosted sessions use server-only `HttpOnly` auth cookies with `Secure` on Vercel. The server hashes client identifiers for rate limiting using the existing Supabase secret key. Keep that key in the server-side environment.
- The app applies per-client limits of **20 sign-in attempts per minute** and **5 password reset requests per 15 minutes**. Vercel supplies the client IP to the app. Loopback requests share a common local quota. These limits complement Supabase Auth's own rate limits. Apply the auth-rate-limit migration before deploying code that uses it.

### Daily hosted episode-count sync

1. Apply the Supabase migrations from the hosted setup. The cron migration uses a lease to prevent concurrent syncs from publishing over each other.
2. In Vercel, set `CRON_SECRET` in the **Production** environment along with the Supabase variables above. Generate a random value locally with the following command and paste it directly into Vercel.

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

3. Deploy the Git commit containing `vercel.json` to **Production**. Vercel activates the `anikoto-summary` schedule and retires the old Cron Job. The schedule sends `GET` to `/api/cron/anikoto-summary` daily at `0 19 * * *` UTC, which is 3:00 a.m. Asia/Manila. On Hobby, it can start within 15 minutes of the scheduled time. New Preview schedules start inactive. [Vercel migration guide](https://vercel.com/docs/schedules/migrate-from-cron-jobs) · [Schedule environments](https://vercel.com/docs/schedules/concepts#environments)
4. In the Vercel project, open **Observability → Schedules**, select `anikoto-summary`, and click **Run Schedule**. Look for a `202` response with the count sync's `runId` and check that run in **Workflows**. A run that publishes a snapshot updates the `cloud_cron` timestamp in Supabase's `anikoto_sync_control` table. The `summary` timestamp tracks the snapshot used on Home. [Managing Vercel schedules](https://vercel.com/docs/schedules/manage)

The workflow downloads the feed one page at a time, shares the site's Anikoto request limit, and publishes the refreshed snapshot only after every page passes validation. If a page fails, Home keeps the last complete snapshot. [Vercel Workflow](https://vercel.com/workflows)

Home also checks recent AniList airings for AniKoto availability after sending the page. Each deployment can start one check every two minutes, with up to four background requests in that window. Background requests yield when the shared window reaches 36 requests so episode opens can use the remaining capacity. Later Home visits can use the saved results, and visible count badges refresh within five minutes. On hosted installations, apply `202612140001_anikoto_background_slots.sql` before deploying these checks.

### Hosted episode previews

Hosted anime details render cached AniZip thumbnail URLs from Supabase. After sending the page, Afterlight checks whether that title needs a refresh and claims it for a background lookup. New titles and newer episode-count data can make a title eligible, subject to its cooldown. The daily schedule refreshes counts. Local mode fetches preview metadata on demand as before.

Apply pending Supabase migrations before deploying. To seed a new hosted catalog in bulk, set `CRON_SECRET` locally to the deployment's value and run the one-off command below. It starts a preview-only workflow that claims batches of up to 250 eligible titles. Its run ID appears in Workflows. A first pass can take over an hour. Previously saved thumbnail URLs remain usable during a refresh.

```powershell
node --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/backfill-episode-previews.mjs https://your-afterlight.example
```

To seed Supabase before the first scheduled run or publish a fresh local snapshot manually, set the Supabase variables locally and run `pnpm.cmd run publish:anikoto`. Run `pnpm.cmd run sync:anikoto` first if you need to build the SQLite snapshot. The publish command sends MAL IDs and Sub/Dub counts.

### Profile

Open **Profile** from the header to set your username, choose a bundled avatar, or update your password. Your username is also your profile name. It must be unique and use 3–30 letters, numbers, or underscores. Usernames are saved in lowercase. The migration preserves existing usernames and carries over former display names when they meet the rules and are unambiguous and available. Portraits come from AniList. [Hitagi Senjougahara](https://anilist.co/character/22037) · [Frieren](https://anilist.co/character/176754) · [Spike Spiegel](https://anilist.co/character/1) · [Satoru Gojo](https://anilist.co/character/127691)

## Add something to watch

- **Open film.** Use the **Open film** link in the footer to try *Big Buck Bunny*. The film, poster, and still are © 2008 Blender Foundation / www.bigbuckbunny.org. [Project and CC BY 3.0 license](https://peach.blender.org/about/), [poster](https://commons.wikimedia.org/wiki/File:Big_buck_bunny_poster_big.jpg), [still](https://commons.wikimedia.org/wiki/File:BBB-Bunny.png).
- **Public-domain anime.** Browse *Namakura Gatana* and *Taro's Train* from the catalog. Afterlight checks the two film files and their public-domain status through the Commons [Imageinfo API](https://www.mediawiki.org/wiki/API:Imageinfo). See the [Namakura Gatana film file](https://commons.wikimedia.org/wiki/File:Kouichi_Jun%27ichi_-_Namakura_Gatana_(1917)_-_4-minute_restored_version.webm) and [Taro's Train film file](https://commons.wikimedia.org/wiki/File:Tar%C3%B4-san_no_kisha_(1929).webm). Commons availability and file formats can vary.
- **Local files.** In **Settings → Local library**, enter an absolute folder path such as `D:\Anime`. Index a single-title directory using its AniList ID, or label folders in a mixed directory using `[anilist-101922]` and episodes using `E01`, `S01E01`, or `Episode 01`. Keep each AniList season in its own tagged folder. Open the anime details page to see its playable episodes.
- **Authorized streams.** In local mode, go to **Settings → Streaming sources** to add a source with its anime ID, episode number, and display name. Use a direct HLS, MP4, or WebM URL, or a YouTube video URL. Optional fields store language, subtitles, quality, and intro or outro ranges. For cross-origin HLS, the source must allow browser requests for the playlist, segments, and encryption keys. Use URLs that are authorized for your use and need no private headers or credentials.
- **Official publisher links.** Where available, title and episode pages include a **Watch on publisher sites** panel with links to official publisher pages. These links open on the publisher's site.
- **Official YouTube episodes.** To discover episodes automatically, enable YouTube Data API v3 in Google Cloud and set `AFTERLIGHT_YOUTUBE_API_KEY` on the Afterlight server. `AFTERLIGHT_YOUTUBE_REGION` defaults to `PH`. Afterlight checks AniList’s YouTube playlist links first, then looks for exact title matches in approved publisher channels. It checks the uploader, explicit episode number, duration, embedding permission, and region before offering playback. Enable the same settings in Vercel for hosted playback. [Google Cloud setup](https://developers.google.com/youtube/registering_an_application)
- **Automatic Anikoto lookup.** When Afterlight needs a new Anikoto match, it searches by title and confirms the MyAnimeList ID before using the provider's episodes. Coverage follows Anikoto's catalog. Available **Sub** and **Dub** source buttons appear beneath the player. Pressing Afterlight's play button for a MegaPlay source adds the episode to watch history. The history entry links back to the episode without a resume timestamp. [Anikoto API](https://anikotoapi.site/).

The catalog can describe a series even when there is no playable episode in your collection. Change playback preferences in **Settings**. Use **My library** to manage saved titles, favorites, and history.

## Architecture

| Location | Responsibility |
| --- | --- |
| `src/app` | App Router pages and endpoints for catalog, library, media, accounts, and scheduled sync |
| `src/components` | Catalog, library, settings, navigation, and playback UI |
| `src/server/catalog.ts` | AniList and Jikan adapters and the open film metadata |
| `src/server/catalog-request.ts` | Upstream throttling, timeouts, retry, and in-memory cache |
| `src/server/library`, `drizzle` | Drizzle schema, SQLite persistence, and migrations |
| `src/server/hosted`, `supabase/migrations` | Hosted authentication, Postgres persistence, and migrations |
| `src/server/providers` | Normalized provider interface, source selection, and local index |
| `src/lib/contracts.ts` | Shared, serializable frontend and backend contracts |

The catalog uses a bounded, expiring metadata cache. Jikan-only results use an internal ID of `1000000000 + MyAnimeList ID` to avoid colliding with AniList IDs. When AniList is unavailable, fallback details for a direct AniList URL require a known ID mapping from a recent AniList response.

Anikoto subbed and dubbed episode availability is stored as a daily snapshot downloaded from its paginated recent-anime feed. Set up a daily Windows Task Scheduler job (default 03:00 local time) from PowerShell in the project directory:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\register-anikoto-task.ps1
```

Choose another local time with `-DailyTime 'HH:mm'`. The task runs as your logged-in Windows user, uses the same `.env` and `.env.local` settings as the CLI, and skips overlapping runs. Remove it with `Unregister-ScheduledTask -TaskName 'Afterlight Anikoto Summary Sync'`. To seed or refresh counts immediately, run `pnpm.cmd run sync:anikoto`. Pass `--force` to bypass the 23-hour freshness window. The sync paces requests against a shared upstream limit and keeps the previous snapshot if any page fails or the catalog changes during pagination.

Home reads Sub and Dub counts from SQLite in local mode and from Supabase in hosted mode. A successful series lookup counts distinct episodes with validated Sub or Dub links and saves those counts separately under the MyAnimeList ID. Checked counts take priority on Home. If the feed counts change after a title was checked, the details page refreshes its episode list when opened. Watching can still use a recent cached list during a refresh. The expected episode total comes from the catalog.

The details and watch pages build their initial episode lists from saved counts and cached or configured sources. When those yield no episodes, the pages show the catalog’s known aired episodes with their sources unconfirmed. Provider checks run in the background and update the list as results arrive.

### Add a provider

Implement `VideoProvider` from `src/server/providers/types.ts` and register it in `src/server/providers/index.ts`. Providers identify matching anime, enumerate available episodes, resolve ordered sources, and report health. Return `Source` records from `src/lib/contracts.ts` with a stable ID, provider ID, label, URL, and media type. Quality, audio language, subtitles, and optional time segments use the same contract for every provider. Ranges are seconds from the start of the episode. Use an opaque same-origin URL for local media or an authorized browser-playable URL for remote media. Contain secrets in server-side configuration.

The built-in remote provider passes authorized URLs directly to the browser. The server never uses those URLs for HTTP requests. The local index runs in a worker and replaces its rows in one transaction. Local media ranges come from an opened file handle checked against the configured root. The Commons provider resolves public-domain Japanese animation files through Wikimedia Commons. The watch page streams available sources ahead of slower providers and loads episode availability separately. Set `AFTERLIGHT_PROVIDER_TIMINGS=1` to include timings for successful and empty provider lookups in server logs. Failed provider lookups are logged by default.

#### Community wrappers

Anivexa can supply extra episode sources for AniList titles alongside AniKoto. Set `AFTERLIGHT_ANIVEXA_ORIGIN` to your Anivexa HTTPS origin, such as `https://anivexa-clone.onrender.com`. In local mode you can also use a local Anivexa server at `http://127.0.0.1:4000`. Set `AFTERLIGHT_ANIVEXA_MEDIA_HOSTS` to the comma-separated exact hostnames of the authorized media it serves. `AFTERLIGHT_ANIVEXA_PROVIDERS` defaults to `reanime` and also accepts `animegg`.

Afterlight uses direct HLS, MP4, and WebM sources the browser can open without special request headers. To enable ReAnime’s FlixCloud player for streams that need it, add `flixcloud.cc` to `AFTERLIGHT_ANIVEXA_MEDIA_HOSTS`. The embedded player can record a watch-history entry when launched from Afterlight. It does not provide a resume position.

On the watch page, Afterlight loads AniKoto and the other initial sources first. Anivexa then gets a separate request with a 50-second timeout. Its sources appear in the picker as they arrive, and playback continues on the selected source.

Afterlight supports optional, server-configured Consumet-compatible and HiAnime v2-compatible services for authorized media. Supply each wrapper’s HTTPS origin and a JSON manifest that maps Afterlight anime IDs and episode numbers to wrapper episode IDs. For Consumet, also set the catalog used in `/anime/<catalog>/watch/<episode-id>`. HiAnime uses the wrapper’s default server and audio category.

Direct HTTPS HLS, MP4, and WebM URLs must use an exact hostname in the comma-separated `AFTERLIGHT_STREAM_HOSTS` list. The media host must allow playback from Afterlight’s origin. HiAnime responses with required request headers are skipped. See the [HiAnime streaming response](https://github.com/VoidX3D/hianime-api#readme).

Example local configuration for both adapters.

```dotenv
AFTERLIGHT_CONSUMET_ORIGIN=https://wrapper.example
AFTERLIGHT_CONSUMET_CATALOG=your-catalog
AFTERLIGHT_CONSUMET_EPISODES={"123":{"1":"your-known-episode-id"}}
AFTERLIGHT_HIANIME_ORIGIN=https://hianime-wrapper.example
AFTERLIGHT_HIANIME_EPISODES={"123":{"1":"provider-title?ep=456"}}
AFTERLIGHT_STREAM_HOSTS=media.example
```

For a Consumet deployment that exposes ReAnime's server listings, enable FlixCloud embeds with the following settings. Each mapped episode uses the ReAnime series slug followed by `/episode/` and the upstream episode number. This example maps Episode 1 of both parts of *86 EIGHTY-SIX*.

```dotenv
AFTERLIGHT_CONSUMET_ORIGIN=https://wrapper.example
AFTERLIGHT_CONSUMET_CATALOG=reanime
AFTERLIGHT_CONSUMET_REANIME_EMBEDS=1
AFTERLIGHT_CONSUMET_EPISODES={"116589":{"1":"86-eighty-six-3qq93f/episode/1"},"131586":{"1":"86-eighty-six-part-2-9g7f3d/episode/1"}}
AFTERLIGHT_STREAM_HOSTS=flixcloud.cc
```

Afterlight obtains player links from `/anime/reanime/servers/<series-slug>/episode/<number>` and uses its existing FlixCloud player. The picker shows the server names because the listing does not supply audio labels. Add the episode mappings you want to enable. Use an HTTPS wrapper origin for hosted Afterlight. In local mode, a wrapper bound to `127.0.0.1` can also use an HTTP origin such as `http://127.0.0.1:3001`.

For the private Consumet deployment, generate a new secret with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Set the same value as `CONSUMET_API_SECRET` in both the Consumet and Afterlight projects. Add it as a Secret runtime environment variable in Vercel, then redeploy both projects. For local testing, put it in Consumet's `.env` and Afterlight's `.env.local`. Afterlight sends it only to the configured Consumet origin as a bearer token.

### API

- `GET /api/catalog`, `/api/catalog/trending`, `/api/catalog/search`, `/api/catalog/{id}`
- `GET /api/availability?ids=1:1,97940:9253` for up to six AniList:MyAnimeList ID pairs (bare AniList IDs are also accepted)
- `GET` and `PUT /api/store/library`, `GET` and `DELETE /api/store/history`
- `GET /api/store/progress?animeId=…&episode=…`, `PUT /api/store/progress`
- `GET /api/store/library?tab=watchlist&page=1` for paginated library reads. Tabs include `watchlist`, `favorites`, and `history`. Use `status` to filter the watchlist and `pageSize` to set a size from 1 to 100.
- `GET /api/store/watch?animeId=…&episode=…&stream=1` returns newline-delimited JSON. The first message contains settings, progress, and sources ready within the initial lookup budget. While the lookup is pending, new playable sources can arrive before the final source list. The JSON watch endpoint also supports `includeEpisodes=0` and `deferAnivexa=1`.
- `GET /api/store/episodes?animeId=…`, `GET /api/store/sources?animeId=…&episode=…`. Add `provider=anivexa` to the sources request for the deferred sources and episode list.
- `GET` and `PUT /api/store/settings`, `GET /api/store/providers`
- In local mode, use `PUT` and `DELETE /api/store/providers` for custom sources, `POST /api/store/index` to scan files, and `GET /api/media/{opaqueId}` to play them.
- In hosted mode, `GET /api/profile` returns the avatar and account email. Use `PUT /api/profile` with a body such as `{ "avatarId": "hitagi" }` to change the avatar, or set `avatarId` to `null` to restore the default.
- The hosted `GET /api/cron/anikoto-summary` and `POST /api/admin/episode-preview-backfill` endpoints use the `CRON_SECRET` bearer token and return `202` with a `runId` when the respective workflows are queued.

Data writes require a same-origin request and use JSON for request bodies. Local storage endpoints check loopback, and hosted data endpoints require an authenticated account. Sign-in, password recovery, and account forms submit form data to their `/auth/` routes.

## Checks

```powershell
pnpm.cmd run typecheck
pnpm.cmd run lint
pnpm.cmd run build
pnpm.cmd test
```

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| PowerShell blocks `pnpm.ps1` | Run `pnpm.cmd` as shown above. |
| Database or `node:sqlite` error | Check `node --version` for Node.js 24 or later and rerun `pnpm.cmd run db:init`. Ensure the database directory is writable. |
| Empty or temporarily unavailable catalog | Check whether AniList and Jikan are reachable. Rate-limited requests recover after the upstream cooldown. |
| Indexed files do not appear | Check the AniList ID and episode pattern. Review unmatched file names in Settings and re-index after changes. |
| Video fails to play | Confirm the browser supports its codecs. H.264 video with AAC audio in MP4 is a broadly supported local format. Also check whether a stream URL expired or its server blocks cross-origin playback. |
| Progress appears stale | Allow a few seconds for automatic saving, or pause before closing the page. Check that SQLite is writable in local mode or that you're signed in to the expected Supabase account in hosted mode. MegaPlay can record an episode in history without a resume timestamp. |
