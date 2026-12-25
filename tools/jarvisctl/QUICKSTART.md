# jarvisctl — QUICKSTART

All commands run from the repo root with `bun tools/jarvisctl/jarvisctl.ts <command>`,
or from this directory as `bun jarvisctl.ts <command>`.

## 1. See what is in the registry

```sh
bun tools/jarvisctl/jarvisctl.ts list
bun tools/jarvisctl/jarvisctl.ts list --category devops
bun tools/jarvisctl/jarvisctl.ts list --json | jq '.count'      # -> 79
```

## 2. Find a CLI

```sh
bun tools/jarvisctl/jarvisctl.ts search obsidian
bun tools/jarvisctl/jarvisctl.ts search knowledge --json | jq '.results[].name'
```

## 3. Inspect one entry

```sh
bun tools/jarvisctl/jarvisctl.ts info obsidian
bun tools/jarvisctl/jarvisctl.ts info obsidian --json | jq '.skill'
```

## 4. Get the SKILL.md path

```sh
bun tools/jarvisctl/jarvisctl.ts skill obsidian
bun tools/jarvisctl/jarvisctl.ts skill obsidian --json
# -> {"name":"obsidian","path":".../skills/cli-anything-obsidian/SKILL.md","exists":true,"kind":"file"}
```

## 5. Preview, then run an install

```sh
bun tools/jarvisctl/jarvisctl.ts install obsidian --dry-run
# install_cmd: pip install git+https://github.com/HKUDS/CLI-Anything.git#subdirectory=obsidian/agent-harness
# would run:   cmd /c pip install git+https://github.com/HKUDS/CLI-Anything.git#subdirectory=obsidian/agent-harness
# nothing executed (--dry-run).

bun tools/jarvisctl/jarvisctl.ts install obsidian --dry-run --json   # machine-readable preview
bun tools/jarvisctl/jarvisctl.ts install obsidian                    # actually runs it; JSON on stdout
```

## 6. Check the environment

```sh
bun tools/jarvisctl/jarvisctl.ts doctor
bun tools/jarvisctl/jarvisctl.ts doctor --json | jq '.registry'
```

## 7. Machine-readable command catalog

```sh
bun tools/jarvisctl/jarvisctl.ts help --json | jq '.commands[].name'
```

## Point it at a different checkout

```sh
# PowerShell
$env:CLI_ANYTHING_DIR = 'D:\clones\CLI-Anything'
bun tools/jarvisctl/jarvisctl.ts doctor

# sh
export CLI_ANYTHING_DIR=~/clones/CLI-Anything
bun tools/jarvisctl/jarvisctl.ts doctor
```
