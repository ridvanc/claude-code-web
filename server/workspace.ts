import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getActiveAccount } from './accounts.js';
import { buildCliEnv, resolveClaudeBinary } from './claude-bin.js';

const CLAUDE_DIR = path.join(os.homedir(), '.claude');

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-server',
  '.next',
  '.nuxt',
  '.cache',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  'target',
]);

export interface WorkspaceFileItem {
  path: string;
  name: string;
  isDir: boolean;
}

export interface SlashDiscoveryItem {
  name: string;
  description: string;
  source: 'project' | 'global';
  kind: 'skill' | 'command' | 'agent';
  filePath: string;
}

export interface GitStatusInfo {
  isRepo: boolean;
  branch: string | null;
  files: { status: string; path: string }[];
  error?: string;
}

export interface McpServerItem {
  name: string;
  target: string;
  status: string;
  connected: boolean;
}

export interface PluginItem {
  id: string;
  version: string;
  scope: string;
  enabled: boolean;
  note?: string;
}

function runCommandAsync(
  bin: string,
  args: string[],
  cwd?: string,
  timeout = 12000,
  configDir?: string
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      {
        cwd: cwd && fs.existsSync(cwd) ? cwd : undefined,
        timeout,
        maxBuffer: 1024 * 1024 * 2,
        env: buildCliEnv(configDir),
      },
      (err, stdout, stderr) => {
        const code =
          err && typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
            ? Number((err as NodeJS.ErrnoException & { code?: unknown }).code)
            : err
              ? 1
              : 0;
        resolve({ stdout: stdout ?? '', stderr: stderr ?? '', exitCode: code });
      }
    );
  });
}

export async function searchWorkspaceFiles(
  cwd: string,
  query = '',
  limit = 60
): Promise<WorkspaceFileItem[]> {
  if (!cwd || !fs.existsSync(cwd)) return [];
  const q = query.trim().toLowerCase().replace(/\\/g, '/');
  const results: WorkspaceFileItem[] = [];
  const queue: string[] = [''];
  let scanned = 0;
  const MAX_SCAN = 3000;

  while (queue.length > 0 && scanned < MAX_SCAN) {
    const relDir = queue.shift()!;
    const absDir = relDir ? path.join(cwd, relDir) : cwd;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(absDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (scanned >= MAX_SCAN) break;
      scanned++;
      if (IGNORED_DIRS.has(entry.name)) continue;

      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
      const isDir = entry.isDirectory();

      if (isDir) {
        queue.push(relPath);
      }

      if (!q || relPath.toLowerCase().includes(q) || entry.name.toLowerCase().includes(q)) {
        results.push({ path: relPath, name: entry.name, isDir });
      }

      if (results.length >= limit * 3 && q) {
        // Enough candidates for sorting
        break;
      }
    }
  }

  results.sort((a, b) => {
    if (q) {
      const aStarts = a.name.toLowerCase().startsWith(q) ? 0 : 1;
      const bStarts = b.name.toLowerCase().startsWith(q) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
    }
    if (a.isDir !== b.isDir) return a.isDir ? 1 : -1;
    return a.path.localeCompare(b.path);
  });

  return results.slice(0, limit);
}

function parseFrontmatter(content: string): { name?: string; description?: string } {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const yaml = match[1];
  const nameMatch = yaml.match(/^name:\s*["']?(.+?)["']?\s*$/m);
  const descMatch = yaml.match(/^description:\s*["']?(.+?)["']?\s*$/m);
  return {
    name: nameMatch?.[1]?.trim(),
    description: descMatch?.[1]?.trim(),
  };
}

async function scanMarkdownDir(
  dir: string,
  source: 'project' | 'global',
  kind: 'skill' | 'command' | 'agent'
): Promise<SlashDiscoveryItem[]> {
  if (!fs.existsSync(dir)) return [];
  const items: SlashDiscoveryItem[] = [];

  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (kind === 'skill' && entry.isDirectory()) {
        const skillFile = path.join(fullPath, 'SKILL.md');
        if (fs.existsSync(skillFile)) {
          const text = await fsp.readFile(skillFile, 'utf8').catch(() => '');
          const meta = parseFrontmatter(text);
          items.push({
            name: meta.name || entry.name,
            description: meta.description || 'Özel skill',
            source,
            kind,
            filePath: skillFile,
          });
        }
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        const text = await fsp.readFile(fullPath, 'utf8').catch(() => '');
        const meta = parseFrontmatter(text);
        const base = entry.name.replace(/\.md$/i, '');
        items.push({
          name: meta.name || base,
          description: meta.description || (kind === 'agent' ? 'Özel subagent' : 'Özel komut'),
          source,
          kind,
          filePath: fullPath,
        });
      }
    }
  } catch {
    // ignore unreadable directory
  }

  return items;
}

export async function discoverSlashItems(cwd?: string): Promise<SlashDiscoveryItem[]> {
  const tasks: Promise<SlashDiscoveryItem[]>[] = [
    scanMarkdownDir(path.join(CLAUDE_DIR, 'skills'), 'global', 'skill'),
    scanMarkdownDir(path.join(CLAUDE_DIR, 'commands'), 'global', 'command'),
    scanMarkdownDir(path.join(CLAUDE_DIR, 'agents'), 'global', 'agent'),
  ];

  if (cwd && fs.existsSync(cwd)) {
    tasks.push(
      scanMarkdownDir(path.join(cwd, '.claude', 'skills'), 'project', 'skill'),
      scanMarkdownDir(path.join(cwd, '.claude', 'commands'), 'project', 'command'),
      scanMarkdownDir(path.join(cwd, '.claude', 'agents'), 'project', 'agent')
    );
  }

  const all = (await Promise.all(tasks)).flat();
  const seen = new Set<string>();
  const deduped: SlashDiscoveryItem[] = [];
  // Project items first if duplicate name
  all.sort((a, b) => (a.source === b.source ? 0 : a.source === 'project' ? -1 : 1));
  for (const item of all) {
    const key = `${item.kind}:${item.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }
  return deduped;
}

export async function getGitStatus(cwd: string): Promise<GitStatusInfo> {
  if (!cwd || !fs.existsSync(cwd)) {
    return { isRepo: false, branch: null, files: [] };
  }

  const res = await runCommandAsync('git', ['status', '--short', '--branch'], cwd, 5000);
  if (res.exitCode !== 0 && !res.stdout) {
    return { isRepo: false, branch: null, files: [] };
  }

  const lines = res.stdout.split(/\r?\n/).filter(Boolean);
  let branch: string | null = null;
  const files: { status: string; path: string }[] = [];

  for (const line of lines) {
    if (line.startsWith('## ')) {
      const rawBranch = line.slice(3).trim();
      branch = rawBranch.split('...')[0].replace(/^No commits yet on /, '').trim();
    } else if (line.length >= 4) {
      files.push({
        status: line.slice(0, 2).trim() || 'M',
        path: line.slice(3).trim(),
      });
    }
  }

  return { isRepo: true, branch, files };
}

export async function readClaudeMdFiles(cwd?: string): Promise<{
  globalPath: string;
  globalExists: boolean;
  globalContent: string;
  projectPath: string | null;
  projectExists: boolean;
  projectContent: string;
}> {
  const globalPath = path.join(CLAUDE_DIR, 'CLAUDE.md');
  let globalExists = false;
  let globalContent = '';
  try {
    globalContent = await fsp.readFile(globalPath, 'utf8');
    globalExists = true;
  } catch {
    globalExists = false;
  }

  const projectPath = cwd && fs.existsSync(cwd) ? path.join(cwd, 'CLAUDE.md') : null;
  let projectExists = false;
  let projectContent = '';
  if (projectPath) {
    try {
      projectContent = await fsp.readFile(projectPath, 'utf8');
      projectExists = true;
    } catch {
      projectExists = false;
    }
  }

  return {
    globalPath,
    globalExists,
    globalContent,
    projectPath,
    projectExists,
    projectContent,
  };
}

export async function writeClaudeMdFile(
  scope: 'global' | 'project',
  cwd: string | undefined,
  content: string
): Promise<{ path: string }> {
  if (scope === 'global') {
    const globalPath = path.join(CLAUDE_DIR, 'CLAUDE.md');
    await fsp.mkdir(CLAUDE_DIR, { recursive: true });
    await fsp.writeFile(globalPath, content, 'utf8');
    return { path: globalPath };
  }

  if (!cwd || !fs.existsSync(cwd)) {
    throw new Error('Geçerli bir proje klasörü seçilmedi.');
  }
  const projectPath = path.join(cwd, 'CLAUDE.md');
  await fsp.writeFile(projectPath, content, 'utf8');
  return { path: projectPath };
}

export async function listMcpServers(): Promise<{ servers: McpServerItem[]; raw: string }> {
  const bin = resolveClaudeBinary();
  if (!bin) throw new Error('Claude Code CLI bulunamadı.');

  const { stdout, stderr } = await runCommandAsync(
    bin,
    ['mcp', 'list'],
    undefined,
    20000,
    getActiveAccount().configDir
  );
  const raw = (stdout || stderr).trim();
  const servers: McpServerItem[] = [];

  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('Checking MCP')) continue;
    const sepIdx = trimmed.indexOf(': ');
    if (sepIdx === -1) continue;
    const name = trimmed.slice(0, sepIdx).trim();
    const rest = trimmed.slice(sepIdx + 2).trim();
    const dashIdx = rest.lastIndexOf(' - ');
    const target = dashIdx !== -1 ? rest.slice(0, dashIdx).trim() : rest;
    const status = dashIdx !== -1 ? rest.slice(dashIdx + 3).trim() : 'Bilinmiyor';
    const connected = /connected/i.test(status) || status.includes('✓') || status.includes('√');
    servers.push({ name, target, status, connected });
  }

  return { servers, raw };
}

export async function listPlugins(): Promise<{ plugins: PluginItem[]; raw: string }> {
  const bin = resolveClaudeBinary();
  if (!bin) throw new Error('Claude Code CLI bulunamadı.');

  const { stdout, stderr } = await runCommandAsync(
    bin,
    ['plugin', 'list'],
    undefined,
    12000,
    getActiveAccount().configDir
  );
  const raw = (stdout || stderr).trim();
  const plugins: PluginItem[] = [];
  let current: PluginItem | null = null;

  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('Installed plugins')) continue;
    if (trimmed.startsWith('> ')) {
      if (current) plugins.push(current);
      current = {
        id: trimmed.slice(2).trim(),
        version: '',
        scope: 'user',
        enabled: false,
      };
    } else if (current) {
      if (trimmed.startsWith('Version:')) {
        current.version = trimmed.replace('Version:', '').trim();
      } else if (trimmed.startsWith('Scope:')) {
        current.scope = trimmed.replace('Scope:', '').trim();
      } else if (trimmed.startsWith('Status:')) {
        const st = trimmed.replace('Status:', '').trim();
        current.enabled = /enabled/i.test(st);
      } else if (trimmed.startsWith('Note:')) {
        current.note = trimmed.replace('Note:', '').trim();
      }
    }
  }
  if (current) plugins.push(current);

  return { plugins, raw };
}

export async function togglePlugin(
  pluginId: string,
  enable: boolean,
  cwd?: string
): Promise<{ ok: boolean; output: string }> {
  const bin = resolveClaudeBinary();
  if (!bin) throw new Error('Claude Code CLI bulunamadı.');
  const sub = enable ? 'enable' : 'disable';
  const { stdout, stderr, exitCode } = await runCommandAsync(
    bin,
    ['plugin', sub, pluginId],
    cwd,
    12000,
    getActiveAccount().configDir
  );
  return { ok: exitCode === 0, output: (stdout || stderr).trim() };
}

export async function runClaudeDoctor(cwd?: string): Promise<{ output: string }> {
  const bin = resolveClaudeBinary();
  if (!bin) throw new Error('Claude Code CLI bulunamadı.');
  const { stdout, stderr } = await runCommandAsync(
    bin,
    ['doctor'],
    cwd,
    15000,
    getActiveAccount().configDir
  );
  return { output: (stdout || stderr).trim() || 'Çıktı yok.' };
}

export async function getGitDiff(
  cwd: string,
  filePath?: string
): Promise<{ diff: string; isUntracked: boolean }> {
  if (!cwd || !fs.existsSync(cwd)) {
    return { diff: '', isUntracked: false };
  }

  const targetArgs = filePath ? ['--', filePath] : [];
  const headDiff = await runCommandAsync('git', ['diff', 'HEAD', ...targetArgs], cwd, 8000);
  if (headDiff.exitCode === 0 && headDiff.stdout.trim()) {
    return { diff: headDiff.stdout, isUntracked: false };
  }

  // Fallback for repos with no initial commit or unstaged/staged split
  const unstaged = await runCommandAsync('git', ['diff', ...targetArgs], cwd, 8000);
  const staged = await runCommandAsync('git', ['diff', '--cached', ...targetArgs], cwd, 8000);
  const combined = [staged.stdout.trim(), unstaged.stdout.trim()].filter(Boolean).join('\n');
  if (combined) {
    return { diff: combined, isUntracked: false };
  }

  // Check if file is untracked and readable inside cwd
  if (filePath) {
    const resolvedRoot = path.resolve(cwd);
    const resolvedFile = path.resolve(cwd, filePath);
    if (
      resolvedFile.startsWith(resolvedRoot + path.sep) &&
      fs.existsSync(resolvedFile) &&
      fs.statSync(resolvedFile).isFile()
    ) {
      try {
        const raw = await fsp.readFile(resolvedFile, 'utf8');
        const lines = raw.slice(0, 40000).split(/\r?\n/);
        const formatted = [
          `--- /dev/null`,
          `+++ b/${filePath}`,
          `@@ -0,0 +1,${lines.length} @@`,
          ...lines.map((l) => `+${l}`),
        ].join('\n');
        return { diff: formatted, isUntracked: true };
      } catch {
        return { diff: '', isUntracked: true };
      }
    }
  }

  return { diff: '', isUntracked: false };
}

export async function getProjectScripts(
  cwd: string
): Promise<{ name: string; command: string }[]> {
  if (!cwd || !fs.existsSync(cwd)) return [];
  const pkgPath = path.join(cwd, 'package.json');
  if (!fs.existsSync(pkgPath)) return [];
  try {
    const raw = await fsp.readFile(pkgPath, 'utf8');
    const pkg = JSON.parse(raw) as { scripts?: Record<string, string> };
    if (!pkg.scripts || typeof pkg.scripts !== 'object') return [];
    return Object.entries(pkg.scripts).map(([name, command]) => ({
      name,
      command: String(command),
    }));
  } catch {
    return [];
  }
}

export function runWorkspaceCommand(
  cwd: string,
  command: string,
  timeoutMs = 60000
): Promise<{ exitCode: number | null; stdout: string; stderr: string; durationMs: number }> {
  return new Promise((resolve, reject) => {
    if (!cwd || !fs.existsSync(cwd)) {
      reject(new Error('Geçerli bir çalışma klasörü seçilmedi.'));
      return;
    }
    const trimmed = command.trim();
    if (!trimmed) {
      reject(new Error('Komut boş olamaz.'));
      return;
    }

    const start = Date.now();
    const MAX_OUT = 256 * 1024;
    let stdout = '';
    let stderr = '';
    let finished = false;

    const child = spawn(trimmed, {
      cwd,
      shell: true,
      env: { ...process.env, FORCE_COLOR: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const timer = setTimeout(() => {
      if (!finished) {
        child.kill('SIGTERM');
        stderr += `\n[Zaman aşımı: ${Math.round(timeoutMs / 1000)} sn]`;
      }
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUT) {
        stdout += chunk.toString('utf8').slice(0, MAX_OUT - stdout.length);
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_OUT) {
        stderr += chunk.toString('utf8').slice(0, MAX_OUT - stderr.length);
      }
    });

    child.on('error', (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({
        exitCode: code,
        stdout,
        stderr,
        durationMs: Date.now() - start,
      });
    });
  });
}
