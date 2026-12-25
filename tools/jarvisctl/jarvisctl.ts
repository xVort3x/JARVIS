#!/usr/bin/env bun
// language: TypeScript, file: jarvisctl.ts, runtime: Bun, target: Windows/macOS/Linux — J.A.R.V.I.S tools/jarvisctl.
// Tier 1: manual process.argv parsing, zero runtime dependencies.
// Contract: results on stdout (JSON with --json), errors on stderr, exit 0 success / 1 error.

import { existsSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { TextDecoder } from 'node:util';

// ============================================================================
// Configuration
// ============================================================================

interface Contributor {
  name: string;
  url: string | null;
}

/** One entry of CLI-Anything's registry.json `clis` array (nullable fields are nullable upstream). */
interface RegistryCli {
  name: string;
  display_name: string;
  version: string;
  description: string;
  requires: string | null;
  homepage: string;
  source_url?: string | null;
  install_cmd: string;
  entry_point: string;
  skill_md: string | null;
  category: string;
  contributors?: Contributor[] | null;
}

interface RegistryMeta {
  repo: string;
  description: string;
  updated: string;
}

interface RegistryFile {
  meta: RegistryMeta;
  clis: RegistryCli[];
}

type RegistrySource = 'env' | 'temp-clone' | 'vendored-snapshot' | 'none';

interface RegistryCandidate {
  source: Exclude<RegistrySource, 'none'>;
  label: string;
  registryPath: string;
  exists: boolean;
}

interface Resolution {
  registryPath: string | null;
  registryDir: string | null;
  source: RegistrySource;
  candidates: RegistryCandidate[];
}

interface Config {
  registry: Resolution;
  envDir: string | null;
}

type SkillKind = 'file' | 'url' | 'missing';

interface SkillResolution {
  path: string | null;
  exists: boolean;
  kind: SkillKind;
}

const DEFAULTS = {
  tempCloneDir: join(tmpdir(), 'opencode', 'CLI-Anything'),
  envVar: 'CLI_ANYTHING_DIR',
  canonicalEnvFile: join(homedir(), '.claude', '.env'),
} as const;

function readVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(import.meta.dir, 'package.json'), 'utf-8')) as { version?: unknown };
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const VERSION = readVersion();

/** Read one KEY=value line from the canonical ~/.claude/.env. Slices past the first '=' only —
 *  `.split('=')[1]` would truncate values that themselves contain '=' (e.g. padded base64). */
function readCanonicalEnv(key: string): string | undefined {
  const prefix = `${key}=`;
  let content: string;
  try {
    content = readFileSync(DEFAULTS.canonicalEnvFile, 'utf-8');
  } catch {
    return undefined;
  }
  const line = content.split(/\r?\n/).find((l) => l.trimStart().startsWith(prefix));
  if (!line) return undefined;
  const value = line.trimStart().slice(prefix.length).trim().replace(/^["']|["']$/g, '');
  return value.length > 0 ? value : undefined;
}

/** Registry resolution: CLI_ANYTHING_DIR env -> temp clone -> vendored snapshot (first hit wins). */
function resolveRegistry(): Resolution {
  const envDir = process.env[DEFAULTS.envVar]?.trim() || readCanonicalEnv(DEFAULTS.envVar);
  const roots: Array<{ source: Exclude<RegistrySource, 'none'>; label: string; dir: string }> = [];
  if (envDir) roots.push({ source: 'env', label: DEFAULTS.envVar, dir: envDir });
  roots.push({ source: 'temp-clone', label: 'temp clone', dir: DEFAULTS.tempCloneDir });
  roots.push({ source: 'vendored-snapshot', label: 'vendored snapshot', dir: import.meta.dir });

  const candidates: RegistryCandidate[] = roots.map((r) => {
    const registryPath = join(r.dir, 'registry.json');
    return { source: r.source, label: r.label, registryPath, exists: existsSync(registryPath) };
  });
  const hit = candidates.find((c) => c.exists);
  return {
    registryPath: hit ? hit.registryPath : null,
    registryDir: hit ? resolve(hit.registryPath, '..') : null,
    source: hit ? hit.source : 'none',
    candidates,
  };
}

function loadConfig(): Config {
  const envDir = process.env[DEFAULTS.envVar]?.trim() || readCanonicalEnv(DEFAULTS.envVar) || null;
  return { registry: resolveRegistry(), envDir };
}

// ============================================================================
// Output helpers
// ============================================================================

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function fail(message: string, hint?: string): never {
  console.error(`Error: ${message}`);
  if (hint) console.error(hint);
  process.exit(1);
}

function loadRegistry(config: Config): { registry: RegistryFile; resolution: Resolution } {
  const { registryPath, registryDir } = config.registry;
  if (!registryPath || !registryDir) {
    const looked = config.registry.candidates.map((c) => c.registryPath).join('\n  ');
    fail(
      `no registry.json found. Looked at:\n  ${looked}`,
      `Fix: set ${DEFAULTS.envVar} to a CLI-Anything checkout, or restore the vendored snapshot next to jarvisctl.ts.`,
    );
  }
  let parsed: RegistryFile;
  try {
    parsed = JSON.parse(readFileSync(registryPath, 'utf-8')) as RegistryFile;
  } catch (error) {
    fail(
      `cannot read registry at ${registryPath}: ${(error as Error).message}`,
      'Fix: re-copy registry.json from the CLI-Anything clone (see README "Refreshing the snapshot").',
    );
  }
  if (!Array.isArray(parsed.clis)) {
    fail(`${registryPath} has no "clis" array`, 'Fix: the file is not a CLI-Anything registry.json; restore it from the clone.');
  }
  return { registry: parsed, resolution: { ...config.registry, registryPath, registryDir } };
}

function findCli(clis: RegistryCli[], name: string): RegistryCli | undefined {
  const needle = name.toLowerCase();
  return clis.find((c) => c.name.toLowerCase() === needle);
}

function suggestName(clis: RegistryCli[], name: string): string | undefined {
  const needle = name.toLowerCase();
  return clis.find((c) => {
    const candidate = c.name.toLowerCase();
    return candidate.includes(needle) || (needle.length >= 3 && candidate.startsWith(needle.slice(0, 3)));
  })?.name;
}

function failUnknown(name: string, clis: RegistryCli[]): never {
  const suggestion = suggestName(clis, name);
  return fail(
    `no CLI named "${name}" in the registry`,
    suggestion
      ? `Did you mean "${suggestion}"? Run "jarvisctl list" to see all ${clis.length} entries.`
      : `Run "jarvisctl list" to see all ${clis.length} entries.`,
  );
}

function requireName(args: ParsedArgs, command: string): string {
  const name = args.positionals[0];
  if (!name) fail(`missing <name> for "${command}"`, `Usage: jarvisctl ${command} <name>`);
  return name;
}

/** Resolve a record's skill_md against the registry checkout directory. */
function resolveSkill(registryDir: string, record: RegistryCli): SkillResolution {
  const raw = (record.skill_md ?? '').trim();
  if (/^https?:\/\//i.test(raw)) return { path: raw, exists: false, kind: 'url' };
  if (!raw) return { path: null, exists: false, kind: 'missing' };
  const abs = resolve(registryDir, raw);
  return { path: abs, exists: existsSync(abs), kind: 'file' };
}

function appDirPath(registryDir: string, record: RegistryCli): string {
  return join(registryDir, record.name);
}

function show(value: string | null | undefined): string {
  return value && value.length > 0 ? value : '-';
}

// ============================================================================
// Command functions
// ============================================================================

function cmdList(args: ParsedArgs): void {
  const { registry, resolution } = loadRegistry(loadConfig());
  let clis = registry.clis;
  if (args.category !== undefined) {
    const wanted = args.category.toLowerCase();
    clis = clis.filter((c) => c.category.toLowerCase() === wanted);
    if (clis.length === 0) {
      const categories = [...new Set(registry.clis.map((c) => c.category))].sort();
      fail(`no CLIs in category "${args.category}"`, `Available categories: ${categories.join(', ')}`);
    }
  }
  if (args.json) {
    printJson({
      source: resolution.registryPath,
      sourceKind: resolution.source,
      count: clis.length,
      clis,
    });
    return;
  }
  for (const c of clis) {
    const name = c.name.padEnd(28);
    const display = c.display_name.padEnd(26);
    const version = c.version.padEnd(9);
    const category = c.category.padEnd(20);
    const description = c.description.replace(/\s+/g, ' ');
    console.log(`${name} ${display} ${version} ${category} ${description}`);
  }
}

interface SearchResult {
  name: string;
  display_name: string;
  version: string;
  category: string;
  description: string;
  matched: string[];
  fuzzy: boolean;
}

function isSubsequence(needle: string, haystack: string): boolean {
  if (needle.length === 0) return true;
  let i = 0;
  for (const ch of haystack) {
    if (ch === needle[i]) i++;
    if (i === needle.length) return true;
  }
  return false;
}

function searchResults(clis: RegistryCli[], query: string): SearchResult[] {
  const q = query.trim().toLowerCase();
  const tokens = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ result: SearchResult; score: number }> = [];

  for (const c of clis) {
    const fields: Array<[string, string]> = [
      ['name', c.name],
      ['display_name', c.display_name],
      ['description', c.description],
      ['category', c.category],
    ];
    const matched = fields.filter(([, value]) => value.toLowerCase().includes(q)).map(([key]) => key);
    const tokenMatched =
      tokens.length > 1 && tokens.every((t) => fields.some(([, value]) => value.toLowerCase().includes(t)));
    let fuzzy = false;
    let effectiveMatched = matched;
    if (matched.length === 0 && !tokenMatched && q.length >= 4) {
      const fuzzyHits = fields
        .filter(([key]) => key === 'name' || key === 'display_name')
        .filter(([, value]) => isSubsequence(q, value.toLowerCase()))
        .map(([key]) => key);
      if (fuzzyHits.length > 0) {
        fuzzy = true;
        effectiveMatched = fuzzyHits;
      }
    }
    if (matched.length === 0 && !tokenMatched && !fuzzy) continue;
    if (effectiveMatched.length === 0) effectiveMatched = ['description'];

    const lowerName = c.name.toLowerCase();
    let score = 10;
    if (lowerName === q) score = 100;
    else if (lowerName.startsWith(q)) score = 80;
    else if (lowerName.includes(q)) score = 60;
    else if (c.display_name.toLowerCase().includes(q)) score = 40;
    else if (c.category.toLowerCase().includes(q)) score = 30;
    else if (matched.includes('description') || tokenMatched) score = 20;
    if (fuzzy) score = Math.min(score, 10);

    scored.push({
      result: {
        name: c.name,
        display_name: c.display_name,
        version: c.version,
        category: c.category,
        description: c.description,
        matched: effectiveMatched,
        fuzzy,
      },
      score,
    });
  }

  scored.sort((a, b) => b.score - a.score || a.result.name.localeCompare(b.result.name));
  return scored.map((s) => s.result);
}

function cmdSearch(args: ParsedArgs): void {
  const query = args.positionals[0];
  if (!query) fail('missing <query> for "search"', 'Usage: jarvisctl search <query>');
  if (!query.trim()) fail('empty <query> for "search"', 'Usage: jarvisctl search <query>');
  const { registry } = loadRegistry(loadConfig());
  const results = searchResults(registry.clis, query);

  if (args.json) {
    printJson({ query, count: results.length, results });
    return;
  }
  if (results.length === 0) {
    console.log(`no CLIs match "${query}"`);
    return;
  }
  for (const r of results) {
    const name = r.name.padEnd(28);
    const category = r.category.padEnd(20);
    const description = r.description.replace(/\s+/g, ' ');
    console.log(`${name} ${category} v${r.version}  ${description}`);
  }
}

function cmdInfo(args: ParsedArgs): void {
  const name = requireName(args, 'info');
  const { registry, resolution } = loadRegistry(loadConfig());
  const record = findCli(registry.clis, name);
  if (!record) failUnknown(name, registry.clis);
  const registryDir = resolution.registryDir as string;
  const skill = resolveSkill(registryDir, record);
  const appDir = appDirPath(registryDir, record);

  if (args.json) {
    printJson({
      registry: { path: resolution.registryPath, source: resolution.source, meta: registry.meta },
      cli: record,
      localAppDir: { path: appDir, exists: existsSync(appDir) },
      skill,
    });
    return;
  }

  const lines: Array<[string, string]> = [
    ['name', record.name],
    ['display_name', record.display_name],
    ['version', record.version],
    ['category', record.category],
    ['description', record.description],
    ['requires', show(record.requires)],
    ['homepage', show(record.homepage)],
    ['source_url', show(record.source_url ?? null)],
    ['entry_point', record.entry_point],
    ['install_cmd', record.install_cmd],
    ['skill_md', show(record.skill_md)],
    [
      'contributors',
      record.contributors && record.contributors.length > 0
        ? record.contributors.map((c) => (c.url ? `${c.name} (${c.url})` : c.name)).join(', ')
        : '-',
    ],
    ['registry', `${resolution.registryPath} (${resolution.source})`],
    ['local_app_dir', `${appDir} (${existsSync(appDir) ? 'exists' : 'missing'})`],
    [
      'skill_path',
      skill.kind === 'missing'
        ? '- (registry record has an empty skill_md)'
        : `${skill.path} (${skill.exists ? 'exists' : skill.kind === 'url' ? 'remote URL' : 'missing'})`,
    ],
  ];
  const width = Math.max(...lines.map(([key]) => key.length));
  for (const [key, value] of lines) console.log(`${key.padEnd(width)}  ${value}`);
}

function cmdSkill(args: ParsedArgs): void {
  const name = requireName(args, 'skill');
  const { registry, resolution } = loadRegistry(loadConfig());
  const record = findCli(registry.clis, name);
  if (!record) failUnknown(name, registry.clis);
  const skill = resolveSkill(resolution.registryDir as string, record);

  if (skill.kind === 'missing') {
    if (args.json) printJson({ name: record.name, ...skill });
    fail(`registry record "${record.name}" has an empty skill_md`, 'Fix: check the upstream CLI-Anything registry entry.');
  }
  if (args.json) {
    printJson({ name: record.name, ...skill });
    return;
  }
  console.log(skill.path);
}

/** Spawn the platform shell around an install command. Windows runs cmd /c, POSIX runs sh -c. */
function spawnShellCommand(exe: string, flag: string, command: string, cwd: string) {
  return Bun.spawn([exe, flag, command], { cwd, stdout: 'pipe', stderr: 'pipe', env: process.env });
}

async function cmdInstall(args: ParsedArgs): Promise<void> {
  const name = requireName(args, 'install');
  const { registry, resolution } = loadRegistry(loadConfig());
  const record = findCli(registry.clis, name);
  if (!record) failUnknown(name, registry.clis);
  const installCmd = record.install_cmd.trim();
  if (!installCmd) fail(`registry record "${record.name}" has an empty install_cmd`, 'Fix: check the upstream CLI-Anything registry entry.');

  const isWindows = process.platform === 'win32';
  const shellExe = isWindows ? 'cmd' : 'sh';
  const shellFlag = isWindows ? '/c' : '-c';
  const wouldRun = `${shellExe} ${shellFlag} ${installCmd}`;
  const cwd = resolution.registryDir ?? process.cwd();

  if (args.dryRun) {
    if (args.json) {
      printJson({ name: record.name, dryRun: true, executed: false, wouldRun, installCmd, cwd });
      return;
    }
    console.log(`install_cmd: ${installCmd}`);
    console.log(`would run:   ${wouldRun}`);
    console.log(`cwd:         ${cwd}`);
    console.log('nothing executed (--dry-run).');
    return;
  }

  console.error(`install_cmd: ${installCmd}`);
  console.error(`running:     ${wouldRun} (cwd: ${cwd})`);

  let proc: ReturnType<typeof spawnShellCommand>;
  try {
    proc = spawnShellCommand(shellExe, shellFlag, installCmd, cwd);
  } catch (error) {
    const message = `spawn failed: ${(error as Error).message}`;
    printJson({ name: record.name, exitCode: 1, ok: false, output: message, installCmd });
    console.error(`Error: could not run the install command for "${record.name}".`);
    console.error('Nothing was executed. Run "jarvisctl install <name> --dry-run" to inspect the command first.');
    process.exit(1);
  }

  const chunks: string[] = [];
  const drain = async (stream: ReadableStream<Uint8Array> | null | undefined): Promise<void> => {
    if (!stream) return;
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      chunks.push(text);
      process.stderr.write(text);
    }
  };

  const [, , exitCode] = await Promise.all([drain(proc.stdout), drain(proc.stderr), proc.exited]);
  const code = exitCode ?? 1;
  const ok = code === 0;
  printJson({ name: record.name, exitCode: code, ok, output: chunks.join(''), installCmd });
  if (!ok) {
    console.error(`Error: install command for "${record.name}" exited ${code}.`);
    process.exit(1);
  }
}

function probeVersion(exe: string): { found: boolean; version: string | null } {
  try {
    const p = Bun.spawnSync([exe, '--version'], { stdout: 'pipe', stderr: 'pipe', env: process.env });
    if (p.exitCode !== 0) return { found: false, version: null };
    const text = (p.stdout.toString() || p.stderr.toString()).trim();
    return { found: true, version: text.split('\n')[0]?.trim() || null };
  } catch {
    return { found: false, version: null };
  }
}

interface DoctorReport {
  ok: boolean;
  runtime: {
    bunRunning: { version: string; path: string };
    bunOnPath: { found: boolean; version: string | null };
    node: { found: boolean; version: string | null };
  };
  registry: {
    source: RegistrySource;
    path: string | null;
    entries: number;
    categories: number;
    localAppDirs: { present: number; total: number };
    skillFiles: { present: number; total: number; remote: number; empty: number };
  };
  env: { cliAnythingDir: string | null };
  candidates: RegistryCandidate[];
  vendored: { path: string; exists: boolean; entries: number | null };
}

function cmdDoctor(args: ParsedArgs): void {
  const config = loadConfig();
  const { registry, resolution } = loadRegistry(config);
  const registryDir = resolution.registryDir as string;
  const clis = registry.clis;

  const localAppDirs = clis.filter((c) => existsSync(appDirPath(registryDir, c))).length;
  let skillPresent = 0;
  let skillRemote = 0;
  let skillEmpty = 0;
  for (const c of clis) {
    const skill = resolveSkill(registryDir, c);
    if (skill.kind === 'file' && skill.exists) skillPresent++;
    else if (skill.kind === 'url') skillRemote++;
    else if (skill.kind === 'missing') skillEmpty++;
  }

  const vendoredPath = join(import.meta.dir, 'registry.json');
  let vendoredEntries: number | null = null;
  if (existsSync(vendoredPath)) {
    try {
      const parsed = JSON.parse(readFileSync(vendoredPath, 'utf-8')) as RegistryFile;
      vendoredEntries = Array.isArray(parsed.clis) ? parsed.clis.length : null;
    } catch {
      vendoredEntries = null;
    }
  }

  const report: DoctorReport = {
    ok: clis.length > 0,
    runtime: {
      bunRunning: { version: Bun.version, path: process.execPath },
      bunOnPath: probeVersion('bun'),
      node: probeVersion('node'),
    },
    registry: {
      source: resolution.source,
      path: resolution.registryPath,
      entries: clis.length,
      categories: new Set(clis.map((c) => c.category)).size,
      localAppDirs: { present: localAppDirs, total: clis.length },
      skillFiles: { present: skillPresent, total: clis.length, remote: skillRemote, empty: skillEmpty },
    },
    env: { cliAnythingDir: config.envDir },
    candidates: resolution.candidates,
    vendored: { path: vendoredPath, exists: existsSync(vendoredPath), entries: vendoredEntries },
  };

  if (args.json) {
    printJson(report);
    if (!report.ok) process.exit(1);
    return;
  }

  console.log(`jarvisctl ${VERSION} doctor`);
  console.log('');
  console.log('runtime:');
  console.log(`  bun (running):   ${report.runtime.bunRunning.version}  ${report.runtime.bunRunning.path}`);
  console.log(
    `  bun on PATH:     ${report.runtime.bunOnPath.found ? report.runtime.bunOnPath.version : 'not found (needed to run install commands)'}`,
  );
  console.log(
    `  node on PATH:    ${report.runtime.node.found ? report.runtime.node.version : 'not found (optional)'}`,
  );
  console.log('');
  console.log('registry:');
  console.log(`  source:          ${report.registry.source}`);
  console.log(`  path:            ${report.registry.path}`);
  console.log(`  entries:         ${report.registry.entries}`);
  console.log(`  categories:      ${report.registry.categories}`);
  console.log(`  local app dirs:  ${report.registry.localAppDirs.present}/${report.registry.localAppDirs.total}`);
  console.log(
    `  skill files:     ${report.registry.skillFiles.present}/${report.registry.skillFiles.total} on disk, ${report.registry.skillFiles.remote} remote URLs, ${report.registry.skillFiles.empty} empty records`,
  );
  console.log('');
  console.log('candidates (first hit wins):');
  for (const c of report.candidates) {
    const entries =
      c.exists && c.source === resolution.source
        ? `${report.registry.entries} entries`
        : c.exists
          ? 'exists'
          : 'missing';
    console.log(`  ${c.label.padEnd(20)} ${c.registryPath} (${entries})`);
  }
  console.log(
    `  ${DEFAULTS.envVar.padEnd(20)} ${report.env.cliAnythingDir ?? 'not set (falls through to the next candidate)'}`,
  );
  console.log('');
  console.log(
    `vendored snapshot:  ${report.vendored.path} (${report.vendored.exists ? `${report.vendored.entries ?? '?'} entries` : 'missing'})`,
  );

  if (!report.ok) {
    console.error('Error: registry resolved but contains zero entries.');
    process.exit(1);
  }
}

// ============================================================================
// Help documentation
// ============================================================================

interface CommandDoc {
  name: string;
  summary: string;
  usage: string;
  examples: string[];
  flags: string[];
}

const COMMAND_DOCS: CommandDoc[] = [
  {
    name: 'list',
    summary: 'List every registry CLI, one line each.',
    usage: 'jarvisctl list [--category <name>] [--json]',
    examples: ['jarvisctl list', 'jarvisctl list --category devops', "jarvisctl list --json | jq '.clis[].name'"],
    flags: ['--category <name>', '--json'],
  },
  {
    name: 'search',
    summary: 'Substring/fuzzy match over name, display_name, description and category.',
    usage: 'jarvisctl search <query> [--json]',
    examples: ['jarvisctl search "obsidian"', 'jarvisctl search knowledge --json'],
    flags: ['--json'],
  },
  {
    name: 'info',
    summary: 'Full registry record for one CLI, plus local app dir and resolved SKILL.md path.',
    usage: 'jarvisctl info <name> [--json]',
    examples: ['jarvisctl info obsidian', 'jarvisctl info obsidian --json'],
    flags: ['--json'],
  },
  {
    name: 'skill',
    summary: "Print the absolute path to a CLI's SKILL.md (JSON adds path + exists).",
    usage: 'jarvisctl skill <name> [--json]',
    examples: ['jarvisctl skill obsidian', 'jarvisctl skill obsidian --json'],
    flags: ['--json'],
  },
  {
    name: 'install',
    summary: "Print a CLI's install command; run it only without --dry-run.",
    usage: 'jarvisctl install <name> [--dry-run] [--json]',
    examples: ['jarvisctl install obsidian --dry-run', 'jarvisctl install obsidian --dry-run --json', 'jarvisctl install obsidian'],
    flags: ['--dry-run', '--json'],
  },
  {
    name: 'doctor',
    summary: 'Report bun/node availability, registry path resolution and entry counts.',
    usage: 'jarvisctl doctor [--json]',
    examples: ['jarvisctl doctor', 'jarvisctl doctor --json'],
    flags: ['--json'],
  },
  {
    name: 'help',
    summary: 'Show this help, or the full command catalog with --json.',
    usage: 'jarvisctl help [--json]',
    examples: ['jarvisctl help', 'jarvisctl help --json'],
    flags: ['--json'],
  },
];

function printHelp(): void {
  console.log(`jarvisctl ${VERSION} — read the CLI-Anything registry from the J.A.R.V.I.S repo.

Usage:
  jarvisctl <command> [options]

Commands:`);
  for (const doc of COMMAND_DOCS) {
    console.log(`  ${doc.name.padEnd(9)}${doc.summary}`);
  }
  console.log(`
Examples:`);
  for (const doc of COMMAND_DOCS) {
    for (const example of doc.examples) console.log(`  ${example}`);
  }
  console.log(`
Flags:
  --json              Emit JSON on stdout instead of text.
  --category <name>   list only: keep only that category (case-insensitive).
  --dry-run           install only: print the command, execute nothing.
  --help, -h          Show this help.
  --version, -v       Show the version.

Output contract:
  stdout: results (JSON when --json).  stderr: errors and progress.
  exit 0 = success, exit 1 = error. Unknown commands exit 1.

Registry resolution (first hit wins):
  1. ${DEFAULTS.envVar} (process env, then ~/.claude/.env)
  2. ${DEFAULTS.tempCloneDir} — the CLI-Anything clone
  3. registry.json snapshot next to jarvisctl.ts — survives temp cleanup;
     refresh it by copying the clone's registry.json over it (see README).

Philosophy:
  Deterministic and composable: same registry in, same bytes out. Every
  command takes --json, every error says what failed and how to fix it,
  nothing is guessed — paths are resolved at runtime and reported as found
  or missing.`);
}

function buildCatalog(): unknown {
  return {
    cli: 'jarvisctl',
    version: VERSION,
    outputContract: {
      stdout: 'results; JSON when --json is passed',
      stderr: 'errors and progress',
      exitCodes: { success: 0, error: 1 },
    },
    globalFlags: [
      { flag: '--json', description: 'JSON output on stdout' },
      { flag: '--help, -h', description: 'show help' },
      { flag: '--version, -v', description: 'show version' },
    ],
    registryResolution: [
      `${DEFAULTS.envVar} (process env, then ~/.claude/.env)`,
      DEFAULTS.tempCloneDir,
      join(import.meta.dir, 'registry.json'),
    ],
    commands: COMMAND_DOCS,
  };
}

function cmdHelp(args: ParsedArgs): void {
  if (args.json) printJson(buildCatalog());
  else printHelp();
}

// ============================================================================
// Main entry point
// ============================================================================

interface ParsedArgs {
  command: string | undefined;
  positionals: string[];
  json: boolean;
  dryRun: boolean;
  category: string | undefined;
  help: boolean;
  version: boolean;
}

function parseArgs(argv: string[]): ParsedArgs {
  const args: ParsedArgs = {
    command: undefined,
    positionals: [],
    json: false,
    dryRun: false,
    category: undefined,
    help: false,
    version: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] as string;
    if (token === '--json') args.json = true;
    else if (token === '--dry-run') args.dryRun = true;
    else if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--version' || token === '-v') args.version = true;
    else if (token === '--category') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) fail('--category needs a value', 'Usage: jarvisctl list --category <name>');
      args.category = value;
    } else if (token.startsWith('--category=')) {
      const value = token.slice('--category='.length);
      if (!value) fail('--category needs a value', 'Usage: jarvisctl list --category <name>');
      args.category = value;
    } else if (token.startsWith('-') && token.length > 1) {
      fail(`unknown flag "${token}"`, 'Run "jarvisctl --help" for the flag list.');
    } else if (args.command === undefined) {
      args.command = token;
    } else {
      args.positionals.push(token);
    }
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (args.version) {
    console.log(`jarvisctl ${VERSION}`);
    return;
  }
  if (args.help || args.command === undefined) {
    if (args.json) printJson(buildCatalog());
    else printHelp();
    return;
  }

  switch (args.command) {
    case 'list':
      cmdList(args);
      break;
    case 'search':
      cmdSearch(args);
      break;
    case 'info':
      cmdInfo(args);
      break;
    case 'skill':
      cmdSkill(args);
      break;
    case 'install':
      await cmdInstall(args);
      break;
    case 'doctor':
      cmdDoctor(args);
      break;
    case 'help':
      cmdHelp(args);
      break;
    default:
      console.error(`Error: unknown command "${args.command}"`);
      console.error('Run "jarvisctl --help" for the command list.');
      process.exit(1);
  }
}

if (import.meta.main) {
  await main();
}
