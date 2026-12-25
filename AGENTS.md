<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Architecture

- Keep sportsbook, ESPN, weather, and odds-provider calls in `src/lib/*.server.ts` behind `scraperFetch`; browser code uses server functions so provider access and optional credentials stay server-side.
- Keep the optional Cloudflare relay self-contained in `relay-worker/`; direct provider access is the default and relay secrets activate it only when needed.
- Keep the parlay rules engine authoritative: optional AI review uses server-only Lovable → OpenRouter routing, a durable fixed daily allowance, and validated real candidate IDs; fall back to the credit-free engine to prevent fabricated legs and runaway spend.

- Parlay relaxation softens only historical hit-rate preferences and preserves explicit exclusions and distinct-leg safeguards; never fabricate markets to meet a requested count.
- Live parlay prices are fair probability-derived estimates, labeled separately from sportsbook quotes; unknown score or clock data must not be treated as zero.

- The daily parlay board uses pure deterministic recipes and a credential-protected Lovable Cloud candidate cache; refresh leases bound provider requests across visitors, and custom filters never call AI.

- Preserve generated daily cards as immutable date/filter-keyed Lovable Cloud snapshots; protect tracking-cache writes with the board secret and refresh leases so game starts never erase slips and visitors share provider updates.
