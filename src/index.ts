import { readFileSync } from 'node:fs';

export interface DetectionResult {
  /** Normalized agent id, e.g. "claude-code", "codex", "opencode". */
  agent: string;
  /** Heuristic certainty, 0..1. See README for the scoring table. */
  confidence: number;
  /** Why we think so, one short string per matched signal. */
  evidence: string[];
}

export interface DetectOptions {
  /** Environment to inspect. Defaults to process.env. */
  env?: Record<string, string | undefined>;
  /** argv to inspect for path hints. Defaults to process.argv. */
  argv?: string[];
  /** Parent pid to start the ancestry walk from. Defaults to process.ppid. */
  ppid?: number;
  /** Directory holding <pid>/cmdline and <pid>/stat. Defaults to /proc. */
  procRoot?: string;
  /** How many ancestors to walk. Defaults to 5. */
  maxDepth?: number;
}

export interface FormatOptions {
  /** Emit JSON instead of one plain text line. */
  json?: boolean;
}

// Scoring heuristic. Each match adds weight; the best agent above THRESHOLD wins.
const STRONG = 0.75; // agent-specific env var
const GENERIC = 0.5; // AI_AGENT / AGENT
const ANCESTRY = 0.55; // process name in the parent chain
const ARGV = 0.4; // known path in our own argv
const THRESHOLD = 0.4;
const CAP = 0.95;

// Compact signal tables. Sources for every row are listed in the README.
// First token is the agent id, the rest are signal names.
function rows(text: string): string[][] {
  return text
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/).filter(Boolean));
}

const ENV_SIGNALS = rows(`
claude-code CLAUDECODE CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_SESSION_ID CLAUDE_CODE CLAUDE_SESSION_ID
codex CODEX_SANDBOX CODEX_CI CODEX_THREAD_ID CODEX_MANAGED_BY_NPM CODEX_MANAGED_PACKAGE_ROOT CODEX_SANDBOX_NETWORK_DISABLED CODEX_CLI
opencode OPENCODE OPENCODE_CLIENT OPENCODE_PID
cursor CURSOR_TRACE_ID CURSOR_AGENT CURSOR_CONVERSATION_ID
gemini-cli GEMINI_CLI
aider AIDER_SESSION
cline CLINE_WRAPPER_PATH
jcode JCODE_SESSION_ID JCODE_ACTIVE_PROVIDER
`);

const GENERIC_ENV = ['AI_AGENT', 'AGENT'] as const;

// Alias rows: the first token is the canonical agent id, the rest map to it.
const ALIAS_ROWS = rows(`
claude-code claude claudecode
codex codex-cli
opencode opencode-cli
cursor cursor-cli cursor-agent
gemini-cli gemini
jcode
aider
cline
`);

// Executable basenames for the process-ancestry walk. Exact names only, so
// "claude-explorer" or "my-continue" never match. A trailing * is a prefix.
const PROC_NAMES = rows(`
claude-code claude claude-code claude_code
codex codex codex-cli
opencode opencode
cursor cursor cursor-agent cursor-cli
gemini-cli gemini gemini-cli
aider aider
cline cline
jcode jcode jcode-* jcode_*
`);

// Own-argv hints: known install/config directories in path-like tokens.
const ARGV_MARKERS = rows(`
claude-code .claude
codex .codex
opencode .config/opencode
jcode .jcode
gemini-cli .gemini
aider .aider
`);

interface Tables {
  env: Map<string, string>;
  proc: Array<[string, string]>;
  aliases: Map<string, string>;
}

let tables: Tables | undefined;

function getTables(): Tables {
  if (tables) return tables;
  const env = new Map<string, string>();
  for (const [agent, ...names] of ENV_SIGNALS) {
    for (const name of names) if (agent && name) env.set(name, agent);
  }
  const proc: Array<[string, string]> = [];
  for (const [agent, ...names] of PROC_NAMES) {
    if (!agent) continue;
    for (const name of names) proc.push([agent, name]);
  }
  const aliases = new Map<string, string>();
  for (const [agent, ...names] of ALIAS_ROWS) {
    if (!agent) continue;
    aliases.set(agent, agent);
    for (const name of names) aliases.set(name, agent);
  }
  tables = { env, proc, aliases };
  return tables;
}

interface Candidate {
  score: number;
  evidence: string[];
}

function envValue(env: Record<string, string | undefined>, name: string): string | undefined {
  const value = env[name];
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function resolveAgentName(raw: string): string | undefined {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  if (!normalized) return undefined;
  return getTables().aliases.get(normalized) ?? normalized;
}

function baseName(token: string): string {
  const cleaned = token.trim().replace(/^["']|["']$/g, '').toLowerCase().replace(/\\/g, '/');
  const base = cleaned.slice(cleaned.lastIndexOf('/') + 1);
  return base.replace(/\.(exe|cmd|bat|ps1)$/, '');
}

function matchBasename(base: string): string | undefined {
  for (const [agent, name] of getTables().proc) {
    if (name.endsWith('*')) {
      if (base.startsWith(name.slice(0, -1))) return agent;
    } else if (base === name) return agent;
  }
  return undefined;
}

function readCmdline(procRoot: string, pid: number): string[] | undefined {
  try {
    const raw = readFileSync(`${procRoot}/${pid}/cmdline`, 'utf8');
    const args = raw.split('\0').filter((part) => part.length > 0);
    return args.length > 0 ? args : undefined;
  } catch {
    return undefined;
  }
}

function readPpid(procRoot: string, pid: number): number | undefined {
  try {
    const stat = readFileSync(`${procRoot}/${pid}/stat`, 'utf8');
    const end = stat.lastIndexOf(')');
    if (end < 0) return undefined;
    const ppid = Number(stat.slice(end + 2).split(' ')[1]);
    return Number.isInteger(ppid) ? ppid : undefined;
  } catch {
    return undefined;
  }
}

function scanAncestry(procRoot: string, startPid: number, maxDepth: number): Array<[string, string]> {
  const hits: Array<[string, string]> = [];
  const seen = new Set<number>();
  let pid = startPid;
  for (let depth = 0; depth < maxDepth; depth++) {
    if (!Number.isInteger(pid) || pid <= 1 || seen.has(pid)) break;
    seen.add(pid);
    const args = readCmdline(procRoot, pid);
    if (args) {
      const found = new Set<string>();
      for (let i = 0; i < args.length; i++) {
        const token = args[i] ?? '';
        if (i > 0) {
          const pathLike = !token.trim().startsWith('-') && !token.includes('://') && /[\\/]/.test(token);
          if (!pathLike) continue;
        }
        const base = baseName(token);
        const agent = matchBasename(base);
        if (agent && !found.has(agent)) {
          found.add(agent);
          hits.push([agent, `process:${base} (pid ${pid})`]);
        }
      }
    }
    const next = readPpid(procRoot, pid);
    if (next === undefined) break;
    pid = next;
  }
  return hits;
}

function scanArgv(argv: string[]): Array<[string, string]> {
  const hits: Array<[string, string]> = [];
  const found = new Set<string>();
  for (const raw of argv) {
    if (typeof raw !== 'string' || raw.length === 0) continue;
    const token = raw.trim().replace(/^["']|["']$/g, '');
    if (!token) continue;
    let agent = matchBasename(baseName(token));
    let evidence = `argv:${baseName(token)}`;
    if (!agent && /[\\/]/.test(token) && !token.includes('://')) {
      const normalized = token.replace(/\\/g, '/');
      for (const [id, marker] of ARGV_MARKERS) {
        if (!id || !marker) continue;
        if (normalized.includes(`/${marker}/`) || normalized.endsWith(`/${marker}`)) {
          agent = id;
          evidence = `argv:${marker}`;
          break;
        }
      }
    }
    if (agent && !found.has(agent)) {
      found.add(agent);
      hits.push([agent, evidence]);
    }
  }
  return hits;
}

/**
 * Detect which AI coding agent is running this process.
 *
 * Returns null when no signal clears the threshold. Never throws.
 */
export function detect(options: DetectOptions = {}): DetectionResult | null {
  try {
    const env = options.env ?? process.env;
    const argv = Array.isArray(options.argv) ? options.argv : process.argv;
    const procRoot = typeof options.procRoot === 'string' && options.procRoot ? options.procRoot : '/proc';
    const rawDepth = options.maxDepth ?? 5;
    const maxDepth = Number.isFinite(rawDepth) ? Math.max(1, Math.min(16, Math.floor(rawDepth))) : 5;

    const candidates = new Map<string, Candidate>();
    const add = (agent: string, weight: number, evidence: string): void => {
      const current = candidates.get(agent) ?? { score: 0, evidence: [] };
      current.score += weight;
      if (!current.evidence.includes(evidence)) current.evidence.push(evidence);
      candidates.set(agent, current);
    };

    for (const [name, agent] of getTables().env) {
      const value = envValue(env, name);
      if (value === undefined) continue;
      add(agent, STRONG, `env:${name}`);
    }

    for (const name of GENERIC_ENV) {
      const value = envValue(env, name);
      if (value === undefined) continue;
      const agent = resolveAgentName(value);
      if (agent) add(agent, GENERIC, `env:${name}=${agent}`);
    }

    const ppid = options.ppid ?? process.ppid;
    if (typeof ppid === 'number') {
      for (const [agent, evidence] of scanAncestry(procRoot, ppid, maxDepth)) {
        add(agent, ANCESTRY, evidence);
      }
    }

    for (const [agent, evidence] of scanArgv(argv)) {
      add(agent, ARGV, evidence);
    }

    let bestAgent: string | undefined;
    let bestScore = -1;
    for (const [agent, candidate] of candidates) {
      if (candidate.score > bestScore) {
        bestAgent = agent;
        bestScore = candidate.score;
      }
    }
    if (bestAgent === undefined || bestScore < THRESHOLD) return null;

    return {
      agent: bestAgent,
      confidence: Math.round(Math.min(CAP, bestScore) * 100) / 100,
      evidence: candidates.get(bestAgent)?.evidence ?? [],
    };
  } catch {
    return null;
  }
}

/** True when detect() finds an agent. Never throws. */
export function isAgent(options: DetectOptions = {}): boolean {
  return detect(options) !== null;
}

/** Format a detection result as one plain line, or JSON with { json: true }. */
export function formatForAgent(result: DetectionResult | null, options: FormatOptions = {}): string {
  if (options.json) return JSON.stringify(result);
  if (!result) return 'agent: none';
  const evidence = result.evidence.length > 0 ? `; evidence: ${result.evidence.join(', ')}` : '';
  return `agent: ${result.agent} (confidence ${result.confidence}${evidence})`;
}
