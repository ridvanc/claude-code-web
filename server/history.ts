import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { findNewestSessionLocation, getAccountsConfig } from './accounts.js';
import type {
  AssistantContentBlock,
  ContextTag,
  ParsedMessage,
  ProjectSummary,
  SessionDetail,
  SessionSource,
  SessionSummary,
  ToolUseBlock,
} from './types.js';

const CLAUDE_DIR = path.join(os.homedir(), '.claude');
const PROJECTS_DIR = path.join(CLAUDE_DIR, 'projects');
const HISTORY_FILE = path.join(CLAUDE_DIR, 'history.jsonl');

interface HistoryIndexEntry {
  project?: string;
  firstDisplay?: string;
  lastDisplay?: string;
  firstTimestamp?: number;
  lastTimestamp?: number;
}

interface CacheItem {
  mtimeMs: number;
  size: number;
  summary: SessionSummary;
}

const sessionCache = new Map<string, CacheItem>();
let historyIndexCache: {
  mtimeMs: number;
  size: number;
  map: Map<string, HistoryIndexEntry>;
} | null = null;

const CONTEXT_TAG_NAMES = [
  'browser_instruction',
  'ide_opened_file',
  'ide_selection',
  'system-reminder',
  'local-command-caveat',
  'command-name',
  'command-message',
  'command-args',
  'local-command-stdout',
];

const CONTEXT_TAG_REGEX = new RegExp(
  `<(${CONTEXT_TAG_NAMES.join('|')})>([\\s\\S]*?)<\\/\\1>`,
  'g'
);

export function extractUserTextAndTags(rawBlocks: unknown): {
  text: string;
  contextTags: ContextTag[];
  isToolResultOnly: boolean;
} {
  const contextTags: ContextTag[] = [];
  const textParts: string[] = [];

  if (typeof rawBlocks === 'string') {
    const cleaned = extractTagsFromString(rawBlocks, contextTags);
    return {
      text: cleaned,
      contextTags,
      isToolResultOnly: false,
    };
  }

  if (!Array.isArray(rawBlocks)) {
    return { text: '', contextTags, isToolResultOnly: false };
  }

  let hasToolResult = false;
  let hasNonToolResult = false;

  for (const item of rawBlocks) {
    if (!item || typeof item !== 'object') continue;
    const block = item as Record<string, unknown>;
    if (block.type === 'tool_result') {
      hasToolResult = true;
      continue;
    }
    hasNonToolResult = true;
    if (block.type === 'text' && typeof block.text === 'string') {
      const cleaned = extractTagsFromString(block.text, contextTags);
      if (cleaned) {
        textParts.push(cleaned);
      }
    }
  }

  return {
    text: textParts.join('\n\n').trim(),
    contextTags,
    isToolResultOnly: hasToolResult && !hasNonToolResult,
  };
}

function extractTagsFromString(input: string, outTags: ContextTag[]): string {
  let remaining = input.replace(CONTEXT_TAG_REGEX, (_, tag: string, inner: string) => {
    const trimmed = inner.trim();
    if (trimmed) {
      outTags.push({ tag, content: trimmed });
    }
    return '';
  });
  return remaining.trim();
}

function normalizeSource(ep: unknown): SessionSource {
  if (ep === 'claude-vscode') return 'claude-vscode';
  if (ep === 'cli') return 'cli';
  if (ep === 'claude-desktop') return 'claude-desktop';
  return 'unknown';
}

function fallbackDecodeProjectDir(dirName: string): string {
  // Heuristic fallback only when cwd is missing from JSONL & history.jsonl
  if (!dirName.startsWith('-')) return dirName;
  return '/' + dirName.slice(1).replace(/-/g, '/');
}

async function loadHistoryIndex(): Promise<Map<string, HistoryIndexEntry>> {
  const accounts = getAccountsConfig().accounts;
  const historyFiles = accounts.map((a) => path.join(a.configDir, 'history.jsonl'));
  if (historyFiles.length === 1 && historyFiles[0] === HISTORY_FILE) {
    try {
      const stat = await fsp.stat(HISTORY_FILE);
      if (
        historyIndexCache &&
        historyIndexCache.mtimeMs === stat.mtimeMs &&
        historyIndexCache.size === stat.size
      ) {
        return historyIndexCache.map;
      }
    } catch {
      return new Map();
    }
  }

  const map = new Map<string, HistoryIndexEntry>();
  let totalSize = 0;
  let maxMtime = 0;

  for (const hFile of historyFiles) {
    try {
      const stat = await fsp.stat(hFile);
      totalSize += stat.size;
      maxMtime = Math.max(maxMtime, stat.mtimeMs);
      const raw = await fsp.readFile(hFile, 'utf8');
      for (const line of raw.split('\n')) {
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line) as {
            display?: string;
            timestamp?: number;
            project?: string;
            sessionId?: string;
          };
          if (!row.sessionId) continue;
          const existing = map.get(row.sessionId) ?? {};
          const display = typeof row.display === 'string' ? row.display.trim() : '';
          const ts = typeof row.timestamp === 'number' ? row.timestamp : undefined;
          if (row.project && !existing.project) existing.project = row.project;
          if (display && !display.startsWith('/') && !existing.firstDisplay) {
            existing.firstDisplay = display;
          }
          if (display) existing.lastDisplay = display;
          if (ts !== undefined) {
            existing.firstTimestamp =
              existing.firstTimestamp !== undefined ? Math.min(existing.firstTimestamp, ts) : ts;
            existing.lastTimestamp =
              existing.lastTimestamp !== undefined ? Math.max(existing.lastTimestamp, ts) : ts;
          }
          map.set(row.sessionId, existing);
        } catch {
          // Ignore malformed lines
        }
      }
    } catch {
      // Ignore missing history.jsonl
    }
  }

  historyIndexCache = { mtimeMs: maxMtime, size: totalSize, map };
  return map;
}

async function readHeadAndTailLines(filePath: string, fileSize: number): Promise<string[]> {
  const CHUNK = 96 * 1024;
  if (fileSize <= CHUNK * 2) {
    const content = await fsp.readFile(filePath, 'utf8');
    return content.split('\n');
  }

  const fh = await fsp.open(filePath, 'r');
  try {
    const headBuf = Buffer.alloc(CHUNK);
    const tailBuf = Buffer.alloc(CHUNK);
    await fh.read(headBuf, 0, CHUNK, 0);
    await fh.read(tailBuf, 0, CHUNK, Math.max(0, fileSize - CHUNK));

    const headLines = headBuf.toString('utf8').split('\n');
    // Drop last potentially truncated line of head and first potentially truncated line of tail
    headLines.pop();
    const tailLines = tailBuf.toString('utf8').split('\n');
    tailLines.shift();
    return [...headLines, ...tailLines];
  } finally {
    await fh.close();
  }
}

function parseTimestamp(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return null;
}

async function summarizeSessionFile(
  projectDirName: string,
  filePath: string,
  stat: fs.Stats,
  historyMap: Map<string, HistoryIndexEntry>,
  accountInfo?: { id: string; name: string }
): Promise<SessionSummary | null> {
  const sessionId = path.basename(filePath, '.jsonl');
  const cacheKey = filePath;
  const cached = sessionCache.get(cacheKey);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return {
      ...cached.summary,
      accountId: accountInfo?.id ?? cached.summary.accountId,
      accountName: accountInfo?.name ?? cached.summary.accountName,
    };
  }

  const lines = await readHeadAndTailLines(filePath, stat.size);
  const hist = historyMap.get(sessionId);

  let source: SessionSource = 'unknown';
  let cwd = hist?.project ?? '';
  let gitBranch: string | null = null;
  let customTitle = '';
  let aiTitle = '';
  let summaryTitle = '';
  let firstPrompt = '';
  let lastPrompt = hist?.lastDisplay ?? '';
  let model: string | null = null;
  let createdAt: number | null = hist?.firstTimestamp ?? null;
  let updatedAt: number | null = hist?.lastTimestamp ?? null;
  let approxMsgCount = 0;

  for (const line of lines) {
    if (!line || line[0] !== '{') continue;
    let d: Record<string, unknown>;
    try {
      d = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    const type = d.type;
    if (source === 'unknown' && d.entrypoint) {
      source = normalizeSource(d.entrypoint);
    }
    if (!cwd && typeof d.cwd === 'string' && d.cwd) {
      cwd = d.cwd;
    }
    if (!gitBranch && typeof d.gitBranch === 'string' && d.gitBranch) {
      gitBranch = d.gitBranch;
    }

    const ts = parseTimestamp(d.timestamp);
    if (ts !== null) {
      createdAt = createdAt === null ? ts : Math.min(createdAt, ts);
      updatedAt = updatedAt === null ? ts : Math.max(updatedAt, ts);
    }

    if (type === 'custom-title' && typeof d.customTitle === 'string') {
      customTitle = d.customTitle.trim();
    } else if (type === 'ai-title' && typeof d.aiTitle === 'string') {
      aiTitle = d.aiTitle.trim();
    } else if (type === 'summary' && typeof d.summary === 'string') {
      summaryTitle = d.summary.trim();
    } else if (type === 'last-prompt' && typeof d.lastPrompt === 'string') {
      lastPrompt = d.lastPrompt.trim();
    } else if (type === 'user') {
      const msg = d.message as Record<string, unknown> | undefined;
      if (msg) {
        const extracted = extractUserTextAndTags(msg.content);
        if (!extracted.isToolResultOnly && extracted.text) {
          approxMsgCount++;
          if (!firstPrompt) firstPrompt = extracted.text;
          if (!lastPrompt) lastPrompt = extracted.text;
        }
      }
    } else if (type === 'assistant') {
      approxMsgCount++;
      const msg = d.message as Record<string, unknown> | undefined;
      if (msg && typeof msg.model === 'string' && msg.model !== '<synthetic>') {
        model = msg.model;
      }
    }
  }

  // Skip empty/noise session files (e.g. only file-history-snapshot or queue-operation)
  if (approxMsgCount === 0 && !firstPrompt && !lastPrompt && !aiTitle && !customTitle && !summaryTitle) {
    return null;
  }

  if (!cwd) {
    cwd = fallbackDecodeProjectDir(projectDirName);
  }
  if (!firstPrompt && hist?.firstDisplay) {
    firstPrompt = hist.firstDisplay;
  }

  const rawTitle =
    customTitle ||
    aiTitle ||
    summaryTitle ||
    firstPrompt ||
    lastPrompt ||
    `Session ${sessionId.slice(0, 8)}`;

  const title = rawTitle.replace(/\s+/g, ' ').trim().slice(0, 140);
  const projectName = path.basename(cwd) || cwd;

  const subagentsDir = path.join(path.dirname(filePath), sessionId, 'subagents');
  let hasSubagents = false;
  try {
    const subStat = await fsp.stat(subagentsDir);
    hasSubagents = subStat.isDirectory();
  } catch {
    hasSubagents = false;
  }

  const summary: SessionSummary = {
    sessionId,
    projectDirName,
    cwd,
    projectName,
    source,
    title,
    firstPrompt: firstPrompt.slice(0, 300),
    lastPrompt: lastPrompt.slice(0, 300),
    model,
    gitBranch,
    createdAt: createdAt ?? stat.birthtimeMs ?? stat.mtimeMs,
    updatedAt: Math.max(updatedAt ?? 0, stat.mtimeMs),
    fileSize: stat.size,
    messageCount: approxMsgCount,
    hasSubagents,
    accountId: accountInfo?.id,
    accountName: accountInfo?.name,
  };

  sessionCache.set(cacheKey, {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    summary,
  });

  return summary;
}

export async function listSessionsAndProjects(): Promise<{
  sessions: SessionSummary[];
  projects: ProjectSummary[];
}> {
  const historyMap = await loadHistoryIndex();
  const accounts = getAccountsConfig().accounts;
  const deduped = new Map<string, { summary: SessionSummary; mtimeMs: number }>();

  await Promise.all(
    accounts.map(async (acc) => {
      const projectsRoot = path.join(acc.configDir, 'projects');
      let projectDirs: fs.Dirent[] = [];
      try {
        projectDirs = await fsp.readdir(projectsRoot, { withFileTypes: true });
      } catch {
        return;
      }

      await Promise.all(
        projectDirs
          .filter((d) => d.isDirectory())
          .map(async (dirEntry) => {
            const projectDirPath = path.join(projectsRoot, dirEntry.name);
            let files: fs.Dirent[];
            try {
              files = await fsp.readdir(projectDirPath, { withFileTypes: true });
            } catch {
              return;
            }

            const jsonlFiles = files.filter((f) => f.isFile() && f.name.endsWith('.jsonl'));
            await Promise.all(
              jsonlFiles.map(async (fileEntry) => {
                const fullPath = path.join(projectDirPath, fileEntry.name);
                try {
                  const stat = await fsp.stat(fullPath);
                  if (stat.size === 0) return;
                  const summary = await summarizeSessionFile(
                    dirEntry.name,
                    fullPath,
                    stat,
                    historyMap,
                    { id: acc.id, name: acc.name }
                  );
                  if (!summary) return;
                  const key = `${dirEntry.name}/${summary.sessionId}`;
                  const existing = deduped.get(key);
                  if (!existing || stat.mtimeMs > existing.mtimeMs) {
                    deduped.set(key, { summary, mtimeMs: stat.mtimeMs });
                  }
                } catch {
                  // Skip unreadable file
                }
              })
            );
          })
      );
    })
  );

  const sessions = Array.from(deduped.values()).map((x) => x.summary);
  sessions.sort((a, b) => b.updatedAt - a.updatedAt);

  const projectMap = new Map<string, ProjectSummary>();
  for (const s of sessions) {
    const existing = projectMap.get(s.projectDirName);
    if (!existing) {
      projectMap.set(s.projectDirName, {
        projectDirName: s.projectDirName,
        cwd: s.cwd,
        name: s.projectName,
        sessionCount: 1,
        vscodeCount: s.source === 'claude-vscode' ? 1 : 0,
        cliCount: s.source === 'cli' ? 1 : 0,
        desktopCount: s.source === 'claude-desktop' ? 1 : 0,
        lastUpdatedAt: s.updatedAt,
      });
    } else {
      existing.sessionCount++;
      if (s.source === 'claude-vscode') existing.vscodeCount++;
      else if (s.source === 'cli') existing.cliCount++;
      else if (s.source === 'claude-desktop') existing.desktopCount++;
      if (s.updatedAt > existing.lastUpdatedAt) {
        existing.lastUpdatedAt = s.updatedAt;
      }
    }
  }

  const projects = Array.from(projectMap.values()).sort(
    (a, b) => b.lastUpdatedAt - a.lastUpdatedAt
  );

  return { sessions, projects };
}

function formatToolResultContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          if (obj.type === 'text' && typeof obj.text === 'string') return obj.text;
          return JSON.stringify(obj, null, 2);
        }
        return String(item);
      })
      .join('\n');
  }
  if (content && typeof content === 'object') {
    return JSON.stringify(content, null, 2);
  }
  return '';
}

function isSafeSessionSegment(projectDirName: string, sessionId: string): boolean {
  return Boolean(
    projectDirName &&
      sessionId &&
      !projectDirName.includes('..') &&
      !projectDirName.includes('/') &&
      !projectDirName.includes('\\') &&
      !sessionId.includes('..') &&
      !sessionId.includes('/') &&
      !sessionId.includes('\\')
  );
}

function getAllCandidateSessionFiles(projectDirName: string, sessionId: string): string[] {
  if (!isSafeSessionSegment(projectDirName, sessionId)) return [];
  const accounts = getAccountsConfig().accounts;
  return accounts
    .map((a) => path.join(a.configDir, 'projects', projectDirName, `${sessionId}.jsonl`))
    .filter((p) => fs.existsSync(p));
}

export async function renameSession(
  projectDirName: string,
  sessionId: string,
  newTitle: string
): Promise<boolean> {
  const files = getAllCandidateSessionFiles(projectDirName, sessionId);
  if (files.length === 0) return false;
  const cleaned = newTitle.replace(/\s+/g, ' ').trim().slice(0, 140);
  if (!cleaned) return false;
  const entry = JSON.stringify({
    type: 'custom-title',
    customTitle: cleaned,
    sessionId,
  });
  for (const filePath of files) {
    await fsp.appendFile(filePath, `\n${entry}\n`, 'utf8');
    sessionCache.delete(filePath);
  }
  return true;
}

export async function deleteSession(
  projectDirName: string,
  sessionId: string
): Promise<boolean> {
  const files = getAllCandidateSessionFiles(projectDirName, sessionId);
  if (files.length === 0) return false;
  for (const filePath of files) {
    await fsp.unlink(filePath);
    sessionCache.delete(filePath);
  }
  return true;
}

export async function readSessionDetail(
  projectDirName: string,
  sessionId: string
): Promise<SessionDetail | null> {
  if (!isSafeSessionSegment(projectDirName, sessionId)) return null;
  const newest = await findNewestSessionLocation(sessionId, projectDirName);
  const filePath =
    newest?.filePath ?? path.join(PROJECTS_DIR, projectDirName, `${sessionId}.jsonl`);
  let stat: fs.Stats;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    return null;
  }

  const historyMap = await loadHistoryIndex();
  const summary = await summarizeSessionFile(
    projectDirName,
    filePath,
    stat,
    historyMap,
    newest ? { id: newest.account.id, name: newest.account.name } : undefined
  );

  const messages: ParsedMessage[] = [];
  const toolUseById = new Map<string, ToolUseBlock>();
  const assistantByMsgId = new Map<string, ParsedMessage>();

  const totalUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
  };

  let detectedSource: SessionSource = summary?.source ?? 'unknown';
  let detectedCwd = summary?.cwd ?? '';
  let detectedBranch = summary?.gitBranch ?? null;
  let customTitle = '';
  let aiTitle = '';
  let summaryTitle = '';
  let firstPrompt = '';
  let lastPrompt = '';
  let latestModel = summary?.model ?? null;
  let lineIdx = 0;

  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    lineIdx++;
    if (!line || line[0] !== '{') continue;
    let d: Record<string, unknown>;
    try {
      d = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (d.isSidechain === true) continue;

    if (detectedSource === 'unknown' && d.entrypoint) {
      detectedSource = normalizeSource(d.entrypoint);
    }
    if (!detectedCwd && typeof d.cwd === 'string' && d.cwd) {
      detectedCwd = d.cwd;
    }
    if (!detectedBranch && typeof d.gitBranch === 'string' && d.gitBranch) {
      detectedBranch = d.gitBranch;
    }

    const type = d.type;
    const ts = parseTimestamp(d.timestamp) ?? stat.mtimeMs;

    if (type === 'custom-title' && typeof d.customTitle === 'string') {
      customTitle = d.customTitle.trim();
      continue;
    }
    if (type === 'ai-title' && typeof d.aiTitle === 'string') {
      aiTitle = d.aiTitle.trim();
      continue;
    }
    if (type === 'summary' && typeof d.summary === 'string') {
      summaryTitle = d.summary.trim();
      continue;
    }
    if (type === 'last-prompt' && typeof d.lastPrompt === 'string') {
      lastPrompt = d.lastPrompt.trim();
      continue;
    }

    if (type === 'user') {
      const msg = d.message as Record<string, unknown> | undefined;
      if (!msg) continue;

      // Attach any tool_result blocks to matching tool_use blocks
      if (Array.isArray(msg.content)) {
        for (const item of msg.content) {
          if (!item || typeof item !== 'object') continue;
          const block = item as Record<string, unknown>;
          if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
            const target = toolUseById.get(block.tool_use_id);
            if (target) {
              target.result = {
                content: formatToolResultContent(block.content),
                isError: Boolean(block.is_error),
              };
            }
          }
        }
      }

      const extracted = extractUserTextAndTags(msg.content);
      if (extracted.isToolResultOnly) continue;
      if (!extracted.text && extracted.contextTags.length === 0) continue;

      if (extracted.text && !firstPrompt) firstPrompt = extracted.text;
      if (extracted.text) lastPrompt = extracted.text;

      messages.push({
        id: (typeof d.uuid === 'string' && d.uuid) || `user-${lineIdx}`,
        role: 'user',
        timestamp: ts,
        text: extracted.text,
        contextTags: extracted.contextTags.length > 0 ? extracted.contextTags : undefined,
      });
    } else if (type === 'assistant') {
      const msg = d.message as Record<string, unknown> | undefined;
      if (!msg) continue;

      const msgId =
        (typeof msg.id === 'string' && msg.id) ||
        (typeof d.uuid === 'string' && d.uuid) ||
        `assistant-${lineIdx}`;
      const model = typeof msg.model === 'string' ? msg.model : undefined;
      if (model && model !== '<synthetic>') latestModel = model;

      const rawContent = Array.isArray(msg.content) ? msg.content : [];
      const newBlocks: AssistantContentBlock[] = [];

      for (const item of rawContent) {
        if (!item || typeof item !== 'object') continue;
        const b = item as Record<string, unknown>;
        if (b.type === 'thinking') {
          const thinkingText = typeof b.thinking === 'string' ? b.thinking : '';
          const durationMs =
            typeof d.thinkingDurationMs === 'number' ? d.thinkingDurationMs : undefined;
          if (thinkingText || durationMs) {
            newBlocks.push({
              type: 'thinking',
              thinking: thinkingText,
              durationMs,
            });
          }
        } else if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
          newBlocks.push({
            type: 'text',
            text: b.text,
          });
        } else if (b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string') {
          const toolBlock: ToolUseBlock = {
            type: 'tool_use',
            id: b.id,
            name: b.name,
            input:
              b.input && typeof b.input === 'object'
                ? (b.input as Record<string, unknown>)
                : {},
          };
          toolUseById.set(b.id, toolBlock);
          newBlocks.push(toolBlock);
        }
      }

      if (newBlocks.length === 0) continue;

      const rawUsage = msg.usage as Record<string, unknown> | undefined;
      const usage = rawUsage
        ? {
            inputTokens: Number(rawUsage.input_tokens ?? 0),
            outputTokens: Number(rawUsage.output_tokens ?? 0),
            cacheReadTokens: Number(rawUsage.cache_read_input_tokens ?? 0),
            cacheCreationTokens: Number(rawUsage.cache_creation_input_tokens ?? 0),
          }
        : undefined;

      const existing = assistantByMsgId.get(msgId);
      if (existing && existing.blocks) {
        existing.blocks.push(...newBlocks);
        if (usage) {
          existing.usage = usage;
        }
      } else {
        const parsedMsg: ParsedMessage = {
          id: msgId,
          role: 'assistant',
          timestamp: ts,
          model,
          blocks: newBlocks,
          usage,
          isError: Boolean(d.isApiErrorMessage),
        };
        assistantByMsgId.set(msgId, parsedMsg);
        messages.push(parsedMsg);
      }
    }
  }

  for (const m of messages) {
    if (m.role === 'assistant' && m.usage) {
      totalUsage.inputTokens += m.usage.inputTokens;
      totalUsage.outputTokens += m.usage.outputTokens;
      totalUsage.cacheReadTokens += m.usage.cacheReadTokens;
      totalUsage.cacheCreationTokens += m.usage.cacheCreationTokens;
    }
  }

  const finalSummary: SessionSummary = summary
    ? {
        ...summary,
        source: detectedSource,
        cwd: detectedCwd || summary.cwd,
        projectName: path.basename(detectedCwd || summary.cwd) || summary.projectName,
        gitBranch: detectedBranch,
        model: latestModel,
        title: (
          customTitle ||
          aiTitle ||
          summaryTitle ||
          firstPrompt ||
          summary.title
        )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 140),
        messageCount: messages.length,
      }
    : {
        sessionId,
        projectDirName,
        cwd: detectedCwd || fallbackDecodeProjectDir(projectDirName),
        projectName: path.basename(detectedCwd || projectDirName),
        source: detectedSource,
        title: customTitle || aiTitle || summaryTitle || firstPrompt || sessionId,
        firstPrompt,
        lastPrompt,
        model: latestModel,
        gitBranch: detectedBranch,
        createdAt: stat.birthtimeMs ?? stat.mtimeMs,
        updatedAt: stat.mtimeMs,
        fileSize: stat.size,
        messageCount: messages.length,
        hasSubagents: false,
      };

  return {
    summary: finalSummary,
    messages,
    totalUsage,
  };
}

export async function listDirectories(
  targetPath?: string,
  includeHidden = false
): Promise<{
  current: string;
  parent: string | null;
  entries: { name: string; path: string; isGitRepo: boolean }[];
  error?: string;
}> {
  const trimmed = targetPath?.trim();
  let resolved: string;
  if (!trimmed || trimmed === '~') {
    resolved = os.homedir();
  } else if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    resolved = path.resolve(os.homedir(), trimmed.slice(2));
  } else {
    resolved = path.resolve(trimmed);
  }
  const entries: { name: string; path: string; isGitRepo: boolean }[] = [];
  let error: string | undefined;

  try {
    const items = await fsp.readdir(resolved, { withFileTypes: true });
    for (const item of items) {
      if (!item.isDirectory()) continue;
      if (!includeHidden && item.name.startsWith('.')) continue;
      const full = path.join(resolved, item.name);
      let isGitRepo = false;
      try {
        const gitStat = await fsp.stat(path.join(full, '.git'));
        isGitRepo = gitStat.isDirectory();
      } catch {
        isGitRepo = false;
      }
      entries.push({ name: item.name, path: full, isGitRepo });
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    error = 'Klasör bulunamadı veya okunamadı.';
  }

  const parentDir = path.dirname(resolved);
  const parent = parentDir === resolved ? null : parentDir;
  return { current: resolved, parent, entries, error };
}
