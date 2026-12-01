import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ClaudeAuthStatus } from './types.js';

export function resolveClaudeBinary(): string | null {
  const isWin = process.platform === 'win32';
  const candidates = isWin
    ? [
        path.join(os.homedir(), '.local', 'bin', 'claude.exe'),
        path.join(os.homedir(), '.local', 'bin', 'claude.cmd'),
        'claude',
      ]
    : [
        path.join(os.homedir(), '.local', 'bin', 'claude'),
        '/opt/homebrew/bin/claude',
        '/usr/local/bin/claude',
        'claude',
      ];

  for (const candidate of candidates) {
    if (candidate === 'claude') return 'claude';
    try {
      fs.accessSync(candidate, isWin ? fs.constants.F_OK : fs.constants.X_OK);
      return candidate;
    } catch {
      // try next
    }
  }
  return null;
}

export function buildCliPath(): string {
  const extraDirs =
    process.platform === 'win32'
      ? [path.join(os.homedir(), '.local', 'bin')]
      : [path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  const current = process.env.PATH ? [process.env.PATH] : [];
  return [...extraDirs, ...current].join(path.delimiter);
}

export function buildCliEnv(configDir?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: buildCliPath(),
    FORCE_COLOR: '0',
  };
  if (configDir) {
    env.CLAUDE_CONFIG_DIR = configDir;
  }
  return env;
}

function runExecFile(
  bin: string,
  args: string[],
  configDir?: string
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        timeout: 8000,
        env: buildCliEnv(configDir),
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

export async function getClaudeAuthStatus(configDir?: string): Promise<ClaudeAuthStatus> {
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
    const vRes = await runExecFile(bin, ['--version'], configDir);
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
    const { stdout } = await runExecFile(bin, ['auth', 'status'], configDir);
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
        email: typeof parsed.email === 'string' ? parsed.email : undefined,
        orgName: typeof parsed.orgName === 'string' ? parsed.orgName : undefined,
        subscriptionType:
          typeof parsed.subscriptionType === 'string' ? parsed.subscriptionType : undefined,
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
