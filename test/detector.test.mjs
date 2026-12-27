import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { detect, formatForAgent, isAgent } from '../dist/index.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CLI = path.join(ROOT, 'dist', 'cli.js');
const NO_PROC = path.join(ROOT, 'does-not-exist-proc');

// Options that isolate a test from the real environment, ancestry and argv.
function clean(extra = {}) {
  return {
    env: {},
    argv: ['node', 'cli.js'],
    ppid: 1,
    procRoot: NO_PROC,
    ...extra,
  };
}

function makeProc(t, entries) {
  const dir = mkdtempSync(path.join(tmpdir(), 'agent-detector-proc-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [pid, { cmdline, stat, comm }] of Object.entries(entries)) {
    mkdirSync(path.join(dir, pid), { recursive: true });
    if (cmdline !== undefined) {
      writeFileSync(path.join(dir, pid, 'cmdline'), cmdline);
    }
    if (stat !== undefined) {
      writeFileSync(path.join(dir, pid, 'stat'), stat);
    }
    if (comm !== undefined) {
      writeFileSync(path.join(dir, pid, 'comm'), comm);
    }
  }
  return dir;
}

function statLine(pid, comm, ppid) {
  return `${pid} (${comm}) S ${ppid} 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0\n`;
}

const ENV_FIXTURES = [
  ['claude-code', 'CLAUDECODE'],
  ['claude-code', 'CLAUDE_CODE_ENTRYPOINT'],
  ['claude-code', 'CLAUDE_CODE_SESSION_ID'],
  ['claude-code', 'CLAUDE_CODE'],
  ['claude-code', 'CLAUDE_SESSION_ID'],
  ['codex', 'CODEX_SANDBOX'],
  ['codex', 'CODEX_CI'],
  ['codex', 'CODEX_THREAD_ID'],
  ['codex', 'CODEX_MANAGED_BY_NPM'],
  ['codex', 'CODEX_MANAGED_PACKAGE_ROOT'],
  ['codex', 'CODEX_SANDBOX_NETWORK_DISABLED'],
  ['codex', 'CODEX_CLI'],
  ['opencode', 'OPENCODE'],
  ['opencode', 'OPENCODE_CLIENT'],
  ['opencode', 'OPENCODE_PID'],
  ['cursor', 'CURSOR_TRACE_ID'],
  ['cursor', 'CURSOR_AGENT'],
  ['cursor', 'CURSOR_CONVERSATION_ID'],
  ['gemini-cli', 'GEMINI_CLI'],
  ['aider', 'AIDER_SESSION'],
  ['cline', 'CLINE_WRAPPER_PATH'],
  ['jcode', 'JCODE_SESSION_ID'],
  ['jcode', 'JCODE_ACTIVE_PROVIDER'],
];

test('each env signal fixture maps to its expected agent', () => {
  for (const [agent, name] of ENV_FIXTURES) {
    const result = detect(clean({ env: { [name]: '1' } }));
    assert.ok(result, `${name} should detect ${agent}`);
    assert.equal(result.agent, agent, `${name} -> ${agent}`);
    assert.equal(result.confidence, 0.75);
    assert.ok(result.evidence.includes(`env:${name}`));
  }
});

test('covers at least six distinct agents', () => {
  const found = new Set(ENV_FIXTURES.map(([agent]) => agent));
  assert.ok(found.size >= 6, `only ${found.size} agents covered`);
});

test('clean env returns null', () => {
  assert.equal(detect(clean()), null);
  assert.equal(isAgent(clean()), false);
});

test('empty, whitespace and unrelated env vars do not match', () => {
  const env = {
    CLAUDECODE: '',
    CODEX_SANDBOX: '   ',
    OPENCODE: undefined,
    PATH: '/usr/bin',
    HOME: '/home/someone',
    CODEX_HOME: '/home/someone/.codex', // config dir, not a runtime marker
    OPENCODE_API_KEY: 'x',
  };
  assert.equal(detect(clean({ env })), null);
});

test('generic AI_AGENT and AGENT resolve aliases and custom names', () => {
  assert.equal(detect(clean({ env: { AI_AGENT: 'claude' } }))?.agent, 'claude-code');
  assert.equal(detect(clean({ env: { AGENT: 'codex' } }))?.agent, 'codex');
  assert.equal(detect(clean({ env: { AI_AGENT: 'github-copilot' } }))?.agent, 'github-copilot');
  assert.equal(detect(clean({ env: { AI_AGENT: 'gemini-cli' } }))?.agent, 'gemini-cli');
  assert.equal(detect(clean({ env: { AGENT: 'cursor' } }))?.agent, 'cursor');

  const custom = detect(clean({ env: { AI_AGENT: 'My Agent!' } }));
  assert.equal(custom?.agent, 'my-agent');
  assert.equal(custom?.confidence, 0.5);
  assert.ok(custom?.evidence.includes('env:AI_AGENT=my-agent'));
});

test('generic env loses to a specific env signal', () => {
  const result = detect(clean({ env: { AI_AGENT: 'codex', CLAUDECODE: '1' } }));
  assert.equal(result?.agent, 'claude-code');
});

test('unreadable /proc path does not crash', () => {
  assert.equal(detect(clean({ ppid: 4242, procRoot: path.join(ROOT, 'package.json') })), null);
  assert.equal(detect(clean({ ppid: 4242, procRoot: NO_PROC })), null);
});

test('malformed /proc entries do not crash', (t) => {
  const dir = makeProc(t, {
    10: { cmdline: 'node\0', stat: 'garbage' },
    11: { cmdline: Buffer.from([0xff, 0xfe, 0x00, 0x41]), stat: statLine(11, 'x', 1) },
    12: { stat: statLine(12, 'claude', 13) },
    13: { cmdline: 'claude\0' },
  });
  assert.doesNotThrow(() => detect(clean({ ppid: 10, procRoot: dir })));
  assert.doesNotThrow(() => detect(clean({ ppid: 11, procRoot: dir })));
  assert.doesNotThrow(() => detect(clean({ ppid: 10, procRoot: dir, maxDepth: -5 })));
  assert.doesNotThrow(() => detect(clean({ ppid: 10, procRoot: dir, maxDepth: Number.NaN })));
});

test('process ancestry detects an agent up the parent chain', (t) => {
  const dir = makeProc(t, {
    100: { cmdline: 'bash\0-lc\0npm test\0', stat: statLine(100, 'bash', 200) },
    200: { cmdline: '/usr/local/bin/claude\0--print\0hi\0', stat: statLine(200, 'claude', 1) },
  });
  const result = detect(clean({ ppid: 100, procRoot: dir }));
  assert.equal(result?.agent, 'claude-code');
  assert.equal(result?.confidence, 0.55);
  assert.ok(result?.evidence.includes('process:claude (pid 200)'));
});

test('process ancestry handles node wrappers and jcode binaries', (t) => {
  const dir = makeProc(t, {
    300: { cmdline: 'node\0/usr/local/bin/codex\0', stat: statLine(300, 'node', 1) },
    301: { cmdline: 'node\0/usr/local/bin/opencode\0', stat: statLine(301, 'node', 1) },
    302: {
      cmdline: '/home/u/.jcode/builds/versions/1.0/jcode-linux-x86_64.bin\0run\0',
      stat: statLine(302, 'jcode-linux-x86', 1),
    },
  });
  assert.equal(detect(clean({ ppid: 300, procRoot: dir }))?.agent, 'codex');
  assert.equal(detect(clean({ ppid: 301, procRoot: dir }))?.agent, 'opencode');
  assert.equal(detect(clean({ ppid: 302, procRoot: dir }))?.agent, 'jcode');
});

test('process ancestry ignores lookalike names and plain arguments', (t) => {
  const dir = makeProc(t, {
    400: { cmdline: 'bash\0-c\0echo claude\0', stat: statLine(400, 'bash', 1) },
    401: { cmdline: 'node\0/tmp/claude-explorer/index.js\0', stat: statLine(401, 'node', 1) },
    402: { cmdline: '/tmp/my-claude-wrapper\0', stat: statLine(402, 'my-claude-wrapper', 1) },
  });
  assert.equal(detect(clean({ ppid: 400, procRoot: dir })), null);
  assert.equal(detect(clean({ ppid: 401, procRoot: dir })), null);
  assert.equal(detect(clean({ ppid: 402, procRoot: dir })), null);
});

test('process ancestry stops on pid cycles', (t) => {
  const dir = makeProc(t, {
    500: { cmdline: 'bash\0', stat: statLine(500, 'bash', 501) },
    501: { cmdline: 'bash\0', stat: statLine(501, 'bash', 500) },
  });
  assert.equal(detect(clean({ ppid: 500, procRoot: dir, maxDepth: 16 })), null);
});

test('argv hints detect known paths and binaries', () => {
  const claude = detect(clean({ argv: ['node', '/home/u/.claude/plugins/guard.js'] }));
  assert.equal(claude?.agent, 'claude-code');
  assert.equal(claude?.confidence, 0.4);
  assert.ok(claude?.evidence.includes('argv:.claude'));

  const codex = detect(clean({ argv: ['node', 'C:\\Users\\u\\.codex\\scripts\\x.js'] }));
  assert.equal(codex?.agent, 'codex');

  const opencode = detect(clean({ argv: ['node', '/home/u/.config/opencode/plugin.js'] }));
  assert.equal(opencode?.agent, 'opencode');

  const binary = detect(clean({ argv: ['/usr/local/bin/opencode', '--help'] }));
  assert.equal(binary?.agent, 'opencode');
  assert.ok(binary?.evidence.includes('argv:opencode'));
});

test('argv alone does not match unrelated paths', () => {
  assert.equal(detect(clean({ argv: ['node', '/home/u/project/claude-explorer/index.js'] })), null);
  assert.equal(detect(clean({ argv: ['node', 'https://example.com/.claude/x'] })), null);
});

test('precedence: env beats ancestry and argv', (t) => {
  const dir = makeProc(t, {
    600: { cmdline: '/usr/local/bin/codex\0', stat: statLine(600, 'codex', 1) },
  });
  const result = detect(
    clean({
      env: { CLAUDECODE: '1' },
      ppid: 600,
      procRoot: dir,
      argv: ['node', '/home/u/.config/opencode/plugin.js'],
    }),
  );
  assert.equal(result?.agent, 'claude-code');
});

test('multiple signals for one agent raise confidence, capped at 0.95', () => {
  const two = detect(clean({ env: { CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli' } }));
  assert.equal(two?.agent, 'claude-code');
  assert.equal(two?.confidence, 0.95);
  assert.equal(two?.evidence.length, 2);

  const many = detect(
    clean({
      env: {
        CLAUDECODE: '1',
        CLAUDE_CODE_ENTRYPOINT: 'cli',
        CLAUDE_CODE_SESSION_ID: 's',
        CLAUDE_CODE: '1',
        AI_AGENT: 'claude',
      },
    }),
  );
  assert.equal(many?.confidence, 0.95);
  assert.ok((many?.evidence.length ?? 0) >= 4);
});

test('detect never throws on weird options and env values', () => {
  const huge = 'x'.repeat(2_000_000);
  const weirdEnvs = [
    { CLAUDECODE: '\0\0\0' },
    { CLAUDECODE: '1'.repeat(100_000) },
    { AI_AGENT: huge },
    { AI_AGENT: '\u0000\u{1F600}\uFEFF' },
    { AGENT: '---' },
    { OPENCODE: 'true', CODEX_CI: 'yes', GEMINI_CLI: '0' },
    Object.create(null),
    new Proxy({}, { get() { throw new Error('boom'); } }),
  ];
  for (const env of weirdEnvs) {
    assert.doesNotThrow(() => detect(clean({ env })));
  }
  assert.equal(detect(clean({ env: { AI_AGENT: huge } }))?.agent.length, 40);
  assert.doesNotThrow(() => detect(undefined));
  assert.doesNotThrow(() => detect({}));
  assert.doesNotThrow(() =>
    detect({ env: 42, argv: 'nope', ppid: 'x', procRoot: 7, maxDepth: {} }),
  );
});

test('isAgent mirrors detect', () => {
  assert.equal(isAgent(clean({ env: { CODEX_SANDBOX: '1' } })), true);
  assert.equal(isAgent(clean()), false);
  assert.doesNotThrow(() => isAgent(new Proxy({}, { get() { throw new Error('boom'); } })));
});

test('formatForAgent formats text and JSON, including null', () => {
  assert.equal(formatForAgent(null), 'agent: none');
  assert.equal(formatForAgent(null, { json: true }), 'null');

  const result = detect(clean({ env: { OPENCODE: '1' } }));
  const text = formatForAgent(result);
  assert.match(text, /^agent: opencode \(confidence 0\.75; evidence: env:OPENCODE\)$/);
  assert.deepEqual(JSON.parse(formatForAgent(result, { json: true })), result);
});

function runCli(args, env = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', ...env },
  });
}

test('CLI --json reports the agent and exits 0', () => {
  const run = runCli(['--json'], { CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli' });
  assert.equal(run.status, 0);
  const parsed = JSON.parse(run.stdout);
  assert.equal(parsed.agent, 'claude-code');
  assert.ok(parsed.evidence.includes('env:CLAUDECODE'));
});

test('CLI default output is one plain line', () => {
  const run = runCli([], { GEMINI_CLI: '1' });
  assert.equal(run.status, 0);
  assert.match(run.stdout, /^agent: gemini-cli \(confidence 0\.75/);
  assert.equal(run.stdout.trim().split('\n').length, 1);
});

test('CLI --quiet prints nothing and uses exit code', () => {
  const hit = runCli(['--quiet'], { OPENCODE: '1' });
  assert.equal(hit.status, 0);
  assert.equal(hit.stdout, '');

  const run = runCli(['--json', '--quiet'], { CODEX_CI: '1' });
  assert.equal(run.status, 0);
  assert.equal(run.stdout, '');
});

test('CLI --help and invalid options', () => {
  const help = runCli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--json/);

  const bad = runCli(['--nope']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /unknown option: --nope/);
  assert.equal(bad.stdout, '');
});
