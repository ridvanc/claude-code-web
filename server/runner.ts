import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import type { WebSocket } from 'ws';
import {
  findNewestSessionLocation,
  getAccountById,
  getActiveAccount,
  getAutoFailoverEnabled,
  listAccountsWithStatus,
  setActiveAccount,
  syncSessionToAccount,
  type ClaudeAccountRecord,
} from './accounts.js';
import { buildCliEnv, getClaudeAuthStatus, resolveClaudeBinary } from './claude-bin.js';
import { readSessionDetail } from './history.js';

export { getClaudeAuthStatus, resolveClaudeBinary };

export interface PromptImageInput {
  name?: string;
  mediaType: string;
  data: string;
}

export interface RunPromptOptions {
  runId: string;
  prompt: string;
  cwd: string;
  resumeSessionId?: string;
  projectDirName?: string;
  forkSession?: boolean;
  model?: string;
  fallbackModel?: string;
  effort?: string;
  permissionMode?: string;
  addDirs?: string[];
  useWorktree?: boolean;
  maxBudgetUsd?: number;
  appendSystemPrompt?: string;
  images?: PromptImageInput[];
  accountId?: string;
  autoFailover?: boolean;
}

interface ActiveRunEntry {
  child: ChildProcess;
  stoppedByUser: boolean;
}

const activeRuns = new Map<string, ActiveRunEntry>();

const LIMIT_ERROR_REGEX =
  /(hit your limit|reached your .*limit|usage limit|rate[ _-]?limit|429|too many requests|quota exceeded|credit balance|out of extra usage|overloaded_error|resets \d)/i;

const RESUME_COMPAT_ERROR_REGEX =
  /(invalid.*signature|thinking.*signature|could not resume|no conversation found|session.*not found)/i;

function sendWs(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

async function buildTranscriptFallbackPrompt(
  sessionId: string,
  originalPrompt: string,
  preferredProjectDirName?: string
): Promise<string | null> {
  const loc = await findNewestSessionLocation(sessionId, preferredProjectDirName);
  if (!loc) return null;
  const detail = await readSessionDetail(loc.projectDirName, sessionId);
  if (!detail || detail.messages.length === 0) return null;

  const lines: string[] = [
    '<transferred_conversation_history>',
    `Project: ${detail.summary.cwd}`,
    `Previous Session Title: ${detail.summary.title}`,
    '',
  ];

  // Include recent turns up to ~18k chars so prompt stays well within context limits
  const turns: string[] = [];
  for (const msg of detail.messages) {
    if (msg.role === 'user' && msg.text) {
      turns.push(`User: ${msg.text.slice(0, 1800)}`);
    } else if (msg.role === 'assistant') {
      const textParts: string[] = [];
      for (const blk of msg.blocks ?? []) {
        if (blk.type === 'text' && blk.text) {
          textParts.push(blk.text);
        } else if (blk.type === 'tool_use') {
          const target =
            typeof blk.input.file_path === 'string'
              ? blk.input.file_path
              : typeof blk.input.command === 'string'
                ? blk.input.command.slice(0, 120)
                : '';
          textParts.push(`[Tool ${blk.name}${target ? `: ${target}` : ''}]`);
        }
      }
      const joined = textParts.join('\n').trim();
      if (joined) turns.push(`Assistant: ${joined.slice(0, 2200)}`);
    }
  }

  let budget = 18000;
  const selected: string[] = [];
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (budget - t.length < 0 && selected.length > 0) break;
    selected.unshift(t);
    budget -= t.length;
  }

  lines.push(...selected, '</transferred_conversation_history>', '', 'Continue the conversation above with this request:', originalPrompt);
  return lines.join('\n');
}

async function executeAttempt(
  ws: WebSocket,
  opts: RunPromptOptions,
  account: ClaudeAccountRecord,
  triedAccountIds: Set<string>,
  options?: {
    overridePrompt?: string;
    skipResume?: boolean;
    isRetry?: boolean;
  }
): Promise<void> {
  const bin = resolveClaudeBinary();
  if (!bin) {
    sendWs(ws, {
      type: 'run_error',
      runId: opts.runId,
      error: 'Claude Code CLI bulunamadı.',
    });
    return;
  }

  triedAccountIds.add(account.id);

  const useResume = Boolean(opts.resumeSessionId && !options?.skipResume);
  if (useResume && opts.resumeSessionId) {
    try {
      await syncSessionToAccount(opts.resumeSessionId, account.id, opts.projectDirName);
    } catch {
      // proceed even if sync check fails
    }
  }

  const workingDir = opts.cwd && fs.existsSync(opts.cwd) ? opts.cwd : os.homedir();
  const effectivePrompt = options?.overridePrompt ?? opts.prompt;
  const hasImages = Array.isArray(opts.images) && opts.images.length > 0;
  const args: string[] = ['-p'];

  if (!hasImages) {
    args.push(effectivePrompt);
  }

  args.push(
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--forward-subagent-text',
    '--prompt-suggestions',
    'true'
  );

  if (hasImages) {
    args.push('--input-format', 'stream-json');
  }

  if (useResume && opts.resumeSessionId) {
    args.push('--resume', opts.resumeSessionId);
    if (opts.forkSession) {
      args.push('--fork-session');
    }
  }
  if (opts.model && opts.model !== 'default') {
    args.push('--model', opts.model);
  }
  if (opts.fallbackModel && opts.fallbackModel !== 'default') {
    args.push('--fallback-model', opts.fallbackModel);
  }
  if (opts.effort && opts.effort !== 'default') {
    args.push('--effort', opts.effort);
  }
  if (opts.permissionMode && opts.permissionMode !== 'default') {
    args.push('--permission-mode', opts.permissionMode);
  }
  if (opts.useWorktree) {
    args.push('--worktree');
  }
  if (typeof opts.maxBudgetUsd === 'number' && Number.isFinite(opts.maxBudgetUsd) && opts.maxBudgetUsd > 0) {
    args.push('--max-budget-usd', String(opts.maxBudgetUsd));
  }
  if (opts.appendSystemPrompt && opts.appendSystemPrompt.trim()) {
    args.push('--append-system-prompt', opts.appendSystemPrompt.trim());
  }
  if (Array.isArray(opts.addDirs)) {
    const validDirs = opts.addDirs.filter((d) => typeof d === 'string' && d.trim() && fs.existsSync(d.trim()));
    if (validDirs.length > 0) {
      args.push('--add-dir', ...validDirs);
    }
  }

  const child = spawn(bin, args, {
    cwd: workingDir,
    env: buildCliEnv(account.configDir),
    stdio: [hasImages ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });

  const runEntry: ActiveRunEntry = { child, stoppedByUser: false };
  activeRuns.set(opts.runId, runEntry);

  if (!options?.isRetry) {
    sendWs(ws, {
      type: 'run_started',
      runId: opts.runId,
      cwd: workingDir,
      resumeSessionId: opts.resumeSessionId ?? null,
      accountId: account.id,
      accountName: account.name,
    });
  }

  if (hasImages && child.stdin) {
    const contentBlocks: Record<string, unknown>[] = [];
    for (const img of opts.images ?? []) {
      if (img && img.data && img.mediaType) {
        contentBlocks.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: img.mediaType,
            data: img.data,
          },
        });
      }
    }
    if (effectivePrompt.trim()) {
      contentBlocks.push({ type: 'text', text: effectivePrompt });
    }
    const inputMsg = JSON.stringify({
      type: 'user',
      message: {
        role: 'user',
        content: contentBlocks,
      },
    });
    child.stdin.write(`${inputMsg}\n`);
    child.stdin.end();
  }

  let stdoutBuffer = '';
  let stderrText = '';
  let capturedSessionId: string | null = opts.resumeSessionId ?? null;
  let limitErrorReason: string | null = null;
  let resumeErrorReason: string | null = null;

  const inspectClaudeEvent = (event: Record<string, unknown>) => {
    if (typeof event.session_id === 'string' && event.session_id) {
      capturedSessionId = event.session_id;
    }

    const type = event.type;
    if (type === 'assistant' && event.message && typeof event.message === 'object') {
      const msgObj = event.message as Record<string, unknown>;
      const isApiErr = Boolean(event.is_api_error_message || event.error);
      if (isApiErr) {
        const contentArr = Array.isArray(msgObj.content) ? msgObj.content : [];
        const text = contentArr
          .map((c) => (c && typeof c === 'object' && typeof (c as Record<string, unknown>).text === 'string' ? String((c as Record<string, unknown>).text) : ''))
          .join(' ');
        const combined = `${String(event.error ?? '')} ${text}`.trim();
        if (event.error === 'rate_limit' || LIMIT_ERROR_REGEX.test(combined)) {
          limitErrorReason = combined || 'Hesap kullanım/hız limiti doldu.';
        } else if (RESUME_COMPAT_ERROR_REGEX.test(combined)) {
          resumeErrorReason = combined;
        }
      }
    } else if (type === 'result' && event.is_error) {
      const resStr = typeof event.result === 'string' ? event.result : '';
      if (LIMIT_ERROR_REGEX.test(resStr)) {
        limitErrorReason = resStr;
      } else if (RESUME_COMPAT_ERROR_REGEX.test(resStr)) {
        resumeErrorReason = resStr;
      }
    }
  };

  child.stdout?.on('data', (chunk: Buffer) => {
    stdoutBuffer += chunk.toString('utf8');
    let newlineIdx: number;
    while ((newlineIdx = stdoutBuffer.indexOf('\n')) !== -1) {
      const rawLine = stdoutBuffer.slice(0, newlineIdx).trim();
      stdoutBuffer = stdoutBuffer.slice(newlineIdx + 1);
      if (!rawLine) continue;
      try {
        const event = JSON.parse(rawLine) as Record<string, unknown>;
        inspectClaudeEvent(event);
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
      stderrText += (stderrText ? '\n' : '') + text;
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

  child.on('close', async (code, signal) => {
    activeRuns.delete(opts.runId);
    if (stdoutBuffer.trim()) {
      try {
        const event = JSON.parse(stdoutBuffer.trim()) as Record<string, unknown>;
        inspectClaudeEvent(event);
        sendWs(ws, {
          type: 'claude_event',
          runId: opts.runId,
          event,
        });
      } catch {
        // ignore trailing non-json
      }
    }

    if (!limitErrorReason && code !== 0 && stderrText && LIMIT_ERROR_REGEX.test(stderrText)) {
      limitErrorReason = stderrText.slice(0, 240);
    }
    if (!resumeErrorReason && code !== 0 && stderrText && RESUME_COMPAT_ERROR_REGEX.test(stderrText)) {
      resumeErrorReason = stderrText.slice(0, 240);
    }

    const allowFailover = opts.autoFailover ?? getAutoFailoverEnabled();

    if (!runEntry.stoppedByUser && limitErrorReason && allowFailover) {
      try {
        const { accounts } = await listAccountsWithStatus();
        const nextAcc = accounts.find(
          (a) => !triedAccountIds.has(a.id) && a.auth.loggedIn
        );
        if (nextAcc) {
          const sidToTransfer = capturedSessionId || opts.resumeSessionId;
          if (sidToTransfer) {
            await syncSessionToAccount(sidToTransfer, nextAcc.id, opts.projectDirName).catch(
              () => {}
            );
          }
          setActiveAccount(nextAcc.id);
          sendWs(ws, {
            type: 'account_failover',
            runId: opts.runId,
            fromAccount: { id: account.id, name: account.name },
            toAccount: { id: nextAcc.id, name: nextAcc.name },
            reason: limitErrorReason,
            sessionId: sidToTransfer ?? null,
          });
          await executeAttempt(
            ws,
            {
              ...opts,
              resumeSessionId: sidToTransfer ?? opts.resumeSessionId,
            },
            {
              id: nextAcc.id,
              name: nextAcc.name,
              configDir: nextAcc.configDir,
              createdAt: nextAcc.createdAt,
            },
            triedAccountIds,
            { isRetry: true }
          );
          return;
        }
      } catch {
        // Fall through to finish normally if failover lookup fails
      }
    }

    // If cross-account --resume failed due to signature/session incompatibility, retry with condensed transcript context
    if (
      !runEntry.stoppedByUser &&
      resumeErrorReason &&
      useResume &&
      opts.resumeSessionId &&
      !options?.skipResume
    ) {
      try {
        const fallbackPrompt = await buildTranscriptFallbackPrompt(
          opts.resumeSessionId,
          opts.prompt,
          opts.projectDirName
        );
        if (fallbackPrompt) {
          sendWs(ws, {
            type: 'account_failover',
            runId: opts.runId,
            fromAccount: { id: account.id, name: account.name },
            toAccount: { id: account.id, name: account.name },
            reason: 'Oturum geçmişi bağlam olarak aktarılarak yeni oturumda devam ediliyor.',
            sessionId: null,
          });
          await executeAttempt(ws, opts, account, triedAccountIds, {
            overridePrompt: fallbackPrompt,
            skipResume: true,
            isRetry: true,
          });
          return;
        }
      } catch {
        // Fall through
      }
    }

    sendWs(ws, {
      type: 'run_finished',
      runId: opts.runId,
      exitCode: code,
      signal,
      sessionId: capturedSessionId,
      accountId: account.id,
      accountName: account.name,
    });
  });
}

export function startClaudeRun(ws: WebSocket, opts: RunPromptOptions): void {
  const account = getAccountById(opts.accountId) ?? getActiveAccount();
  const triedAccountIds = new Set<string>();
  executeAttempt(ws, opts, account, triedAccountIds).catch((err) => {
    sendWs(ws, {
      type: 'run_error',
      runId: opts.runId,
      error: err instanceof Error ? err.message : 'Çalıştırma başlatılamadı.',
    });
  });
}

export function stopClaudeRun(runId: string): boolean {
  const entry = activeRuns.get(runId);
  if (!entry) return false;
  entry.stoppedByUser = true;
  entry.child.kill('SIGINT');
  setTimeout(() => {
    if (!entry.child.killed && activeRuns.has(runId)) {
      entry.child.kill('SIGTERM');
    }
  }, 2000);
  return true;
}
