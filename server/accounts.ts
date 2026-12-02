import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildCliEnv, getClaudeAuthStatus, resolveClaudeBinary } from './claude-bin.js';
import type { ClaudeAccountInfo } from './types.js';

const DEFAULT_CLAUDE_DIR = path.join(os.homedir(), '.claude');
const APP_STATE_DIR = path.join(os.homedir(), '.claude-code-web');
const ACCOUNTS_FILE = path.join(APP_STATE_DIR, 'accounts.json');
const ACCOUNTS_DIR = path.join(APP_STATE_DIR, 'accounts');

export interface ClaudeAccountRecord {
  id: string;
  name: string;
  configDir: string;
  createdAt: number;
}

interface AccountsStore {
  activeAccountId: string;
  autoFailover: boolean;
  accounts: ClaudeAccountRecord[];
}

function defaultAccountRecord(): ClaudeAccountRecord {
  return {
    id: 'default',
    name: 'Ana Hesap',
    configDir: DEFAULT_CLAUDE_DIR,
    createdAt: 0,
  };
}

function readStore(): AccountsStore {
  try {
    if (fs.existsSync(ACCOUNTS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf8')) as Partial<AccountsStore>;
      const list = Array.isArray(raw.accounts)
        ? raw.accounts.filter(
            (a): a is ClaudeAccountRecord =>
              Boolean(a && typeof a.id === 'string' && typeof a.name === 'string' && typeof a.configDir === 'string')
          )
        : [];
      const hasDefault = list.some((a) => a.id === 'default');
      const accounts = hasDefault ? list : [defaultAccountRecord(), ...list];
      const activeId =
        typeof raw.activeAccountId === 'string' && accounts.some((a) => a.id === raw.activeAccountId)
          ? raw.activeAccountId
          : 'default';
      return {
        activeAccountId: activeId,
        autoFailover: raw.autoFailover !== false,
        accounts,
      };
    }
  } catch {
    // fallback to default
  }

  return {
    activeAccountId: 'default',
    autoFailover: true,
    accounts: [defaultAccountRecord()],
  };
}

function writeStore(store: AccountsStore): void {
  fs.mkdirSync(APP_STATE_DIR, { recursive: true });
  fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(store, null, 2), 'utf8');
}

export function getAccountsConfig(): AccountsStore {
  return readStore();
}

export function getAccountById(id?: string): ClaudeAccountRecord | undefined {
  const store = readStore();
  if (!id) return store.accounts.find((a) => a.id === store.activeAccountId) ?? store.accounts[0];
  return store.accounts.find((a) => a.id === id);
}

export function getActiveAccount(): ClaudeAccountRecord {
  const store = readStore();
  return store.accounts.find((a) => a.id === store.activeAccountId) ?? store.accounts[0];
}

export function getAutoFailoverEnabled(): boolean {
  return readStore().autoFailover;
}

export function setActiveAccount(id: string): AccountsStore {
  const store = readStore();
  if (!store.accounts.some((a) => a.id === id)) {
    throw new Error('Hesap bulunamadı.');
  }
  store.activeAccountId = id;
  writeStore(store);
  return store;
}

export function setAutoFailover(enabled: boolean): AccountsStore {
  const store = readStore();
  store.autoFailover = enabled;
  writeStore(store);
  return store;
}

export async function listAccountsWithStatus(): Promise<{
  activeAccountId: string;
  autoFailover: boolean;
  accounts: ClaudeAccountInfo[];
}> {
  const store = readStore();
  const accounts = await Promise.all(
    store.accounts.map(async (acc) => ({
      id: acc.id,
      name: acc.name,
      configDir: acc.configDir,
      isDefault: acc.id === 'default',
      createdAt: acc.createdAt,
      auth: await getClaudeAuthStatus(acc.configDir),
    }))
  );
  return {
    activeAccountId: store.activeAccountId,
    autoFailover: store.autoFailover,
    accounts,
  };
}

async function copyDirIfExists(src: string, dest: string, overwrite = true): Promise<void> {
  if (!fs.existsSync(src)) return;
  await fsp.mkdir(dest, { recursive: true });
  const entries = await fsp.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyDirIfExists(s, d, overwrite);
    } else if (entry.isFile()) {
      if (overwrite || !fs.existsSync(d)) {
        await fsp.copyFile(s, d);
      }
    }
  }
}

function resolveUserPath(inputPath: string): string {
  const trimmed = inputPath.trim();
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.resolve(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

function normalizePathForCompare(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export async function createAccount(
  name: string,
  copySettingsFromDefault = true,
  customConfigDir?: string
): Promise<ClaudeAccountRecord> {
  const customTrimmed = typeof customConfigDir === 'string' ? customConfigDir.trim() : '';
  let resolvedCustomDir: string | null = null;

  if (customTrimmed) {
    resolvedCustomDir = resolveUserPath(customTrimmed);
    if (!fs.existsSync(resolvedCustomDir)) {
      throw new Error('Belirtilen klasör bulunamadı.');
    }
    const stat = await fsp.stat(resolvedCustomDir);
    if (!stat.isDirectory()) {
      throw new Error('Belirtilen yol bir klasör değil.');
    }
  }

  const trimmed =
    name.trim().slice(0, 60) ||
    (resolvedCustomDir ? path.basename(resolvedCustomDir).slice(0, 60) : '');
  if (!trimmed) throw new Error('Hesap adı boş olamaz.');

  const store = readStore();
  if (resolvedCustomDir) {
    const targetNorm = normalizePathForCompare(resolvedCustomDir);
    const duplicate = store.accounts.find(
      (a) => normalizePathForCompare(a.configDir) === targetNorm
    );
    if (duplicate) {
      throw new Error(`Bu klasör zaten "${duplicate.name}" hesabında kayıtlı.`);
    }
  }

  const slug = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24) || 'account';
  const id = `${slug}-${Date.now().toString(36).slice(-4)}`;
  const configDir = resolvedCustomDir ?? path.join(ACCOUNTS_DIR, id);

  if (!resolvedCustomDir) {
    await fsp.mkdir(configDir, { recursive: true });
  }

  if (copySettingsFromDefault && fs.existsSync(DEFAULT_CLAUDE_DIR)) {
    const overwrite = !resolvedCustomDir;
    // Copy non-credential configuration so MCPs, skills, commands, agents and CLAUDE.md work identically
    for (const fileName of ['settings.json', 'CLAUDE.md']) {
      const srcFile = path.join(DEFAULT_CLAUDE_DIR, fileName);
      const destFile = path.join(configDir, fileName);
      if (fs.existsSync(srcFile) && (overwrite || !fs.existsSync(destFile))) {
        await fsp.copyFile(srcFile, destFile).catch(() => {});
      }
    }
    for (const dirName of ['skills', 'commands', 'agents']) {
      await copyDirIfExists(
        path.join(DEFAULT_CLAUDE_DIR, dirName),
        path.join(configDir, dirName),
        overwrite
      ).catch(() => {});
    }
  }

  const record: ClaudeAccountRecord = {
    id,
    name: trimmed,
    configDir,
    createdAt: Date.now(),
  };
  store.accounts.push(record);
  writeStore(store);
  return record;
}

export async function deleteAccount(id: string): Promise<AccountsStore> {
  if (id === 'default') {
    throw new Error('Ana hesap silinemez.');
  }
  const store = readStore();
  const target = store.accounts.find((a) => a.id === id);
  if (!target) {
    throw new Error('Hesap bulunamadı.');
  }
  store.accounts = store.accounts.filter((a) => a.id !== id);
  if (store.activeAccountId === id) {
    store.activeAccountId = 'default';
  }
  writeStore(store);

  const resolvedAccountsRoot = path.resolve(ACCOUNTS_DIR);
  const resolvedTarget = path.resolve(target.configDir);
  if (resolvedTarget.startsWith(resolvedAccountsRoot + path.sep)) {
    await fsp.rm(resolvedTarget, { recursive: true, force: true }).catch(() => {});
  }
  return store;
}

export function startAccountLogin(id: string): { command: string } {
  const acc = getAccountById(id);
  if (!acc) throw new Error('Hesap bulunamadı.');
  const bin = resolveClaudeBinary();
  if (!bin) throw new Error('Claude Code CLI bulunamadı.');

  fs.mkdirSync(acc.configDir, { recursive: true });

  const child = spawn(bin, ['auth', 'login'], {
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
    env: buildCliEnv(acc.configDir),
  });
  child.unref();

  const command =
    process.platform === 'win32'
      ? `$env:CLAUDE_CONFIG_DIR="${acc.configDir}"; claude auth login`
      : `CLAUDE_CONFIG_DIR="${acc.configDir}" claude auth login`;

  return { command };
}

export function logoutAccount(id: string): Promise<void> {
  const acc = getAccountById(id);
  if (!acc) return Promise.reject(new Error('Hesap bulunamadı.'));
  const bin = resolveClaudeBinary();
  if (!bin) return Promise.reject(new Error('Claude Code CLI bulunamadı.'));

  return new Promise((resolve, reject) => {
    execFile(bin, ['auth', 'logout'], { timeout: 8000, env: buildCliEnv(acc.configDir) }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

export async function findNewestSessionLocation(
  sessionId: string,
  preferredProjectDirName?: string
): Promise<{
  account: ClaudeAccountRecord;
  projectDirName: string;
  filePath: string;
  mtimeMs: number;
} | null> {
  if (!sessionId || sessionId.includes('..') || sessionId.includes('/') || sessionId.includes('\\')) {
    return null;
  }

  const store = readStore();
  let best: {
    account: ClaudeAccountRecord;
    projectDirName: string;
    filePath: string;
    mtimeMs: number;
  } | null = null;

  for (const acc of store.accounts) {
    const projectsRoot = path.join(acc.configDir, 'projects');
    if (!fs.existsSync(projectsRoot)) continue;

    if (preferredProjectDirName) {
      const candidate = path.join(projectsRoot, preferredProjectDirName, `${sessionId}.jsonl`);
      try {
        const st = await fsp.stat(candidate);
        if (!best || st.mtimeMs > best.mtimeMs) {
          best = {
            account: acc,
            projectDirName: preferredProjectDirName,
            filePath: candidate,
            mtimeMs: st.mtimeMs,
          };
        }
        continue;
      } catch {
        // try scanning project dirs
      }
    }

    try {
      const dirs = await fsp.readdir(projectsRoot, { withFileTypes: true });
      for (const dir of dirs) {
        if (!dir.isDirectory()) continue;
        const candidate = path.join(projectsRoot, dir.name, `${sessionId}.jsonl`);
        try {
          const st = await fsp.stat(candidate);
          if (!best || st.mtimeMs > best.mtimeMs) {
            best = {
              account: acc,
              projectDirName: dir.name,
              filePath: candidate,
              mtimeMs: st.mtimeMs,
            };
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }

  return best;
}

/**
 * Copies the newest JSONL session (and any subagent folder) into targetAccount.configDir
 * so `claude --resume <sessionId>` under the target account immediately has full history.
 */
export async function syncSessionToAccount(
  sessionId: string,
  targetAccountId: string,
  preferredProjectDirName?: string
): Promise<{ synced: boolean; fromAccountName?: string; projectDirName?: string }> {
  const target = getAccountById(targetAccountId);
  if (!target) return { synced: false };

  const source = await findNewestSessionLocation(sessionId, preferredProjectDirName);
  if (!source) return { synced: false };

  if (path.resolve(source.account.configDir) === path.resolve(target.configDir)) {
    return { synced: false, projectDirName: source.projectDirName };
  }

  const destProjectDir = path.join(target.configDir, 'projects', source.projectDirName);
  await fsp.mkdir(destProjectDir, { recursive: true });

  const destFile = path.join(destProjectDir, `${sessionId}.jsonl`);
  let shouldCopy = true;
  try {
    const destStat = await fsp.stat(destFile);
    if (destStat.mtimeMs >= source.mtimeMs) {
      shouldCopy = false;
    }
  } catch {
    shouldCopy = true;
  }

  if (shouldCopy) {
    await fsp.copyFile(source.filePath, destFile);
  }

  const srcSubdir = path.join(path.dirname(source.filePath), sessionId);
  if (fs.existsSync(srcSubdir)) {
    const destSubdir = path.join(destProjectDir, sessionId);
    await copyDirIfExists(srcSubdir, destSubdir);
  }

  return {
    synced: shouldCopy,
    fromAccountName: source.account.name,
    projectDirName: source.projectDirName,
  };
}

export async function syncAllHistoryBetweenAccounts(
  sourceAccountId: string,
  targetAccountId: string
): Promise<{ copiedCount: number }> {
  const source = getAccountById(sourceAccountId);
  const target = getAccountById(targetAccountId);
  if (!source || !target) throw new Error('Kaynak veya hedef hesap bulunamadı.');
  if (source.id === target.id) return { copiedCount: 0 };

  const srcProjects = path.join(source.configDir, 'projects');
  if (!fs.existsSync(srcProjects)) return { copiedCount: 0 };

  let copiedCount = 0;
  const projectDirs = await fsp.readdir(srcProjects, { withFileTypes: true });
  for (const dir of projectDirs) {
    if (!dir.isDirectory()) continue;
    const srcDir = path.join(srcProjects, dir.name);
    const destDir = path.join(target.configDir, 'projects', dir.name);
    const files = await fsp.readdir(srcDir, { withFileTypes: true });

    for (const file of files) {
      if (!file.isFile() || !file.name.endsWith('.jsonl')) continue;
      const srcFile = path.join(srcDir, file.name);
      const destFile = path.join(destDir, file.name);
      const srcStat = await fsp.stat(srcFile);
      if (srcStat.size === 0) continue;

      let copyNeeded = true;
      try {
        const destStat = await fsp.stat(destFile);
        if (destStat.mtimeMs >= srcStat.mtimeMs) copyNeeded = false;
      } catch {
        copyNeeded = true;
      }

      if (copyNeeded) {
        await fsp.mkdir(destDir, { recursive: true });
        await fsp.copyFile(srcFile, destFile);
        copiedCount++;
      }

      const sid = file.name.slice(0, -6);
      const srcSub = path.join(srcDir, sid);
      if (fs.existsSync(srcSub)) {
        await copyDirIfExists(srcSub, path.join(destDir, sid));
      }
    }
  }

  return { copiedCount };
}
