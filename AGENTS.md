# Development conventions

- Run on Node.js 24 LTS with the pnpm version pinned in `package.json`. Use `pnpm.cmd` in Windows PowerShell if script execution is disabled.
- Keep Next.js App Router entry points thin. Place server-only metadata, database, and provider code under `src/server`. Share serializable contracts from `src/lib/contracts.ts`.
- Keep all runtime data in SQLite and authorized video sources separate from catalog metadata. Use real AniList and Jikan data and explicit empty and error states.
- Bind development and production to loopback. Validate API inputs, check local file containment, and never forward browser-provided URLs from the server.
- Verify each integrated phase with `pnpm run typecheck`, `pnpm run lint`, and relevant functional checks. Run `pnpm run build` before release.
- Follow the workspace delegation policy. Use isolated ownership for independent subtasks and integrate and verify from the primary agent.

## Implementation plan

1. Establish dependencies, shared contracts, styling tokens, and the layout conventions for the Windows-hosted app.
2. Implement catalog adapters and browsing pages alongside durable storage, provider routes, and media indexing.
3. Connect playback and settings to the provider API. Add library views, progress persistence, and source recovery.
4. Verify the integrated site with real metadata, temporary local fixtures, production compilation, and browser checks where available. Document Windows setup and provider integration.
