# agent-detector

Part of the [Atheerium](https://atheerium.com) toolkit.

Which AI coding agent is running this process? A tiny library and CLI so your tool can behave well under an agent: plain output, `--json`, no prompts, no ANSI.

Zero runtime dependencies, ESM with type declarations, Node >= 18.

```sh
npx agent-detector [--json] [--quiet]
```

Exit code `0` = an agent was detected, `1` = none, `2` = bad usage. `--quiet` prints nothing and only sets the exit code.

## API

```js
import { detect, isAgent, formatForAgent } from 'agent-detector'

detect() // { agent: 'claude-code', confidence: 0.75, evidence: ['env:CLAUDECODE'] } | null
isAgent() // boolean
formatForAgent(detect()) // one plain line; pass { json: true } for JSON
```

`detect()` never throws. It also accepts optional `env`, `argv`, `ppid`, `procRoot` and `maxDepth` (used by the tests and available for embedding).

## Signals

| Agent | Env signals | How we know |
| --- | --- | --- |
| `claude-code` | `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE`, `CLAUDE_SESSION_ID` | Claude Code issue #32618 documents `CLAUDECODE`/`CLAUDE_CODE_ENTRYPOINT`; community env list (runxiyu.org/comp/llmenv) adds the session id; Vercel `@vercel/detect-agent` and `agent-cli-detector` source check the same names. |
| `codex` | `CODEX_SANDBOX`, `CODEX_CI`, `CODEX_THREAD_ID`, `CODEX_MANAGED_BY_NPM`, `CODEX_MANAGED_PACKAGE_ROOT`, `CODEX_SANDBOX_NETWORK_DISABLED`, `CODEX_CLI` | Vercel `@vercel/detect-agent` source and PR #15121; runxiyu env list; `destructive_command_guard` `agent.rs`. `CODEX_HOME` is intentionally not used: it is user config, not a runtime marker. |
| `opencode` | `OPENCODE`, `OPENCODE_CLIENT`, `OPENCODE_PID` | Vercel `@vercel/detect-agent` source and PR #15121; OpenCode marker issue (dcg #508); `agent-cli-detector` source. |
| `cursor` | `CURSOR_TRACE_ID`, `CURSOR_AGENT`, `CURSOR_CONVERSATION_ID` | Vercel `@vercel/detect-agent` source; `agent-cli-detector` source. Process name `cursor` / `cursor-agent`. |
| `gemini-cli` | `GEMINI_CLI` | Vercel `@vercel/detect-agent` source; `destructive_command_guard` `agent.rs`. |
| `aider` | `AIDER_SESSION` | `destructive_command_guard` `agent.rs` (`AIDER_SESSION=1`); process name `aider`. |
| `cline` | `CLINE_WRAPPER_PATH` | `agent-cli-detector` source; process name `cline`. |
| `jcode` | `JCODE_SESSION_ID`, `JCODE_ACTIVE_PROVIDER` | Observed live in a jcode v1.11.7 session (plus `jcode-*` in `/proc` ancestry). |
| any | `AI_AGENT`, `AGENT` | Vercel `@vercel/detect-agent` reads `AI_AGENT`; goose and amp set `AGENT` (Claude Code issue #24838). Known aliases map to canonical ids; other values become a normalized custom id. |

**Scoring.** Agent-specific env match = 0.75, `AI_AGENT`/`AGENT` = 0.5, process ancestry = 0.55, argv hint = 0.4. Signals add up for the same agent, capped at 0.95. The highest-scoring agent wins; below 0.4 the result is `null`. So env beats ancestry beats argv.

**Process ancestry.** On Linux only, `/proc/<pid>/cmdline` is walked up to 5 ancestors (every read is guarded). Exact executable basenames are matched (`claude`, `codex`, `opencode`, `cursor-agent`, `jcode-*`, ...), including `node /path/to/codex` wrappers and path-like arguments, never lookalikes like `claude-explorer`.

**argv hints.** Known install/config directories in path-like argv tokens: `.claude/`, `.codex/`, `.config/opencode/`, `.jcode/`, `.gemini/`, `.aider/`.

## Guide

[Writing CLIs that behave well under an agent](docs/AGENT_FRIENDLY_CLI.md) covers non-TTY detection, `--json`, color, prompts, `--yes` and exit codes.

## License

MIT
