# Afterlight

Afterlight is an anime catalog and video library. AniList supplies catalog metadata, with Jikan as a fallback. The local app binds to `127.0.0.1` and uses SQLite for your library, history, preferences, and media mappings. Hosted mode uses Supabase for invite-only accounts and shared episode counts.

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

## Hosted preview on Vercel

1. Create a Supabase project. From the repository root, use the pinned CLI to apply the migrations and record their history. The migration policies make each account's library, progress, and preferences private.

   ```powershell
   pnpm.cmd supabase login
   pnpm.cmd supabase link --project-ref YOUR_PROJECT_REF
   pnpm.cmd supabase migration list --remote
   pnpm.cmd supabase db push --remote --dry-run
   pnpm.cmd supabase db push --remote
   ```

2. Import the repository into a personal Vercel project using the Next.js preset and Node.js 24. Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and the server-only `SUPABASE_SECRET_KEY` for the environment you deploy. Vercel automatically selects hosted mode. To test hosted mode on a PC, set `AFTERLIGHT_MODE=hosted` and the same Supabase variables in `.env.local`.
3. In Supabase Authentication, keep email sign-in enabled, disable public sign-ups, and add the invited email addresses as confirmed users under **Users**. Use the **Magic Link** template with `{{ .ConfirmationURL }}`. Set **Site URL** to the deployed origin and add its `/auth/callback` URL to **Redirect URLs**. Add the local callback URL if you're testing on a PC. Open the link in the same browser that requested it. Supabase's default mail service only delivers to project team addresses, so configure custom SMTP before inviting friends. [Passwordless sign-in](https://supabase.com/docs/guides/auth/auth-email-passwordless) · [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
4. With the Supabase variables set locally, run `pnpm.cmd run publish:anikoto` to copy the latest SQLite episode-count snapshot to Supabase. If there is no snapshot yet, run `pnpm.cmd run sync:anikoto` first. The publish command sends MAL IDs and Sub/Dub counts.

The hosted preview starts with empty personal libraries and uses the built-in web providers. Local media folders and manually configured sources are available in local mode. The daily Windows task continues to update SQLite. Run the publish command to refresh the hosted snapshot during a preview.

### Daily hosted episode-count sync

1. Apply the latest migration with `pnpm.cmd supabase db push --remote`. The cron migration adds a lease so duplicate deliveries cannot overlap or publish a partial snapshot.
2. In Vercel, set `CRON_SECRET` in the **Production** environment along with the Supabase variables above. Generate a random value locally with the following command and paste it directly into Vercel.

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

3. Deploy the Git commit containing `vercel.json` to **Production**. Vercel registers `/api/cron/anikoto-summary` at `0 19 * * *` UTC, which is 3:00 a.m. Asia/Manila. On Hobby it can start any time in the scheduled hour. The schedule applies to Production. [Vercel cron configuration](https://vercel.com/docs/schedules/cron-jobs) · [Hobby timing](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing)
4. Open the project's **Cron Jobs** page in Vercel and use **Run** to test. The endpoint returns a workflow run ID when queued. Check the resulting run in **Workflows**. Once it finishes, `anikoto_sync_control` in Supabase will have a fresh `cloud_cron` timestamp. The `summary` timestamp tracks the snapshot used on Home. [Running and monitoring Vercel cron jobs](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs)

The workflow downloads the feed one page at a time, shares the site's Anikoto request limit, and publishes the refreshed snapshot only after every page passes validation. If a page fails, Home keeps the last complete snapshot. [Vercel Workflow](https://vercel.com/workflows)

Signed-in users can open **Profile** from the header to set a display name and choose a bundled avatar. Supabase saves the name and avatar ID in the user's account metadata. Portraits come from AniList. [Hitagi Senjougahara](https://anilist.co/character/22037) · [Frieren](https://anilist.co/character/176754) · [Spike Spiegel](https://anilist.co/character/1) · [Satoru Gojo](https://anilist.co/character/127691)

## Add something to watch

- **Open film.** Use the **Open film** link in the footer to try *Big Buck Bunny*. The film, poster, and still are © 2008 Blender Foundation / www.bigbuckbunny.org. [Project and CC BY 3.0 license](https://peach.blender.org/about/), [poster](https://commons.wikimedia.org/wiki/File:Big_buck_bunny_poster_big.jpg), [still](https://commons.wikimedia.org/wiki/File:BBB-Bunny.png).
- **Public-domain anime.** Browse *Namakura Gatana* and *Taro's Train* from the catalog. Afterlight checks the two film files and their public-domain status through the Commons [Imageinfo API](https://www.mediawiki.org/wiki/API:Imageinfo). See the [Namakura Gatana film file](https://commons.wikimedia.org/wiki/File:Kouichi_Jun%27ichi_-_Namakura_Gatana_(1917)_-_4-minute_restored_version.webm) and [Taro's Train film file](https://commons.wikimedia.org/wiki/File:Tar%C3%B4-san_no_kisha_(1929).webm). Commons availability and file formats can vary.
- **Local files.** In **Settings → Local media**, enter an absolute folder path such as `D:\Anime`. Index a single-title directory using its AniList ID, or label folders in a mixed directory using `[anilist-101922]` and episodes using `E01`, `S01E01`, or `Episode 01`. Keep each AniList season in its own tagged folder. Open the anime details page to see its playable episodes.
- **Authorized streams.** In **Settings → Streaming sources**, enter the anime ID, episode number, and direct HLS or MP4 URL. Optional fields store language, subtitles, quality, and intro or outro ranges. For cross-origin HLS, the source must allow browser requests for the playlist, segments, and encryption keys. Use URLs that are authorized for your use and need no private headers or credentials.
- **Official full episodes.** Open a supported title from the catalog and pick an episode to find licensed uploads. For example, the episode at [Muse Philippines on YouTube](https://www.youtube.com/watch?v=3wZaEo85M_g) plays in the native YouTube player. Playback is free and does not need an API key. YouTube may show publisher ads, and availability can vary by region.
- **Automatic Anikoto lookup.** When you open a title, Afterlight searches Anikoto by title and confirms the matching MyAnimeList ID before listing the provider’s episodes. Coverage follows Anikoto’s catalog. Anikoto sources use MegaPlay inside the watch page, with available subbed and dubbed streams in the **Source** menu. Pressing Afterlight’s play button adds the episode to watch history. MegaPlay controls playback, so the history entry links back to the episode without a resume timestamp. [Anikoto API](https://anikotoapi.site/).

The catalog can describe a series even when there is no playable episode in your collection. Change playback preferences in **Settings**. Use **My library** to manage saved titles, favorites, and history.

## Architecture

| Location | Responsibility |
| --- | --- |
| `src/app` | App Router pages and catalog, library, index, and media endpoints |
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

Home reads Sub and Dub counts from SQLite. A successful series lookup counts distinct episodes with validated Sub or Dub links and saves those counts separately under the MyAnimeList ID. Checked counts take priority on Home. If the feed counts change after a title was checked, the details page refreshes its episode list when opened. Watching can still use a recent cached list during a refresh. The expected episode total comes from the catalog.

### Add a provider

Implement `VideoProvider` from `src/server/providers/types.ts` and register it in `src/server/providers/index.ts`. Providers identify matching anime, enumerate available episodes, resolve ordered sources, and report health. Return `Source` records from `src/lib/contracts.ts` with a stable ID, provider ID, label, URL, and media type. Quality, audio language, subtitles, and optional time segments use the same contract for every provider. Ranges are seconds from the start of the episode. Use an opaque same-origin URL for local media or an authorized browser-playable URL for remote media. Contain secrets in server-side configuration.

The built-in remote provider passes authorized URLs directly to the browser. The server never uses those URLs for HTTP requests. The local provider limits reads to indexed files within the currently configured root and rechecks real paths before serving ranges. The Commons provider resolves public-domain Japanese animation files through Wikimedia Commons. At most five selectable sources are returned for an episode. Keep the app bound to loopback.

### API

- `GET /api/catalog`, `/api/catalog/trending`, `/api/catalog/search`, `/api/catalog/{id}`
- `GET /api/availability?ids=1:1,97940:9253` for up to six AniList:MyAnimeList ID pairs (bare AniList IDs are also accepted)
- `GET` and `PUT /api/store/library`, `GET` and `DELETE /api/store/history`
- `GET /api/store/progress?animeId=…&episode=…`, `PUT /api/store/progress`
- `GET /api/store/watch?animeId=…&episode=…` for the watch page payload
- `GET /api/store/episodes?animeId=…`, `GET /api/store/sources?animeId=…&episode=…`
- `GET` and `PUT /api/store/settings`, `GET`, `PUT`, and `DELETE /api/store/providers`
- `POST /api/store/index`, `GET /api/media/{opaqueId}`

Writes require a same-origin request. Local mode checks loopback, and hosted mode requires an authenticated account. Send JSON for requests with a body.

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
| Progress appears stale | Confirm SQLite is writable and allow a few seconds for automatic saving, or pause before closing the page. |
