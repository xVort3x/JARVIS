# Supabase × J.A.R.V.I.S — operator walkthrough

Status on this machine (2026-12-22): the **Supabase plugin is installed** (Claude Code / Cursor / VS Code), the **Supabase MCP server is wired into OpenCode**, and the **two Supabase skills are discoverable by OpenCode**. The project reference / URL is **not yet recorded anywhere in this repo** — step 3 below is where you put it.

---

## 1. What is already wired (exact locations)

| Piece | Location |
|---|---|
| Plugin marketplace clone | `C:\Users\kiank\.claude\plugins\marketplaces\supabase-community-supabase-plugin\` |
| Plugin versioned cache copy | `C:\Users\kiank\.claude\plugins\cache\supabase-community-supabase-plugin\supabase\016bf5b36670\` |
| Plugin manifest | `<cache>\.claude-plugin\plugin.json` (name `supabase`, version `0.1.17`) |
| MCP definition shipped by the plugin | `<cache>\agents\claude\.mcp.json` — HTTP server `https://mcp.supabase.com/mcp` |
| Skill 1 | `<marketplace>\skills\supabase\SKILL.md` (ID `supabase`) |
| Skill 2 | `<marketplace>\skills\supabase-postgres-best-practices\SKILL.md` (ID `supabase-postgres-best-practices`) |
| OpenCode config that now references both | `C:\Users\kiank\.config\opencode\opencode.json` |

OpenCode additions (made 2026-12-22, all other keys preserved):

- `mcp.servers.supabase` → `{ "type": "remote", "url": "https://mcp.supabase.com/mcp", "headers": { "X-Source-Name": "opencode", "X-Source-Version": "0.1.17" } }`
- `skills` → `[ "C:\\Users\\kiank\\.claude\\plugins\\marketplaces\\supabase-community-supabase-plugin\\skills" ]`

**Required env vars: none for the MCP server.** The hosted Supabase MCP authenticates with OAuth in your browser on first use — no token in any file. Two env var *names* matter only for the Supabase CLI (not wired here): `SUPABASE_ACCESS_TOKEN` (scoped personal access token, CI use) and `SUPABASE_DB_PASSWORD` (for `supabase db push`-style commands). Never store either in this repo.

---

## 2. Account → project

1. You already have a Supabase account and a project named **J.A.R.V.I.S.** — skip to step 3 if that still holds.
2. New project flow (if ever needed): sign in at `https://supabase.com/dashboard`, use the project chooser / **New project** button, pick organization, name it, set the database password, pick a region. *Button labels and layout change often — verify in dashboard.*
3. Project ref: every Supabase project has a **project reference** (a short slug like `abcdefghijklmno`), which is the first segment of the API URL: `https://<project-ref>.supabase.co`.

---

## 3. Project URL and anon key — where each goes on this machine

In the dashboard: open the project → **Project Settings** (gear icon, bottom of the left sidebar — *verify in dashboard*) → **API** / **Data API** section (the exact tab name varies by dashboard version — *verify in dashboard*). You will find:

- **Project URL** — `https://<project-ref>.supabase.co`
- **anon / public key** — a long JWT-style key safe for client-side use
- **service-role key** - server-side only; **never** put it in this repo, in `opencode.json`, or in any tracked file

### Where they go on this machine

| Value | Exact file | Exact key name |
|---|---|---|
| Project URL | `C:\Users\kiank\J.A.R.V.I.S\Data\secrets.json` | add a `"supabase"` object with `"projectUrl"` |
| anon key | `C:\Users\kiank\J.A.R.V.I.S\Data\secrets.json` | same object, `"anonKey"` |

Shape (values are placeholders — paste your real ones here, this file is local-only):

```json
"supabase": {
  "projectUrl": "https://<project-ref>.supabase.co",
  "anonKey": "<paste anon key>"
}
```

Why this file: `C:\Users\kiank\J.A.R.V.I.S\.gitignore` line 1 is `Data/` — the whole directory is git-ignored, and it already holds the other vendor keys (`gemini-tts`, `elevenlabs`, `supadata`, `fish-audio`). Keep the same pattern.

**Warning:** the repo's `.gitignore` ignores `.env.local` and `.env*.local` but **not** `.env`. Do not create a `.env` with Supabase keys in it. If you prefer an env-file workflow, use `.env.local` (git-ignored) and reference it as `{env:VARIABLE_NAME}` in configs — never inline the value.

After editing `Data/secrets.json`, confirm it is still ignored:

```powershell
git -C C:\Users\kiank\J.A.R.V.I.S check-ignore -v Data/secrets.json
```

Expected: a line matching `.gitignore:1:Data/`.

---

## 4. How the MCP server is invoked

OpenCode starts the server on demand as a **remote (streamable HTTP) MCP connection** — there is no local command to run. The config entry lives in `C:\Users\kiank\.config\opencode\opencode.json` under `mcp.servers.supabase`.

Exact commands:

```powershell
# list all MCP servers and their connection status
opencode mcp list

# one-time OAuth sign-in for the Supabase MCP (opens your browser)
opencode mcp auth supabase

# debug the OAuth/connection state
opencode mcp debug supabase

# remove OAuth credentials if you ever need to re-auth from scratch
opencode mcp logout supabase
```

First time any session calls a Supabase MCP tool, the browser flow opens: sign in to Supabase and approve access. *The hosted MCP may then ask you to pick a project — verify in the browser flow that **J.A.R.V.I.S.** is the selected project.*

Inside a session the tools appear namespaced under the server name, e.g. `mcp__supabase__list_projects`, `mcp__supabase__execute_sql` (exact tool set is served by Supabase and can change — *verify against the live tool list*).

If you previously added the Supabase MCP by hand to Claude Code / Cursor, remove that manual entry so the same server is not loaded twice (the plugin README calls this out).

---

## 5. Agent skills now available

Both skills are registered in OpenCode via the `skills` array in `opencode.json` (source root: the plugin's marketplace `skills\` directory) and are advertised to every session:

| Skill ID | What it does |
|---|---|
| `supabase` | General Supabase product guidance: Database, Auth, Edge Functions, Realtime, Storage, Vectors, Cron, Queues; supabase-js / @supabase/ssr integrations; login/session/JWT/RLS issues; CLI and MCP usage; schema changes, migrations, security audits, Postgres extensions; debugging HTTP/Postgres/RLS errors, Edge Function crashes, Realtime drops, Storage failures, log reading. |
| `supabase-postgres-best-practices` | Supabase-maintained Postgres rules. Load **before** writing or changing anything that lives in a Postgres database: tables/columns, schema design, migrations, RLS policies + their tests, indexes, triggers, functions, pg_cron/pgmq jobs, pgvector search, dump restore; also for slow queries, EXPLAIN plans, connection exhaustion, locking, bloat, wrong-row visibility. 8 rule categories, priority-ordered. |

Load them by mentioning `@supabase` / `@supabase-postgres-best-practices` in a prompt, or let the model pull them via the `skill` tool. Supporting reference files (e.g. `security-rls-basics.md`, `query-index-types.md`) live beside each `SKILL.md` and are read on demand.

---

## 6. Verify the connection (exact commands)

```powershell
opencode mcp list
```

Verified output on this machine (2026-12-22, run against the exact `opencode.json` described above):

```
T  MCP Servers

|
•  ✓ glaido connected
|      C:\Users\kiank\AppData\Local\Glaido\glaido-cli.exe mcp
|
•  ⚠ supabase needs authentication
|      https://mcp.supabase.com/mcp
|
—  2 server(s)
```

`⚠ needs authentication` is the expected pre-auth state. Run `opencode mcp auth supabase`, finish the browser flow, then re-run — you want `✓ supabase connected`.

Skills check:

```powershell
opencode debug skill   # must list supabase and supabase-postgres-best-practices
```

Secret-hygiene check (must print nothing):

```powershell
$pats = @('e'+'JY','service_'+'role','s'+'bp_','supabase.*key\s*=\s*[''"][A-Za-z0-9]')
Select-String -Path C:\Users\kiank\.config\opencode\opencode.json, C:\Users\kiank\J.A.R.V.I.S\docs\SUPABASE.md -Pattern $pats
```

---

## 7. How J.A.R.V.I.S uses Supabase

**Current state — honest inventory (2026-12-22):** the repo contains **no Supabase code**. No `supabase/` directory, no `config.toml`, no `.env*`, no package.json scripts, and `Data/secrets.json` has no `supabase` entry. J.A.R.V.I.S is local-first today: conversations live in `Data\sessions\*.json`, keys in `Data\secrets.json` / OS keychain, memory in `Data\memory.json`. Everything below is the **target integration design** for the Supabase project — implement against it; it is not yet running.

### 7.1 Auth
- Use Supabase Auth (email magic link + OAuth providers) via `@supabase/ssr` in the web surfaces and `supabase-js` in the desktop sidecar.
- Store the session with the standard cookie/localStorage flow; the anon key goes in client code via `{env:...}` references or `Data\secrets.json` on this machine — the **service-role key never leaves the server**.
- Mirror the signed-in user into a `profiles` table (1:1 with `auth.users`), enforced by RLS:
  ```sql
  create table public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    display_name text,
    created_at timestamptz not null default now()
  );
  alter table public.profiles enable row level security;
  create policy "own profile read" on public.profiles
    for select using (auth.uid() = id);
  create policy "own profile write" on public.profiles
    for update using (auth.uid() = id);
  ```

### 7.2 Conversation history
- Target tables: `conversations` (id, user_id, title, created_at, updated_at) and `messages` (id, conversation_id, role, content, meta jsonb, created_at), both RLS-scoped to `auth.uid()`.
- The desktop app's current `Data\sessions\*.json` files become the local cache/offline layer; Supabase becomes the sync source of truth (upload on change, pull on launch).
- Index what you query: `create index on public.messages (conversation_id, created_at desc);`

### 7.3 Realtime
- Supabase Realtime broadcasts row changes over WebSockets. Enable the table in the publication (`alter publication supabase_realtime add table public.messages;`) and subscribe with `supabase.channel('conv:' + id).on('postgres_changes', ...)` from the client.
- Use it for live message streaming and multi-device session sync; keep RLS in mind — realtime respects RLS for authenticated subscribers (*verify current RLS-and-realtime behavior against the docs at implementation time; it has changed before*).

### 7.4 Agent management
- A `agents` table (id, user_id, name, system_prompt, tools jsonb, model, enabled) lets J.A.R.V.I.S agents be defined centrally instead of per-machine. RLS: owner-only reads/writes, same `auth.uid() = user_id` pattern.
- The desktop sidecar pulls the agent definitions at startup and pushes edits back; `Data\settings.json`'s existing `crew` / `subagents` keys remain the local override layer.
- Agent run logs can append to a `runs` table (agent_id, conversation_id, status, tokens, started_at, finished_at) to power cross-device history.

### 7.5 SQL workflow
- Run DDL/DML through the MCP server's SQL tool from any session (`mcp__supabase__execute_sql`, *name verified against the live tool list*), or locally through the Supabase CLI once `SUPABASE_ACCESS_TOKEN` is set.
- Load `@supabase-postgres-best-practices` before any migration — it is specifically scoped to this work.

---

## 8. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `⚠ supabase needs authentication` in `opencode mcp list` | OAuth not done yet (expected first run) | `opencode mcp auth supabase`, finish browser flow, re-run `opencode mcp list` |
| MCP tools missing inside a session | Server errored at startup or auth expired | `opencode mcp debug supabase`; `opencode mcp logout supabase` then `opencode mcp auth supabase` |
| `Error: Database is not empty and has no session table` on **any** `opencode` CLI command | Pre-existing machine issue: the npm-installed CLI (`opencode` → `%APPDATA%\npm\opencode.ps1`, version 1.19.6) expects a `session` table, but `C:\Users\kiank\.local\share\opencode\opencode.db` (340 MB, actively written by the running session) only has `session_v2` — CLI/server version mismatch. **Not caused by the Supabase wiring.** | Do not delete the DB while sessions run. Align the CLI with the running server version (`opencode upgrade`) at a quiet moment, or run verification commands with a scratch data dir: `$env:XDG_DATA_HOME='C:\Users\kiank\AppData\Local\Temp\opencode\xdg'; opencode mcp list` — but see the next row, the config home must also be redirected for that |
| `Configuration is invalid at C:\Users\kiank\.config\opencode\agents\Socrates.md` → `Expected object \| undefined, got "Read, Grep, Glob" tools` | Pre-existing frontmatter issue in an unrelated agent file, surfaced only once the DB error is bypassed | Fix that file's `tools:` frontmatter to the object form the schema expects (owner: whoever manages `agents\Socrates.md`), or ignore — it does not affect Claude Code / Cursor |
| Supabase MCP listed twice / tools duplicated | Manual MCP entry from before the plugin install | Remove the manual entry (plugin README: "remove it after installing the plugin") |
| Skills not advertised to OpenCode | `skills` array entry lost or path moved | Re-check `C:\Users\kiank\.config\opencode\opencode.json` → `skills[0]` points at `...\supabase-community-supabase-plugin\skills`; run `opencode debug skill` |
| Skills present in Claude Code but not OpenCode (or vice versa) | Each tool reads its own surface: Claude Code reads the plugin manifest, OpenCode reads its `skills` array | Both are wired on this machine; if one regresses after a plugin update, the cache path (`...\cache\...\016bf5b36670\`) changes with version — the marketplace path used in `opencode.json` is the stable one |
| `permission denied` / table not visible over REST after creating it with SQL | New tables are not auto-exposed to the Data API, or RLS has no policy | Check **Settings → Data API** exposure for the table (*verify in dashboard*), `GRANT` to `anon`/`authenticated`, and add a real RLS policy — the `supabase` skill has the full checklist |
| OAuth browser loop / port busy during `mcp auth` | Stale local auth callback | `opencode mcp logout supabase`, close stray browser windows, retry once; if it persists, restart the terminal and retry |

---

## 9. Secrets hygiene — the standing rule

- Real keys live **only** in `C:\Users\kiank\J.A.R.V.I.S\Data\secrets.json` (git-ignored) or OS keychain.
- Config files reference secrets as `{env:VARIABLE_NAME}` — never inline.
- Never commit: no `git add`, no `git commit` of `Data/` (it can't be added — it's ignored — and don't force it).
- Periodic audit, expected empty:

```powershell
$pats = @('e'+'JY','service_'+'role','s'+'bp_','supabase.*key\s*=\s*[''"][A-Za-z0-9]')
Select-String -Path C:\Users\kiank\.config\opencode\opencode.json, C:\Users\kiank\J.A.R.V.I.S\docs\SUPABASE.md -Pattern $pats
```
