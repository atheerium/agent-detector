#!/usr/bin/env node
import { detect, formatForAgent } from './index.js';

const USAGE = `agent-detector [--json] [--quiet]

  --json   print JSON (or null)
  --quiet  print nothing, use the exit code
  -h       show this help

Exit codes: 0 agent detected, 1 none, 2 bad usage
`;

function main(): number {
  const args = process.argv.slice(2);
  let json = false;
  let quiet = false;

  for (const arg of args) {
    if (arg === '--json') json = true;
    else if (arg === '--quiet' || arg === '-q') quiet = true;
    else if (arg === '--help' || arg === '-h') {
      process.stdout.write(USAGE);
      return 0;
    } else {
      process.stderr.write(`agent-detector: unknown option: ${arg}\n\n${USAGE}`);
      return 2;
    }
  }

  const result = detect();
  if (!quiet) process.stdout.write(`${formatForAgent(result, { json })}\n`);
  return result ? 0 : 1;
}

process.exitCode = main();
