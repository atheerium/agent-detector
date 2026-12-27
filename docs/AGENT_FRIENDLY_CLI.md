# Writing CLIs that behave well under an agent

AI coding agents run your CLI without a human at the keyboard. They cannot answer prompts, they may not render ANSI colors, and they parse stdout. A few small changes make your tool reliable for both agents and humans.

## 1. Detect the agent (or at least non-TTY)

```js
import { detect, isAgent } from 'agent-detector'

const underAgent = isAgent() || !process.stdout.isTTY
```

`isAgent()` is true when `detect()` finds an agent via environment variables, process ancestry, or argv. If you only care about interactivity, `!process.stdout.isTTY` catches pipes, CI, and agents that do not set a marker.

## 2. Plain output by default under an agent

- One record per line on stdout, diagnostics on stderr.
- No spinners, progress bars, box drawing, emoji, or cursor tricks.
- No ANSI color unless stdout is a TTY and the user asked for it. Honor `NO_COLOR` and `FORCE_COLOR` as well.

```js
const color = process.stdout.isTTY && !process.env.NO_COLOR && !underAgent
```

## 3. Offer `--json` and make it the agent default

`--json` should print one valid JSON document to stdout with nothing else. Errors go to stderr; the exit code still carries the outcome.

```js
const json = args.includes('--json') || (underAgent && !args.includes('--human'))
```

Return stable, documented shapes. Include the fields an agent needs to make its next decision; do not include color codes or prose around the JSON.

## 4. Never block on prompts under an agent

Prompts (`readline`, "Press enter to continue", TUI menus, paged output) hang agents until timeout. When `underAgent` or non-TTY:

- Skip confirmations or fail fast with a clear message and a non-zero exit code.
- Never page output; write everything (or support `--limit`).
- Prefer flags over interactive selection. Add `--yes` / `-y` for destructive or networked actions, and document exactly what it accepts.

```sh
my-tool deploy --yes --json
```

If `--yes` is missing under an agent, exit with code 2 and say which flag is required. Do not emit a prompt that waits forever.

## 5. Stable exit codes

Agents branch on exit status. Pick a small table and keep it forever:

| Code | Meaning |
| --- | --- |
| 0 | success |
| 1 | expected negative result (nothing found, check failed) |
| 2 | bad usage, missing required flag |
| 3+ | tool-specific failures, documented in `--help` |

Write the human-readable reason to stderr. An agent can read it without parsing a stack trace.

## 6. Make `--help` the contract

List every flag, default, environment variable, and exit code. Agents read `--help` before running a command. `my-tool --help` must exit 0, print plain text, and never prompt.

## 7. Put it together

```js
import { isAgent } from 'agent-detector'

const agent = isAgent() || !process.stdout.isTTY
const args = new Set(process.argv.slice(2))
const json = args.has('--json') || (agent && !args.has('--human'))
const assumeYes = args.has('--yes') || args.has('-y')

if (needsConfirmation && !assumeYes) {
  if (agent) {
    console.error('my-tool: pass --yes to confirm when not interactive')
    process.exit(2)
  }
  // ask the human
}

const result = run()
if (json) console.log(JSON.stringify(result))
else if (!agent) console.log(pretty(result)) // color + layout for humans
else console.log(plain(result))              // one line per record
process.exit(result.ok ? 0 : 1)
```

## Checklist

- [ ] Works with stdin/stdout piped
- [ ] `--json` prints only JSON on stdout
- [ ] No color when not a TTY, when `NO_COLOR` is set, or under an agent
- [ ] No prompts when under an agent; `--yes` exists for anything destructive
- [ ] No pagers, spinners, or progress bars when not a TTY
- [ ] Exit codes documented and stable
- [ ] `--help` exits 0 and is accurate
