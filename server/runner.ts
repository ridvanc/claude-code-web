import { spawn, execFile, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WebSocket } from 'ws';
import type { ClaudeAuthStatus } from './types.js';

export interface RunPromptOptions {
  runId: string;
  prompt: string;
  cwd: string;
  resumeSessionId?: string;
  forkSession?: boolean;
  model?: string;
  effort?: string;
  permissionMode?: string;
}

const activeRuns = new Map<string, ChildProcess>();

export function resolveClaudeBinary(): string | null {
  const candidates = [
    path.join(os.homedir(), '.local', 'bin', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
    'claude',
  ];

  for (const candidate of candidates) {
    if (candidate === 'claude') return 'claude';
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // try next
    }
  }
  return null;
}

function runExecFile(bin: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        timeout: 8000,
        env: {
          ...process.env,
          PATH: `${path.join(os.homedir(), '.local', 'bin')}:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ''}`,
        },
      },
      (err, stdout, stderr) => {
        if (err && !stdout) {
          reject(err);
          return;
        }
        resolve({ stdout, stderr });
      }
    );
  });
}

export async function getClaudeAuthStatus(): Promise<ClaudeAuthStatus> {
  const bin = resolveClaudeBinary();
  if (!bin) {
    return {
      loggedIn: false,
      authMethod: 'none',
      apiProvider: 'unknown',
      cliAvailable: false,
      error: 'Claude Code CLI bulunamadı (~/.local/bin/claude veya PATH).',
    };
  }

  let cliVersion: string | undefined;
  try {
    const vRes = await runExecFile(bin, ['--version']);
    cliVersion = vRes.stdout.trim();
  } catch {
    return {
      loggedIn: false,
      authMethod: 'none',
      apiProvider: 'unknown',
      cliAvailable: false,
      error: 'Claude Code CLI çalıştırılamadı.',
    };
  }

  try {
    const { stdout } = await runExecFile(bin, ['auth', 'status']);
    const firstBrace = stdout.indexOf('{');
    const lastBrace = stdout.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const parsed = JSON.parse(stdout.slice(firstBrace, lastBrace + 1)) as Record<
        string,
        unknown
      >;
      return {
        loggedIn: Boolean(parsed.loggedIn),
        authMethod: String(parsed.authMethod ?? 'none'),
        apiProvider: String(parsed.apiProvider ?? 'firstParty'),
        projectsDirectory:
          typeof parsed.projectsDirectory === 'string' ? parsed.projectsDirectory : undefined,
        configDirectory:
          typeof parsed.configDirectory === 'string' ? parsed.configDirectory : undefined,
        loginExpiresAt:
          typeof parsed.loginExpiresAt === 'string' || parsed.loginExpiresAt === null
            ? (parsed.loginExpiresAt as string | null)
            : null,
        cliAvailable: true,
        cliVersion,
      };
    }
  } catch (err) {
    return {
      loggedIn: false,
      authMethod: 'none',
      apiProvider: 'unknown',
      cliAvailable: true,
      cliVersion,
      error: err instanceof Error ? err.message : 'Auth status okunamadı',
    };
  }

  return {
    loggedIn: false,
    authMethod: 'none',
    apiProvider: 'unknown',
    cliAvailable: true,
    cliVersion,
  };
}

function sendWs(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function startClaudeRun(ws: WebSocket, opts: RunPromptOptions): void {
  const bin = resolveClaudeBinary();
  if (!bin) {
    sendWs(ws, {
      type: 'run_error',
      runId: opts.runId,
      error: 'Claude Code CLI bulunamadı.',
    });
    return;
  }

  const workingDir = opts.cwd && fs.existsSync(opts.cwd) ? opts.cwd : os.homedir();
  const args: string[] = [
    '-p',
    opts.prompt,
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
  ];

  if (opts.resumeSessionId) {
    args.push('--resume', opts.resumeSessionId);
    if (opts.forkSession) {
      args.push('--fork-session');
    }
  }
  if (opts.model && opts.model !== 'default') {
    args.push('--model', opts.model);
  }
  if (opts.effort && opts.effort !== 'default') {
    args.push('--effort', opts.effort);
  }
  if (opts.permissionMode && opts.permissionMode !== 'default') {
    args.push('--permission-mode', opts.permissionMode);
  }

  const env = {
    ...process.env,
    PATH: `${path.join(os.homedir(), '.local', 'bin')}:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ''}`,
    FORCE_COLOR: '0',
  };

  const child = spawn(bin, args, {
    cwd: workingDir,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  activeRuns.set(opts.runId, child);
  sendWs(ws, {
    type: 'run_started',
    runId: opts.runId,
    cwd: workingDir,
    resumeSessionId: opts.resumeSessionId ?? null,
  });

  let stdoutBuffer = '';
  let capturedSessionId: string | null = opts.resumeSessionId ?? null;

  child.stdout?.on('data', (chunk: Buffer) => {
    stdoutBuffer += chunk.toString('utf8');
    let newlineIdx: number;
    while ((newlineIdx = stdoutBuffer.indexOf('\n')) !== -1) {
      const rawLine = stdoutBuffer.slice(0, newlineIdx).trim();
      stdoutBuffer = stdoutBuffer.slice(newlineIdx + 1);
      if (!rawLine) continue;
      try {
        const event = JSON.parse(rawLine) as Record<string, unknown>;
        if (typeof event.session_id === 'string' && event.session_id) {
          capturedSessionId = event.session_id;
        }
        sendWs(ws, {
          type: 'claude_event',
          runId: opts.runId,
          event,
        });
      } catch {
        sendWs(ws, {
          type: 'run_log',
          runId: opts.runId,
          text: rawLine,
        });
      }
    }
  });

  child.stderr?.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8').trim();
    if (text) {
      sendWs(ws, {
        type: 'run_stderr',
        runId: opts.runId,
        text,
      });
    }
  });

  child.on('error', (err) => {
    activeRuns.delete(opts.runId);
    sendWs(ws, {
      type: 'run_error',
      runId: opts.runId,
      error: err.message,
    });
  });

  child.on('close', (code, signal) => {
    activeRuns.delete(opts.runId);
    if (stdoutBuffer.trim()) {
      try {
        const event = JSON.parse(stdoutBuffer.trim()) as Record<string, unknown>;
        if (typeof event.session_id === 'string' && event.session_id) {
          capturedSessionId = event.session_id;
        }
        sendWs(ws, {
          type: 'claude_event',
          runId: opts.runId,
          event,
        });
      } catch {
        // ignore trailing non-json
      }
    }

    sendWs(ws, {
      type: 'run_finished',
      runId: opts.runId,
      exitCode: code,
      signal,
      sessionId: capturedSessionId,
    });
  });
}

export function stopClaudeRun(runId: string): boolean {
  const child = activeRuns.get(runId);
  if (!child) return false;
  child.kill('SIGINT');
  setTimeout(() => {
    if (!child.killed && activeRuns.has(runId)) {
      child.kill('SIGTERM');
    }
  }, 2000);
  return true;
}
