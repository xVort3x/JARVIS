# jarvisctl

Read the [CLI-Anything](https://github.com/HKUDS/CLI-Anything) integration registry from the
J.A.R.V.I.S repo: list what exists, search it, inspect one entry, resolve its SKILL.md, run its
install command, and check the environment.

## Why it exists

The J.A.R.V.I.S app needs a deterministic, scriptable window onto the CLI-Anything registry
(`registry.json`, 79 entries at the time of the vendored snapshot). Piping `cat registry.json |
jq` works until you need local app-dir presence, a resolved SKILL.md path, a dry-run of an
install command, or a runtime check — which is exactly what the app and its agents ask for.
`jarvisctl` wraps those answers behind one contract.

**Philosophy:** deterministic and composable (same registry in, same bytes out), clean (one
responsibility), documented (every command appears in `--help` with real examples), testable
(exit codes are part of the contract). JSON output pipes to `jq` and `grep`; plain output is
one line per record.

## Requirements

- [Bun](https://bun.sh) ≥ 1.1 (`bun --version`)
- Optional: Node, reported by `jarvisctl doctor`

## Run

```sh
bun tools/jarvisctl/jarvisctl.ts --help
bun tools/jarvisctl/jarvisctl.ts --version
```

## Commands

| Command | What it does |
|---|---|
| `jarvisctl list [--category <name>] [--json]` | Every registry CLI, one line each (or a JSON object with `count` + `clis`). |
| `jarvisctl search <query> [--json]` | Case-insensitive substring match over `name`, `display_name`, `description`, `category`; falls back to subsequence fuzziness (queries ≥ 4 chars) when nothing matches. Ranked name-first. |
| `jarvisctl info <name> [--json]` | Full registry record plus the resolved local app dir and the absolute SKILL.md path (both reported `exists`/`missing`). |
| `jarvisctl skill <name> [--json]` | Prints the absolute path to the CLI's SKILL.md. JSON adds `path`, `exists`, `kind` (`file` / `url` / `missing`). |
| `jarvisctl install <name> [--dry-run] [--json]` | Prints `install_cmd`. `--dry-run` prints exactly what would run and executes nothing. Without it, runs `cmd /c <install_cmd>` (Bun-spawned, cwd = the checkout) and emits `{name, exitCode, ok, output, installCmd}` on stdout while the child's output streams to stderr. |
| `jarvisctl doctor [--json]` | bun/node availability, registry path resolution (with every candidate tried), entry/category counts, local app-dir and SKILL.md presence. |
| `jarvisctl help [--json]` | This help, or the full machine-readable command catalog with `--json`. |

Global flags: `--json`, `--help, -h`, `--version, -v`; `--category <name>` (list),
`--dry-run` (install).

## Output contract

- **stdout** — results; JSON when `--json` is passed (valid JSON, pipes to `jq`).
- **stderr** — errors and progress (install streams the child process here).
- **exit 0** — success. **exit 1** — error, with a message saying what failed and how to fix it.
  Unknown commands exit 1. A `search` with zero matches still exits 0 (an empty result is a
  successful query); a `list --category` matching nothing exits 1 (that is a bad filter).

## Registry resolution (first hit wins)

1. `CLI_ANYTHING_DIR` — process env first, then the canonical `~/.claude/.env`.
2. `<system temp>/opencode/CLI-Anything` — the local CLI-Anything clone.
3. `registry.json` — the vendored snapshot next to `jarvisctl.ts`.

`jarvisctl doctor` prints all three candidates and which one was chosen. When the snapshot is
in use, local app-dir / SKILL.md checks are reported against the snapshot directory and will
read as missing — set `CLI_ANYTHING_DIR` to a real checkout for those answers.

### Refreshing the snapshot

The vendored `registry.json` is a **snapshot**, not a live copy. It exists so the CLI keeps
working after a temp-directory cleanup. To refresh it from a CLI-Anything clone:

```powershell
# PowerShell
Copy-Item C:\path\to\CLI-Anything\registry.json tools\jarvisctl\registry.json -Force
```

```sh
# sh
cp /path/to/CLI-Anything/registry.json tools/jarvisctl/registry.json
```

Then confirm the count: `bun tools/jarvisctl/jarvisctl.ts doctor`.

## Development

```sh
cd tools/jarvisctl
bun install                # dev deps only: typescript + @types/bun (no runtime deps)
bunx tsc --noEmit -p tsconfig.json   # strict typecheck, must exit 0
bun ~/.config/opencode/skills/CreateCLI/Tools/CheckCli.ts . \
  --json-args "list --json" --json-args "info obsidian --json" --json-args "help --json"
```

## Notes

- `install` executes the registry's `install_cmd` through the platform shell — that is what it
  is for. Use `--dry-run` first; on any failure it reports `ok: false` and exits 1 without
  claiming success.
- No secrets: this directory ships `.env.example` only. `CLI_ANYTHING_DIR` is a path, not a key.
- Tier 1 by design: manual argv parsing, zero runtime dependencies, one source file in four
  sections (configuration, command functions, help documentation, main entry point).
