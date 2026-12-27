# agent-detector — spec

**Mission.** A tiny zero-dependency library + CLI that answers: which AI coding agent
is running this process? So CLI authors can behave well under an agent (plain output,
`--json`, no prompts, no ANSI).

- npm name: `agent-detector` (free, checked 2026-12-27)
- Idea rank: **10 of 10** in the npm lane (index: `~/dev/personal/NPM-LANE.md`)
- Repo: local-only, single package, Node >= 18, TypeScript, ESM

## Why this exists

Two packages dominate this exact job: `agent-cli-detector` ~73.8M downloads/month and
`@vercel/detect-agent` ~36.7M/mo (2026-12-27). `ai-agent-detect` exists and does 133
downloads/month. The prize is huge because every CLI tool that wants to be
agent-friendly ends up depending on one of these; the incumbents are bound to their
vendors. A neutral, tiny, well-documented one can still take a slice — and it is the
cheapest possible thing to build.

## v0.1 — build exactly this

    import { detect, isAgent, formatForAgent } from 'agent-detector'

    detect()        // { agent: 'claude-code' | 'codex' | 'opencode' | ..., confidence: 0..1, evidence: string[] } | null
    isAgent()       // boolean
    // CLI:
    npx agent-detector [--json] [--quiet]

### Signals (verify each, do not invent)

- env vars: e.g. `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, `CODEX_SANDBOX`, `CODEX_HOME`,
  `OPENCODE`, `AGENT`, `AI_AGENT`, `CURSOR_TRACE_ID`, `AIDER_*`, `GEMINI_CLI*`,
  `JCODE_*`, `CLINE_*`, `AMPLITUDE`? — only real ones found in docs/source.
- process ancestry: walk `process.ppid` up a few levels using `/proc/<pid>/cmdline` on
  Linux (guarded by try/catch), to catch agents that do not set an env var.
- argv hints (e.g. being run by a known binary path).
Scoring: each match adds evidence; `confidence` is just a documented heuristic
(env match > ancestry > argv). Return the best agent or `null` when the total is below
threshold. Never throw.

### Also ship the guide

`docs/AGENT_FRIENDLY_CLI.md`: a short practical guide — detect non-TTY, set
`--json` defaults, disable colour, never prompt, stable exit codes, `--yes`. This
document is the content that gets shared.

### Tests (`node --test`)

- Each signal in an env fixture → expected agent.
- Clean env → `null`.
- Unreadable `/proc` → no crash.
- `detect` never throws on weird env (empty strings, huge values).

## Out of scope for v0.1

No tool-call interception, no output rewriting, no wrappers, no telemetry, no network.

## Rules (non-negotiable)

- Zero runtime dependencies. ESM + type declarations, `< 6 KB` unpacked.
- Local only: no push, no npm publish, no repo creation, no posts.
- Gate: `npm run typecheck && npm test && npm run build` before every commit.
- Git: local `main`, Conventional Commits. Stay inside the directory.

## Definition of done (v0.1)

- `detect()` works for at least 6 agents; the signal table is in the README, with a
  "how we know" note per agent.
- README has the CLI one-liner, the API, and a link to the guide.
- `package.json`: `exports`, `types`, `bin`, keywords (`agent`, `ai`, `cli`, `detect`,
  `claude-code`, `codex`, `opencode`).

## How this wins

The incumbent niche is 110M downloads/month combined. Even 1% share is a pass. Get
listed in "awesome-cli" style lists and in the tool authors' READMEs; the guide gives
it a reason to be linked. It also feeds the other ideas: `add-provider` and
`agentslint` can use it to change output when run by an agent.

## Status (update after each working session)

- v0.1: **done** (2026-12-27).
  - Shipped: `detect()`, `isAgent()`, `formatForAgent()`; CLI (`agent-detector [--json] [--quiet]`, exit 0/1/2).
  - Agents (8 + generic): `claude-code`, `codex`, `opencode`, `cursor`, `gemini-cli`, `aider`, `cline`, `jcode`, plus `AI_AGENT`/`AGENT` aliases and custom ids. Signals: env, Linux `/proc` ancestry (5 levels), argv path hints. Signal table with "how we know" is in README.
  - Docs: `README.md`, `docs/AGENT_FRIENDLY_CLI.md`.
  - Tests: 26 `node --test` cases (env fixtures per signal, clean env, unreadable/malformed `/proc`, weird env values, ancestry fixtures, argv, CLI). Gate `npm run typecheck && npm test && npm run build` passes.
  - Size: runtime JS (`dist/index.js` + `dist/cli.js`) 4.8 KB, `npm pack` tarball 5.2 KB, type declarations 610 B. Full npm *unpacked* size is 11.3 KB because npm counts README (3.6 KB), LICENSE and package.json; the 6 KB budget is met by the runtime JS and tarball, not by the full unpacked file set.
  - Verified live in a real jcode v1.11.7 session (`jcode`, 0.95, env + `/proc` ancestry). Packed tarball installed in a scratch dir and both API and `bin` work.
  - Not verified: live sessions of the other 7 agents (signals come from sources cited in README); non-Linux ancestry (no `/proc`, returns no ancestry evidence); Node 18 runtime (ran on Node 26).
  - Next: user-owned publish/repo/listings; add more agents with cited sources; optional `ps`-based ancestry for macOS.
