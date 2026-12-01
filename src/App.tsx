import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Send,
  Square,
  FolderOpen,
  GitBranch,
  Download,
  Menu,
  AlertCircle,
  Copy,
  Check,
  GitFork,
  CornerDownLeft,
  ShieldCheck,
  Cpu,
  Gauge,
  Plus,
  RefreshCw,
  Terminal,
  SlidersHorizontal,
  ImagePlus,
  AtSign,
  FileDiff,
  Plug,
  Sparkles,
  X,
  FolderPlus,
  GitMerge,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Users,
} from 'lucide-react';
import type {
  AssistantContentBlock,
  ClaudeAuthStatus,
  GitStatusInfo,
  ParsedMessage,
  ProjectSummary,
  PromptImageAttachment,
  SessionDetail,
  SessionSource,
  SessionSummary,
  SlashDiscoveryItem,
  ToolUseBlock,
  WorkspaceFileItem,
} from './types';
import { Sidebar, type SourceFilter } from './components/Sidebar';
import { MessageList } from './components/MessageList';
import { FolderPickerModal } from './components/FolderPickerModal';
import { ToolsDrawerModal, type ToolsTab } from './components/ToolsDrawerModal';
import { GitPanelModal } from './components/GitPanelModal';
import { TerminalDrawerModal } from './components/TerminalDrawerModal';
import { AccountsModal } from './components/AccountsModal';

function makeId(prefix = 'id'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

const EMPTY_USAGE: TokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
};

interface RunRecord {
  runId: string;
  viewKey: string;
  sessionId: string | null;
  cwd: string;
  projectName: string;
  title: string;
  messages: ParsedMessage[];
  totalUsage: TokenUsage;
  totalCostUsd: number;
  promptSuggestion: string | null;
  statusLabel: string | null;
  isRunning: boolean;
  streamingMsgId: string | null;
  blockIndexMap: Map<number, number>;
  toolInputJson: Map<number, string>;
  startedAt: number;
}

interface SlashMenuEntry {
  name: string;
  description: string;
  badge: string;
  action?: string;
}

const BUILTIN_SLASH_COMMANDS: SlashMenuEntry[] = [
  { name: 'clear', description: 'Yeni bir sohbet oturumu başlat', badge: 'komut', action: 'clear' },
  { name: 'compact', description: 'Mevcut bağlamı özetleyip sıkıştır', badge: 'claude', action: 'send:/compact' },
  { name: 'plan', description: 'Plan Modunu aç/kapat', badge: 'mod', action: 'plan' },
  { name: 'fork', description: 'Devam ederken oturumu dallandır (Fork)', badge: 'mod', action: 'fork' },
  { name: 'memory', description: 'CLAUDE.md hafıza dosyasını düzenle', badge: 'araç', action: 'tools:memory' },
  { name: 'mcp', description: 'MCP sunucularını görüntüle', badge: 'araç', action: 'tools:mcp' },
  { name: 'plugins', description: 'Eklentileri yönet (etkinleştir / kapat)', badge: 'araç', action: 'tools:plugins' },
  { name: 'doctor', description: 'Claude CLI kurulum tanılama çalıştır', badge: 'araç', action: 'tools:doctor' },
  { name: 'review', description: 'Değişiklikleri kod incelemesinden geçir', badge: 'claude', action: 'insert:/review ' },
  { name: 'init', description: 'Proje için CLAUDE.md oluştur', badge: 'claude', action: 'insert:/init ' },
];

export function App() {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);

  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [projectFilter, setProjectFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [activeSummary, setActiveSummary] = useState<SessionSummary | null>(null);
  const [activeDraftId, setActiveDraftId] = useState<string>(() => makeId('draft'));
  const [loadedMessages, setLoadedMessages] = useState<ParsedMessage[]>([]);
  const [loadedUsage, setLoadedUsage] = useState<TokenUsage>(EMPTY_USAGE);
  const [loadingSession, setLoadingSession] = useState(false);

  const [cwd, setCwd] = useState<string>('');
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);

  const [prompt, setPrompt] = useState('');
  const [model, setModel] = useState('default');
  const [fallbackModel, setFallbackModel] = useState('default');
  const [effort, setEffort] = useState('default');
  const [permissionMode, setPermissionMode] = useState(() => {
    try {
      return localStorage.getItem('ccw-permission-mode') || 'acceptEdits';
    } catch {
      return 'acceptEdits';
    }
  });
  const [forkOnResume, setForkOnResume] = useState(false);

  // Advanced CLI options
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [addDirs, setAddDirs] = useState<string[]>([]);
  const [addDirPickerOpen, setAddDirPickerOpen] = useState(false);
  const [useWorktree, setUseWorktree] = useState(false);
  const [maxBudgetUsd, setMaxBudgetUsd] = useState('');
  const [appendSystemPrompt, setAppendSystemPrompt] = useState('');

  // Image attachments
  const [attachedImages, setAttachedImages] = useState<PromptImageAttachment[]>([]);
  const [isDraggingImg, setIsDraggingImg] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Autocomplete (@ files and / slash commands)
  const [discoveredSlash, setDiscoveredSlash] = useState<SlashDiscoveryItem[]>([]);
  const [slashActiveIdx, setSlashActiveIdx] = useState(0);
  const [atQuery, setAtQuery] = useState<string | null>(null);
  const [atFiles, setAtFiles] = useState<WorkspaceFileItem[]>([]);
  const [atActiveIdx, setAtActiveIdx] = useState(0);

  // Workspace git status, changed files drawer, tools drawer, git modal, terminal modal, sidebar collapse
  const [gitStatus, setGitStatus] = useState<GitStatusInfo | null>(null);
  const [changedFilesOpen, setChangedFilesOpen] = useState(false);
  const [toolsDrawerTab, setToolsDrawerTab] = useState<ToolsTab | null>(null);
  const [gitModalOpen, setGitModalOpen] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [auth, setAuth] = useState<ClaudeAuthStatus | null>(null);
  const [activeAccount, setActiveAccount] = useState<{ id: string; name: string }>({
    id: 'default',
    name: 'Ana Hesap',
  });
  const [autoFailover, setAutoFailover] = useState(true);
  const [accountsModalOpen, setAccountsModalOpen] = useState(false);
  const [copiedLoginCmd, setCopiedLoginCmd] = useState(false);
  const [copiedCwd, setCopiedCwd] = useState(false);
  const [copiedResume, setCopiedResume] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(false);

  const [runs, setRuns] = useState<Record<string, RunRecord>>({});

  const wsRef = useRef<WebSocket | null>(null);
  const runsRef = useRef<Map<string, RunRecord>>(new Map());
  const runIdToViewKeyRef = useRef<Map<string, string>>(new Map());
  const activeDraftIdRef = useRef(activeDraftId);
  const activeSummaryRef = useRef(activeSummary);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  activeDraftIdRef.current = activeDraftId;
  activeSummaryRef.current = activeSummary;

  const syncRuns = useCallback(() => {
    const obj: Record<string, RunRecord> = {};
    for (const [k, v] of runsRef.current.entries()) {
      obj[k] = v;
    }
    setRuns(obj);
  }, []);

  const fetchSessions = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await fetch('/api/sessions');
      if (res.ok) {
        const data = (await res.json()) as {
          sessions: SessionSummary[];
          projects: ProjectSummary[];
        };
        setSessions(data.sessions);
        setProjects(data.projects);
        setCwd((prev) => prev || data.projects[0]?.cwd || '');
      }
    } finally {
      setLoadingList(false);
    }
  }, []);

  const fetchHealth = useCallback(async () => {
    setCheckingAuth(true);
    try {
      const res = await fetch('/api/health');
      if (res.ok) {
        const data = (await res.json()) as {
          auth: ClaudeAuthStatus;
          activeAccount?: { id: string; name: string };
          autoFailover?: boolean;
        };
        setAuth(data.auth);
        if (data.activeAccount) setActiveAccount(data.activeAccount);
        if (typeof data.autoFailover === 'boolean') setAutoFailover(data.autoFailover);
      }
    } catch {
      // ignore
    } finally {
      setCheckingAuth(false);
    }
  }, []);

  useEffect(() => {
    fetchSessions();
    fetchHealth();
  }, [fetchSessions, fetchHealth]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [prompt]);

  const activeCwd = activeSummary?.cwd || cwd;

  const fetchGitStatus = useCallback(async (targetCwd: string) => {
    if (!targetCwd) {
      setGitStatus(null);
      return;
    }
    try {
      const res = await fetch(`/api/workspace/git-status?cwd=${encodeURIComponent(targetCwd)}`);
      if (res.ok) {
        setGitStatus((await res.json()) as GitStatusInfo);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    fetchGitStatus(activeCwd);
    if (!activeCwd) return;
    fetch(`/api/workspace/slash-items?cwd=${encodeURIComponent(activeCwd)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { items?: SlashDiscoveryItem[] } | null) => {
        if (d?.items) setDiscoveredSlash(d.items);
      })
      .catch(() => {});
  }, [activeCwd, fetchGitStatus]);

  useEffect(() => {
    if (atQuery === null || !activeCwd) {
      setAtFiles([]);
      return;
    }
    const timer = window.setTimeout(() => {
      fetch(
        `/api/workspace/files?cwd=${encodeURIComponent(activeCwd)}&q=${encodeURIComponent(atQuery)}`
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { files?: WorkspaceFileItem[] } | null) => {
          setAtFiles(d?.files ?? []);
          setAtActiveIdx(0);
        })
        .catch(() => setAtFiles([]));
    }, 120);
    return () => clearTimeout(timer);
  }, [atQuery, activeCwd]);

  const handleClaudeEvent = useCallback(
    (runId: string, event: Record<string, unknown>) => {
      const viewKey = runIdToViewKeyRef.current.get(runId);
      if (!viewKey) return;
      const run = runsRef.current.get(viewKey);
      if (!run) return;

      const updateRun = (updater: (prev: RunRecord) => RunRecord) => {
        const cur = runsRef.current.get(viewKey);
        if (!cur) return;
        runsRef.current.set(viewKey, updater(cur));
        syncRuns();
      };

      const type = event.type;

      if (type === 'system') {
        if (event.subtype === 'init') {
          const sid = typeof event.session_id === 'string' ? event.session_id : null;
          const eventCwd = typeof event.cwd === 'string' && event.cwd ? event.cwd : run.cwd;
          const projectName = eventCwd.split(/[/\\]/).filter(Boolean).pop() || run.projectName || 'Proje';
          updateRun((r) => ({
            ...r,
            sessionId: sid ?? r.sessionId,
            cwd: eventCwd,
            projectName,
            statusLabel: 'Claude hazırlanıyor...',
          }));

          if (sid && activeDraftIdRef.current === viewKey && !activeSummaryRef.current) {
            setActiveSummary({
              sessionId: sid,
              projectDirName: '',
              cwd: eventCwd,
              projectName,
              source: 'cli',
              title: run.title || 'Yeni Sohbet',
              firstPrompt: '',
              lastPrompt: '',
              model: typeof event.model === 'string' ? event.model : null,
              gitBranch: null,
              createdAt: run.startedAt,
              updatedAt: Date.now(),
              fileSize: 0,
              messageCount: 1,
              hasSubagents: false,
            });
          }
        } else if (event.subtype === 'status' && typeof event.status === 'string') {
          updateRun((r) => ({
            ...r,
            statusLabel: event.status === 'requesting' ? 'Yanıt bekleniyor...' : String(event.status),
          }));
        }
        return;
      }

      if (type === 'stream_event' && event.event && typeof event.event === 'object') {
        const inner = event.event as Record<string, unknown>;
        const innerType = inner.type;
        const targetId = run.streamingMsgId;
        if (!targetId) return;

        if (innerType === 'content_block_start') {
          const idx = Number(inner.index ?? 0);
          const cb = inner.content_block as Record<string, unknown> | undefined;
          if (!cb) return;

          updateRun((r) => {
            const messages = r.messages.map((m) => {
              if (m.id !== targetId) return m;
              const blocks = [...(m.blocks ?? [])];
              let newBlock: AssistantContentBlock | null = null;
              if (cb.type === 'thinking') {
                newBlock = { type: 'thinking', thinking: String(cb.thinking ?? '') };
              } else if (cb.type === 'text') {
                newBlock = { type: 'text', text: String(cb.text ?? '') };
              } else if (cb.type === 'tool_use') {
                newBlock = {
                  type: 'tool_use',
                  id: String(cb.id ?? makeId('tool')),
                  name: String(cb.name ?? 'Tool'),
                  input: {},
                  isRunning: true,
                };
                r.toolInputJson.set(idx, '');
              }
              if (newBlock) {
                r.blockIndexMap.set(idx, blocks.length);
                blocks.push(newBlock);
              }
              return { ...m, blocks };
            });
            return { ...r, messages };
          });
        } else if (innerType === 'content_block_delta') {
          const idx = Number(inner.index ?? 0);
          const delta = inner.delta as Record<string, unknown> | undefined;
          if (!delta) return;

          if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
            const nextJson = (run.toolInputJson.get(idx) ?? '') + delta.partial_json;
            run.toolInputJson.set(idx, nextJson);
            return;
          }

          updateRun((r) => {
            const messages = r.messages.map((m) => {
              if (m.id !== targetId) return m;
              const mappedIdx = r.blockIndexMap.get(idx);
              if (mappedIdx === undefined || !m.blocks?.[mappedIdx]) return m;
              const blocks = [...m.blocks];
              const targetBlock = blocks[mappedIdx];

              if (
                delta.type === 'text_delta' &&
                typeof delta.text === 'string' &&
                targetBlock.type === 'text'
              ) {
                blocks[mappedIdx] = {
                  ...targetBlock,
                  text: targetBlock.text + delta.text,
                };
              } else if (
                delta.type === 'thinking_delta' &&
                typeof delta.thinking === 'string' &&
                targetBlock.type === 'thinking'
              ) {
                blocks[mappedIdx] = {
                  ...targetBlock,
                  thinking: targetBlock.thinking + delta.thinking,
                };
              }
              return { ...m, blocks };
            });
            return { ...r, messages };
          });
        } else if (innerType === 'content_block_stop') {
          const idx = Number(inner.index ?? 0);
          const rawJson = run.toolInputJson.get(idx);
          if (rawJson) {
            try {
              const parsedInput = JSON.parse(rawJson) as Record<string, unknown>;
              updateRun((r) => {
                const messages = r.messages.map((m) => {
                  if (m.id !== targetId) return m;
                  const mappedIdx = r.blockIndexMap.get(idx);
                  if (mappedIdx === undefined || !m.blocks?.[mappedIdx]) return m;
                  const blocks = [...m.blocks];
                  const targetBlock = blocks[mappedIdx];
                  if (targetBlock.type === 'tool_use') {
                    blocks[mappedIdx] = { ...targetBlock, input: parsedInput };
                  }
                  return { ...m, blocks };
                });
                return { ...r, messages };
              });
            } catch {
              // ignore partial parse failure
            }
          }
        }
        return;
      }

      if (type === 'assistant' && event.message && typeof event.message === 'object') {
        const msgObj = event.message as Record<string, unknown>;
        const targetId = run.streamingMsgId;
        const contentArr = Array.isArray(msgObj.content) ? msgObj.content : [];
        const blocks: AssistantContentBlock[] = [];

        for (const item of contentArr) {
          if (!item || typeof item !== 'object') continue;
          const b = item as Record<string, unknown>;
          if (b.type === 'thinking') {
            blocks.push({ type: 'thinking', thinking: String(b.thinking ?? '') });
          } else if (b.type === 'text' && typeof b.text === 'string') {
            blocks.push({ type: 'text', text: b.text });
          } else if (b.type === 'tool_use') {
            blocks.push({
              type: 'tool_use',
              id: String(b.id ?? makeId('tool')),
              name: String(b.name ?? 'Tool'),
              input:
                b.input && typeof b.input === 'object'
                  ? (b.input as Record<string, unknown>)
                  : {},
              isRunning: true,
            });
          }
        }

        const rawUsage = msgObj.usage as Record<string, unknown> | undefined;
        const usage = rawUsage
          ? {
              inputTokens: Number(rawUsage.input_tokens ?? 0),
              outputTokens: Number(rawUsage.output_tokens ?? 0),
              cacheReadTokens: Number(rawUsage.cache_read_input_tokens ?? 0),
              cacheCreationTokens: Number(rawUsage.cache_creation_input_tokens ?? 0),
            }
          : undefined;

        if (targetId && blocks.length > 0) {
          updateRun((r) => ({
            ...r,
            messages: r.messages.map((m) =>
              m.id === targetId
                ? {
                    ...m,
                    model: typeof msgObj.model === 'string' ? msgObj.model : m.model,
                    blocks,
                    usage: usage ?? m.usage,
                    isError: Boolean(event.is_api_error_message || event.error),
                  }
                : m
            ),
          }));
        }
        return;
      }

      if (type === 'user' && event.message && typeof event.message === 'object') {
        const msgObj = event.message as Record<string, unknown>;
        if (!Array.isArray(msgObj.content)) return;

        const updates = new Map<string, { content: string; isError: boolean }>();
        for (const item of msgObj.content) {
          if (!item || typeof item !== 'object') continue;
          const b = item as Record<string, unknown>;
          if (b.type === 'tool_result' && typeof b.tool_use_id === 'string') {
            const text =
              typeof b.content === 'string'
                ? b.content
                : Array.isArray(b.content)
                  ? b.content
                      .map((x) =>
                        x && typeof x === 'object' && typeof (x as Record<string, unknown>).text === 'string'
                          ? String((x as Record<string, unknown>).text)
                          : JSON.stringify(x)
                      )
                      .join('\n')
                  : JSON.stringify(b.content ?? '');
            updates.set(b.tool_use_id, {
              content: text,
              isError: Boolean(b.is_error),
            });
          }
        }

        if (updates.size > 0) {
          const nextAssistantId = makeId('assistant');
          updateRun((r) => {
            r.blockIndexMap.clear();
            r.toolInputJson.clear();
            const updatedMessages = r.messages.map((m) => {
              if (!m.blocks) return m;
              let changed = false;
              const nextBlocks = m.blocks.map((blk) => {
                if (blk.type === 'tool_use' && updates.has(blk.id)) {
                  changed = true;
                  return {
                    ...blk,
                    isRunning: false,
                    result: updates.get(blk.id),
                  } satisfies ToolUseBlock;
                }
                return blk;
              });
              return changed ? { ...m, blocks: nextBlocks } : m;
            });

            return {
              ...r,
              streamingMsgId: nextAssistantId,
              messages: [
                ...updatedMessages,
                {
                  id: nextAssistantId,
                  role: 'assistant',
                  timestamp: Date.now(),
                  blocks: [],
                  isStreaming: true,
                },
              ],
            };
          });
        }
        return;
      }

      if (type === 'result') {
        const rawUsage = event.usage as Record<string, unknown> | undefined;
        const cost = typeof event.total_cost_usd === 'number' ? event.total_cost_usd : 0;
        if (rawUsage || cost > 0) {
          updateRun((r) => ({
            ...r,
            totalCostUsd: r.totalCostUsd + cost,
            totalUsage: rawUsage
              ? {
                  inputTokens: r.totalUsage.inputTokens + Number(rawUsage.input_tokens ?? 0),
                  outputTokens: r.totalUsage.outputTokens + Number(rawUsage.output_tokens ?? 0),
                  cacheReadTokens:
                    r.totalUsage.cacheReadTokens + Number(rawUsage.cache_read_input_tokens ?? 0),
                  cacheCreationTokens:
                    r.totalUsage.cacheCreationTokens +
                    Number(rawUsage.cache_creation_input_tokens ?? 0),
                }
              : r.totalUsage,
          }));
        }
        if (event.is_error && typeof event.result === 'string' && event.result.includes('authenticate')) {
          fetchHealth();
        }
        return;
      }

      if (type === 'prompt_suggestion') {
        const suggestion =
          typeof event.suggestion === 'string'
            ? event.suggestion
            : typeof event.prompt === 'string'
              ? event.prompt
              : typeof event.text === 'string'
                ? event.text
                : '';
        if (suggestion.trim()) {
          updateRun((r) => ({ ...r, promptSuggestion: suggestion.trim() }));
        }
      }
    },
    [fetchHealth, syncRuns]
  );

  // Manage WebSocket lifecycle
  useEffect(() => {
    let closed = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onmessage = (ev) => {
        try {
          const payload = JSON.parse(ev.data) as Record<string, unknown>;
          const runId = typeof payload.runId === 'string' ? payload.runId : '';
          const viewKey = runId ? runIdToViewKeyRef.current.get(runId) : undefined;

          if (payload.type === 'run_started' && viewKey) {
            const cur = runsRef.current.get(viewKey);
            if (cur) {
              runsRef.current.set(viewKey, {
                ...cur,
                isRunning: true,
                statusLabel: 'Claude başlatıldı...',
              });
              syncRuns();
            }
          } else if (payload.type === 'claude_event' && payload.event && runId) {
            handleClaudeEvent(runId, payload.event as Record<string, unknown>);
          } else if (payload.type === 'run_stderr' && typeof payload.text === 'string' && viewKey) {
            const cur = runsRef.current.get(viewKey);
            if (cur) {
              runsRef.current.set(viewKey, {
                ...cur,
                statusLabel: payload.text.slice(0, 100),
              });
              syncRuns();
            }
          } else if (payload.type === 'run_error' && viewKey) {
            const cur = runsRef.current.get(viewKey);
            if (cur) {
              runsRef.current.set(viewKey, {
                ...cur,
                isRunning: false,
                statusLabel: null,
                streamingMsgId: null,
                messages: [
                  ...cur.messages,
                  {
                    id: makeId('sys'),
                    role: 'system',
                    timestamp: Date.now(),
                    text: `Çalıştırma hatası: ${String(payload.error ?? 'Bilinmeyen hata')}`,
                  },
                ],
              });
              syncRuns();
            }
            runIdToViewKeyRef.current.delete(runId);
          } else if (payload.type === 'account_failover' && viewKey) {
            const toAcc = payload.toAccount as { id?: string; name?: string } | undefined;
            const fromAcc = payload.fromAccount as { id?: string; name?: string } | undefined;
            const cur = runsRef.current.get(viewKey);
            if (cur) {
              const nextAssistantId = makeId('assistant');
              cur.blockIndexMap.clear();
              cur.toolInputJson.clear();
              const cleanMsgs = cur.messages.filter(
                (m) => m.id !== cur.streamingMsgId && !m.isError
              );
              runsRef.current.set(viewKey, {
                ...cur,
                statusLabel: `${toAcc?.name || 'Yedek hesap'} ile devam ediliyor...`,
                streamingMsgId: nextAssistantId,
                messages: [
                  ...cleanMsgs,
                  {
                    id: makeId('sys'),
                    role: 'system',
                    timestamp: Date.now(),
                    text: `${fromAcc?.name || 'Hesap'} limiti doldu → ${toAcc?.name || 'Yedek hesap'} hesabına geçildi ve sohbet geçmişi aktarıldı.`,
                  },
                  {
                    id: nextAssistantId,
                    role: 'assistant',
                    timestamp: Date.now(),
                    blocks: [],
                    isStreaming: true,
                  },
                ],
              });
              syncRuns();
            }
            fetchHealth();
          } else if (payload.type === 'run_finished' && viewKey) {
            const cur = runsRef.current.get(viewKey);
            const finishedSid =
              typeof payload.sessionId === 'string' && payload.sessionId
                ? payload.sessionId
                : cur?.sessionId ?? null;
            if (cur) {
              const targetId = cur.streamingMsgId;
              const cleanedMessages = cur.messages
                .map((m) =>
                  m.id === targetId
                    ? {
                        ...m,
                        isStreaming: false,
                        blocks: (m.blocks ?? []).map((b) =>
                          b.type === 'tool_use' ? { ...b, isRunning: false } : b
                        ),
                      }
                    : m
                )
                .filter(
                  (m) => m.role !== 'assistant' || (m.blocks && m.blocks.length > 0)
                );

              runsRef.current.set(viewKey, {
                ...cur,
                sessionId: finishedSid,
                isRunning: false,
                statusLabel: null,
                streamingMsgId: null,
                messages: cleanedMessages,
              });
              syncRuns();
            }
            runIdToViewKeyRef.current.delete(runId);
            fetchSessions();
            if (cur?.cwd) fetchGitStatus(cur.cwd);
          }
        } catch {
          // ignore invalid json
        }
      };

      ws.onclose = () => {
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 1500);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [fetchSessions, fetchHealth, fetchGitStatus, handleClaudeEvent, syncRuns]);

  const currentViewKey = activeSummary?.sessionId || activeDraftId;
  const activeRun =
    runs[currentViewKey] ??
    (activeSummary?.sessionId
      ? Object.values(runs).find((r) => r.sessionId === activeSummary.sessionId)
      : undefined);

  const displayedMessages = activeRun ? activeRun.messages : loadedMessages;
  const displayedUsage = activeRun ? activeRun.totalUsage : loadedUsage;
  const isRunning = activeRun ? activeRun.isRunning : false;
  const statusLabel = activeRun ? activeRun.statusLabel : null;
  const totalCostUsd = activeRun ? activeRun.totalCostUsd : 0;
  const promptSuggestion = activeRun && !isRunning ? activeRun.promptSuggestion : null;

  const changedFiles = useMemo(() => {
    const map = new Map<string, { path: string; edits: number; writes: number }>();
    for (const msg of displayedMessages) {
      for (const blk of msg.blocks ?? []) {
        if (blk.type !== 'tool_use') continue;
        const fp = typeof blk.input.file_path === 'string' ? blk.input.file_path : '';
        if (!fp) continue;
        if (blk.name === 'Edit' || blk.name === 'MultiEdit') {
          const cur = map.get(fp) ?? { path: fp, edits: 0, writes: 0 };
          cur.edits++;
          map.set(fp, cur);
        } else if (blk.name === 'Write') {
          const cur = map.get(fp) ?? { path: fp, edits: 0, writes: 0 };
          cur.writes++;
          map.set(fp, cur);
        }
      }
    }
    return Array.from(map.values());
  }, [displayedMessages]);

  const slashSuggestions = useMemo(() => {
    if (!prompt.startsWith('/') || prompt.includes('\n') || prompt.includes(' ')) return [];
    const q = prompt.slice(1).toLowerCase();
    const custom: SlashMenuEntry[] = discoveredSlash
      .filter((item) => item.kind !== 'agent')
      .map((item) => ({
        name: item.name,
        description: item.description,
        badge: item.kind === 'skill' ? 'skill' : 'komut',
        action: `insert:/${item.name} `,
      }));
    const combined = [...BUILTIN_SLASH_COMMANDS, ...custom];
    const seen = new Set<string>();
    return combined
      .filter((item) => {
        if (seen.has(item.name)) return false;
        seen.add(item.name);
        return !q || item.name.toLowerCase().includes(q) || item.description.toLowerCase().includes(q);
      })
      .slice(0, 12);
  }, [prompt, discoveredSlash]);

  const showSlashMenu = slashSuggestions.length > 0 && !isRunning;
  const showAtMenu = atQuery !== null && atFiles.length > 0 && !isRunning && !showSlashMenu;

  const runningSessionIds = new Set<string>();
  const runningCwds = new Set<string>();
  const backgroundRuns: RunRecord[] = [];
  for (const r of Object.values(runs)) {
    if (!r.isRunning) continue;
    if (r.sessionId) runningSessionIds.add(r.sessionId);
    if (r.cwd) runningCwds.add(r.cwd);
    if (r.runId !== activeRun?.runId) backgroundRuns.push(r);
  }

  const handleSelectSession = async (session: SessionSummary) => {
    setSidebarOpen(false);
    setActiveSummary(session);
    setCwd(session.cwd);
    setForkOnResume(false);

    const existing = Array.from(runsRef.current.values()).find(
      (r) => r.viewKey === session.sessionId || r.sessionId === session.sessionId
    );
    if (existing) {
      if (existing.isRunning) {
        setActiveDraftId(existing.viewKey);
        return;
      }
      runsRef.current.delete(existing.viewKey);
      syncRuns();
    }

    setLoadingSession(true);
    try {
      const res = await fetch(
        `/api/sessions/${encodeURIComponent(session.projectDirName)}/${encodeURIComponent(session.sessionId)}`
      );
      if (res.ok) {
        const detail = (await res.json()) as SessionDetail;
        setActiveSummary(detail.summary);
        setLoadedMessages(detail.messages);
        setLoadedUsage(detail.totalUsage);
      }
    } finally {
      setLoadingSession(false);
    }
  };

  const handleNewChat = (customCwd?: string) => {
    setSidebarOpen(false);
    setActiveSummary(null);
    setActiveDraftId(makeId('draft'));
    setLoadedMessages([]);
    setLoadedUsage(EMPTY_USAGE);
    if (customCwd) setCwd(customCwd);
    setForkOnResume(false);
    textareaRef.current?.focus();
  };

  const handleJumpToRun = (target: RunRecord) => {
    setSidebarOpen(false);
    setForkOnResume(false);
    if (target.sessionId) {
      const matched = sessions.find((s) => s.sessionId === target.sessionId);
      if (matched) {
        setActiveSummary(matched);
        setCwd(matched.cwd);
        setActiveDraftId(target.viewKey);
        return;
      }
    }
    setActiveSummary(
      target.sessionId
        ? {
            sessionId: target.sessionId,
            projectDirName: '',
            cwd: target.cwd,
            projectName: target.projectName,
            source: 'cli',
            title: target.title,
            firstPrompt: '',
            lastPrompt: '',
            model: null,
            gitBranch: null,
            createdAt: target.startedAt,
            updatedAt: Date.now(),
            fileSize: 0,
            messageCount: target.messages.length,
            hasSubagents: false,
          }
        : null
    );
    setActiveDraftId(target.viewKey);
    setCwd(target.cwd);
  };

  const handleRenameSession = async (session: SessionSummary, title: string) => {
    const res = await fetch(
      `/api/sessions/${encodeURIComponent(session.projectDirName)}/${encodeURIComponent(session.sessionId)}/title`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      }
    );
    if (res.ok) {
      if (activeSummary?.sessionId === session.sessionId) {
        setActiveSummary((prev) => (prev ? { ...prev, title } : prev));
      }
      await fetchSessions();
    }
  };

  const handleDeleteSession = async (session: SessionSummary) => {
    const res = await fetch(
      `/api/sessions/${encodeURIComponent(session.projectDirName)}/${encodeURIComponent(session.sessionId)}`,
      { method: 'DELETE' }
    );
    if (res.ok) {
      if (activeSummary?.sessionId === session.sessionId) {
        handleNewChat(session.cwd);
      }
      await fetchSessions();
    }
  };

  const addImageFiles = (files: FileList | File[]) => {
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) continue;
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = result.indexOf(',');
        if (commaIdx === -1) return;
        const base64 = result.slice(commaIdx + 1);
        setAttachedImages((prev) => [
          ...prev,
          {
            id: makeId('img'),
            name: file.name || 'gorsel.png',
            mediaType: file.type || 'image/png',
            data: base64,
            previewUrl: result,
          },
        ]);
      };
      reader.readAsDataURL(file);
    }
  };

  const handlePromptChange = (val: string, cursorPos?: number) => {
    setPrompt(val);
    setSlashActiveIdx(0);
    const pos = cursorPos ?? val.length;
    const beforeCursor = val.slice(0, pos);
    const match = beforeCursor.match(/(?:^|\s)@([^\s@]*)$/);
    if (match) {
      setAtQuery(match[1]);
    } else {
      setAtQuery(null);
    }
  };

  const handleApplyAtFile = (item: WorkspaceFileItem) => {
    const el = textareaRef.current;
    const pos = el?.selectionStart ?? prompt.length;
    const before = prompt.slice(0, pos);
    const after = prompt.slice(pos);
    const replaced = before.replace(/@([^\s@]*)$/, `@${item.path}${item.isDir ? '/' : ' '}`);
    setPrompt(replaced + after);
    setAtQuery(null);
    requestAnimationFrame(() => {
      if (el) {
        el.focus();
        el.setSelectionRange(replaced.length, replaced.length);
      }
    });
  };

  const handleApplySlash = (entry: SlashMenuEntry) => {
    const act = entry.action ?? `insert:/${entry.name} `;
    if (act === 'clear') {
      setPrompt('');
      handleNewChat();
      return;
    }
    if (act === 'plan') {
      setPermissionMode((m) => (m === 'plan' ? 'default' : 'plan'));
      setPrompt('');
      return;
    }
    if (act === 'fork') {
      setForkOnResume((v) => !v);
      setPrompt('');
      return;
    }
    if (act.startsWith('tools:')) {
      const tab = act.slice(6) as ToolsTab;
      setToolsDrawerTab(tab);
      setPrompt('');
      return;
    }
    if (act.startsWith('send:')) {
      const text = act.slice(5);
      setPrompt('');
      handleSend(text);
      return;
    }
    const inserted = act.startsWith('insert:') ? act.slice(7) : `/${entry.name} `;
    setPrompt(inserted);
    textareaRef.current?.focus();
  };

  useEffect(() => {
    try {
      localStorage.setItem('ccw-permission-mode', permissionMode);
    } catch {
      // ignore
    }
  }, [permissionMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarCollapsed((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleSend = (overridePrompt?: string, overridePermMode?: string) => {
    const rawPrompt = overridePrompt !== undefined ? overridePrompt : prompt;
    const trimmed = rawPrompt.trim() || (attachedImages.length > 0 ? 'Bu görseli incele.' : '');
    if (!trimmed || isRunning) return;
    const effectivePermissionMode = overridePermMode ?? permissionMode;

    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setLoadedMessages((prev) => [
        ...prev,
        {
          id: makeId('sys'),
          role: 'system',
          timestamp: Date.now(),
          text: 'Sunucu WebSocket bağlantısı henüz hazır değil. Lütfen birkaç saniye bekleyin.',
        },
      ]);
      return;
    }

    const runId = makeId('run');
    const userMsgId = makeId('user');
    const assistantMsgId = makeId('assistant');
    const isFork = Boolean(activeSummary && forkOnResume);
    const targetViewKey = isFork ? makeId('draft') : currentViewKey;
    const targetCwd = activeSummary?.cwd || cwd;
    const targetProjectName =
      activeSummary?.projectName ||
      targetCwd.split(/[/\\]/).filter(Boolean).pop() ||
      'Proje';

    const baseMessages = isFork ? loadedMessages : displayedMessages;
    const baseUsage = isFork ? loadedUsage : displayedUsage;

    const currentImages = overridePrompt !== undefined ? [] : attachedImages;

    const newMessages: ParsedMessage[] = [
      ...baseMessages,
      {
        id: userMsgId,
        role: 'user',
        timestamp: Date.now(),
        text: trimmed,
        images:
          currentImages.length > 0
            ? currentImages.map((img) => ({ name: img.name, previewUrl: img.previewUrl }))
            : undefined,
      },
      {
        id: assistantMsgId,
        role: 'assistant',
        timestamp: Date.now(),
        blocks: [],
        isStreaming: true,
      },
    ];

    const record: RunRecord = {
      runId,
      viewKey: targetViewKey,
      sessionId: isFork ? null : activeSummary?.sessionId ?? null,
      cwd: targetCwd,
      projectName: targetProjectName,
      title: activeSummary?.title || trimmed.slice(0, 80),
      messages: newMessages,
      totalUsage: baseUsage,
      totalCostUsd: isFork ? 0 : activeRun?.totalCostUsd ?? 0,
      promptSuggestion: null,
      statusLabel: 'Gönderiliyor...',
      isRunning: true,
      streamingMsgId: assistantMsgId,
      blockIndexMap: new Map(),
      toolInputJson: new Map(),
      startedAt: Date.now(),
    };

    runsRef.current.set(targetViewKey, record);
    runIdToViewKeyRef.current.set(runId, targetViewKey);
    syncRuns();

    if (isFork) {
      setActiveSummary(null);
      setActiveDraftId(targetViewKey);
      setForkOnResume(false);
    }

    if (overridePrompt === undefined) {
      setPrompt('');
      setAttachedImages([]);
    }
    setAtQuery(null);

    const parsedBudget = Number(maxBudgetUsd);

    ws.send(
      JSON.stringify({
        type: 'run',
        runId,
        prompt: trimmed,
        cwd: targetCwd,
        resumeSessionId: activeSummary?.sessionId || undefined,
        projectDirName: activeSummary?.projectDirName || undefined,
        forkSession: isFork,
        accountId: activeAccount.id,
        autoFailover,
        model,
        fallbackModel,
        effort,
        permissionMode: effectivePermissionMode,
        addDirs,
        useWorktree,
        maxBudgetUsd: Number.isFinite(parsedBudget) && parsedBudget > 0 ? parsedBudget : undefined,
        appendSystemPrompt: appendSystemPrompt.trim() || undefined,
        images:
          currentImages.length > 0
            ? currentImages.map((img) => ({
                name: img.name,
                mediaType: img.mediaType,
                data: img.data,
              }))
            : undefined,
      })
    );
  };

  const handleStop = () => {
    const run = activeRun;
    const ws = wsRef.current;
    if (run && run.isRunning && ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'stop', runId: run.runId }));
      runsRef.current.set(run.viewKey, { ...run, statusLabel: 'Durduruluyor...' });
      syncRuns();
    }
  };

  const handleCopyLogin = async () => {
    try {
      await navigator.clipboard.writeText('claude auth login');
      setCopiedLoginCmd(true);
      setTimeout(() => setCopiedLoginCmd(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleCopyCwd = async (targetPath: string) => {
    if (!targetPath) return;
    try {
      await navigator.clipboard.writeText(targetPath);
      setCopiedCwd(true);
      setTimeout(() => setCopiedCwd(false), 1600);
    } catch {
      // ignore
    }
  };

  const handleCopyResume = async (sessionId: string) => {
    if (!sessionId) return;
    try {
      await navigator.clipboard.writeText(`claude --resume ${sessionId}`);
      setCopiedResume(true);
      setTimeout(() => setCopiedResume(false), 1600);
    } catch {
      // ignore
    }
  };

  const totalTokens =
    displayedUsage.inputTokens +
    displayedUsage.outputTokens +
    displayedUsage.cacheReadTokens +
    displayedUsage.cacheCreationTokens;

  return (
    <div className={`app-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      {sidebarOpen && (
        <div
          className="sidebar-backdrop mobile-only"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <Sidebar
        sessions={sessions}
        projects={projects}
        activeSessionId={activeSummary?.sessionId ?? null}
        runningSessionIds={runningSessionIds}
        runningCwds={runningCwds}
        sourceFilter={sourceFilter}
        projectFilter={projectFilter}
        searchQuery={searchQuery}
        loading={loadingList}
        isOpen={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
        onSourceFilterChange={setSourceFilter}
        onProjectFilterChange={setProjectFilter}
        onSearchChange={setSearchQuery}
        onSelectSession={handleSelectSession}
        onNewChat={(customDir) => handleNewChat(customDir)}
        onRenameSession={handleRenameSession}
        onDeleteSession={handleDeleteSession}
        onRefresh={fetchSessions}
      />

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn mobile-only"
              onClick={() => setSidebarOpen(true)}
              aria-label="Geçmiş Menüsü"
            >
              <Menu size={18} />
            </button>

            <button
              type="button"
              className="icon-btn desktop-only"
              onClick={() => setSidebarCollapsed((v) => !v)}
              title={sidebarCollapsed ? 'Kenar Çubuğunu Göster (Ctrl+B)' : 'Kenar Çubuğunu Gizle (Ctrl+B)'}
            >
              {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>

            <div className="topbar-title-group">
              <div className="topbar-title-row">
                <h2 className="topbar-title">
                  {activeSummary ? activeSummary.title : 'Yeni Claude Code Oturumu'}
                </h2>
                {activeSummary && (
                  <span className={`source-badge source-${activeSummary.source}`}>
                    {activeSummary.source === 'claude-vscode'
                      ? 'VS Code'
                      : activeSummary.source === 'cli'
                        ? 'CLI'
                        : activeSummary.source === 'claude-desktop'
                          ? 'Desktop'
                          : 'Yerel'}
                  </span>
                )}
              </div>

              <div className="topbar-meta-row">
                <button
                  type="button"
                  className={`cwd-pill ${copiedCwd ? 'copied' : ''}`}
                  onClick={() => {
                    if (activeSummary) {
                      handleCopyCwd(activeSummary.cwd);
                    } else if (!isRunning) {
                      setFolderPickerOpen(true);
                    }
                  }}
                  disabled={isRunning && !activeSummary}
                  title={
                    activeSummary
                      ? `Klasör yolunu kopyala: ${activeSummary.cwd}`
                      : 'Çalışma klasörünü değiştir'
                  }
                >
                  {copiedCwd ? <Check size={12} /> : <FolderOpen size={12} />}
                  <span>
                    {copiedCwd
                      ? 'Klasör yolu kopyalandı'
                      : activeSummary?.cwd || cwd || 'Klasör seçilmedi'}
                  </span>
                </button>

                {(gitStatus?.branch || activeSummary?.gitBranch) && (
                  <button
                    type="button"
                    className="branch-pill branch-btn"
                    onClick={() => setGitModalOpen(true)}
                    title={
                      gitStatus?.files.length
                        ? `${gitStatus.files.length} değişiklik — Git Diff ve İnceleme için tıklayın`
                        : 'Git Diff ve Değişiklikleri Görüntüle'
                    }
                  >
                    <GitBranch size={12} />
                    <span>{gitStatus?.branch || activeSummary?.gitBranch}</span>
                    {gitStatus && gitStatus.files.length > 0 && (
                      <span className="git-dirty-count">{gitStatus.files.length}</span>
                    )}
                  </button>
                )}

                {totalTokens > 0 && (
                  <span
                    className="token-summary-pill"
                    title={`Girdi: ${displayedUsage.inputTokens.toLocaleString('tr-TR')} • Çıktı: ${displayedUsage.outputTokens.toLocaleString('tr-TR')} • Önbellek Okuma: ${displayedUsage.cacheReadTokens.toLocaleString('tr-TR')} • Önbellek Yazma: ${displayedUsage.cacheCreationTokens.toLocaleString('tr-TR')}`}
                  >
                    {totalTokens.toLocaleString('tr-TR')} token
                    {totalCostUsd > 0 ? ` • $${totalCostUsd.toFixed(4)}` : ''}
                  </span>
                )}

                {changedFiles.length > 0 && (
                  <button
                    type="button"
                    className={`changed-files-pill ${changedFilesOpen ? 'active' : ''}`}
                    onClick={() => setChangedFilesOpen((v) => !v)}
                    title="Bu oturumda düzenlenen dosyaları göster"
                  >
                    <FileDiff size={12} />
                    <span>{changedFiles.length} dosya</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="topbar-right">
            {backgroundRuns.length > 0 && (
              <button
                type="button"
                className="bg-runs-pill"
                onClick={() => handleJumpToRun(backgroundRuns[0])}
                title={`Arka planda çalışan göreve geç: ${backgroundRuns[0].projectName}`}
              >
                <span className="pulse-dot-xs" />
                <span>
                  {backgroundRuns.length === 1
                    ? `Arka Plan: ${backgroundRuns[0].projectName}`
                    : `${backgroundRuns.length} Arka Plan Görevi`}
                </span>
              </button>
            )}

            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => setTerminalOpen(true)}
              title="Proje Terminali / Test Çalıştır (Ctrl+J)"
            >
              <Terminal size={14} />
              <span className="hide-sm">Terminal</span>
            </button>

            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => setToolsDrawerTab('mcp')}
              title="MCP Sunucuları, Eklentiler, CLAUDE.md, Skills & Doctor"
            >
              <Plug size={14} />
              <span className="hide-sm">Araçlar</span>
            </button>

            {activeSummary && (
              <>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => handleNewChat(activeSummary.cwd)}
                  title={`${activeSummary.projectName} klasöründe yeni sohbet başlat`}
                >
                  <Plus size={14} />
                  <span className="hide-sm">Yeni Sohbet</span>
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => handleCopyResume(activeSummary.sessionId)}
                  title={`Terminal komutu kopyala: claude --resume ${activeSummary.sessionId}`}
                >
                  {copiedResume ? <Check size={14} /> : <Terminal size={14} />}
                  <span className="hide-sm">
                    {copiedResume ? 'Kopyalandı' : 'Resume Kodu'}
                  </span>
                </button>
              </>
            )}

            {activeSummary?.projectDirName && (
              <a
                className="btn-secondary btn-sm"
                href={`/api/sessions/${encodeURIComponent(activeSummary.projectDirName)}/${encodeURIComponent(activeSummary.sessionId)}/export`}
                download
                title="Konuşmayı Markdown olarak indir"
              >
                <Download size={14} />
                <span className="hide-sm">Markdown</span>
              </a>
            )}

            <button
              type="button"
              className={`auth-pill auth-btn ${auth?.loggedIn ? 'auth-ok' : 'auth-warn'}`}
              onClick={() => setAccountsModalOpen(true)}
              title={`${activeAccount.name}${auth?.email ? ` (${auth.email})` : ''}${auth?.subscriptionType ? ` • ${auth.subscriptionType}` : ''}${autoFailover ? ' • Otomatik Limit Geçişi Açık' : ''} — Hesapları yönetmek için tıklayın`}
            >
              <span className="auth-dot" />
              <Users size={12} />
              <span>{auth?.loggedIn ? activeAccount.name : 'Oturum Açılmamış'}</span>
            </button>
          </div>
        </header>

        {auth && !auth.loggedIn && (
          <div className="auth-banner">
            <AlertCircle size={16} className="auth-banner-icon" />
            <div className="auth-banner-text">
              <strong>Claude CLI oturum süresi dolmuş veya giriş yapılmamış.</strong>{' '}
              VS Code ve CLI geçmişinizi incelemeye devam edebilirsiniz; canlı mesaj
              göndermek için terminalde <code>claude auth login</code> çalıştırın.
            </div>
            <div className="auth-banner-actions">
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => setAccountsModalOpen(true)}
              >
                <Users size={13} />
                <span>Hesaplar / Giriş</span>
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={handleCopyLogin}
              >
                {copiedLoginCmd ? <Check size={13} /> : <Copy size={13} />}
                <span>{copiedLoginCmd ? 'Kopyalandı' : 'Komutu Kopyala'}</span>
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={fetchHealth}
                disabled={checkingAuth}
                title="CLI giriş durumunu tekrar kontrol et"
              >
                <RefreshCw size={13} className={checkingAuth ? 'spin' : ''} />
                <span className="hide-sm">Kontrol Et</span>
              </button>
            </div>
          </div>
        )}

        {changedFilesOpen && changedFiles.length > 0 && (
          <div className="changed-files-drawer">
            <div className="changed-files-header">
              <span>Bu Oturumda Değiştirilen Dosyalar ({changedFiles.length})</span>
              <button
                type="button"
                className="icon-btn-xs"
                onClick={() => setChangedFilesOpen(false)}
              >
                <X size={13} />
              </button>
            </div>
            <div className="changed-files-list">
              {changedFiles.map((cf) => (
                <button
                  key={cf.path}
                  type="button"
                  className="changed-file-chip"
                  onClick={() => handleCopyCwd(cf.path)}
                  title={`Yolu kopyala: ${cf.path}`}
                >
                  <FileDiff size={12} />
                  <span>{cf.path}</span>
                  <span className="changed-file-counts">
                    {cf.edits > 0 ? `${cf.edits} edit` : ''}
                    {cf.edits > 0 && cf.writes > 0 ? ' • ' : ''}
                    {cf.writes > 0 ? `${cf.writes} write` : ''}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <MessageList
          messages={displayedMessages}
          loadingSession={loadingSession}
          isRunning={isRunning}
          sessions={sessions}
          projects={projects}
          onSelectSession={handleSelectSession}
          onStartInProject={(dir) => handleNewChat(dir)}
          onFilterSource={(source: SessionSource) => {
            setSourceFilter(source);
            setSidebarOpen(true);
          }}
          onOpenFolderPicker={() => setFolderPickerOpen(true)}
        />

        <footer className="composer-wrap">
          {statusLabel && (
            <div className="live-status-bar">
              <span className="pulse-dot" />
              <span>{statusLabel}</span>
            </div>
          )}

          {promptSuggestion && (
            <div className="suggestion-bar">
              <button
                type="button"
                className="suggestion-chip"
                onClick={() => handleSend(promptSuggestion)}
                title="Önerilen sonraki komutu gönder"
              >
                <Sparkles size={12} />
                <span>{promptSuggestion}</span>
              </button>
            </div>
          )}

          {permissionMode === 'plan' && displayedMessages.length > 0 && !isRunning && (
            <div className="plan-approve-bar">
              <span className="plan-approve-label">Plan hazır mı?</span>
              <div className="plan-approve-actions">
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={() => {
                    setPermissionMode('acceptEdits');
                    handleSend('Planı onayla ve uygula.', 'acceptEdits');
                  }}
                >
                  <Play size={12} />
                  <span>Planı Onayla & Uygula (Accept Edits)</span>
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => {
                    setPermissionMode('bypassPermissions');
                    handleSend('Planı onayla ve gerekli komutlarla birlikte tam uygula.', 'bypassPermissions');
                  }}
                >
                  <ShieldCheck size={12} />
                  <span>Tam Yetki ile Uygula (Bypass)</span>
                </button>
              </div>
            </div>
          )}

          <div
            className={`composer-box ${isDraggingImg ? 'dragging' : ''}`}
            onDragOver={(e) => {
              if (e.dataTransfer?.types.includes('Files')) {
                e.preventDefault();
                setIsDraggingImg(true);
              }
            }}
            onDragLeave={() => setIsDraggingImg(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingImg(false);
              if (e.dataTransfer?.files?.length) {
                addImageFiles(e.dataTransfer.files);
              }
            }}
          >
            {showSlashMenu && (
              <div className="autocomplete-popup" role="listbox" aria-label="Slash komutları">
                {slashSuggestions.map((item, idx) => (
                  <button
                    key={item.name}
                    type="button"
                    className={`autocomplete-item ${idx === slashActiveIdx ? 'active' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleApplySlash(item);
                    }}
                  >
                    <code className="autocomplete-name">/{item.name}</code>
                    <span className="autocomplete-desc">{item.description}</span>
                    <span className="autocomplete-badge">{item.badge}</span>
                  </button>
                ))}
              </div>
            )}

            {showAtMenu && (
              <div className="autocomplete-popup" role="listbox" aria-label="Dosya ve klasörler">
                {atFiles.map((item, idx) => (
                  <button
                    key={item.path}
                    type="button"
                    className={`autocomplete-item ${idx === atActiveIdx ? 'active' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleApplyAtFile(item);
                    }}
                  >
                    <code className="autocomplete-name">@{item.path}{item.isDir ? '/' : ''}</code>
                    <span className="autocomplete-badge">{item.isDir ? 'klasör' : 'dosya'}</span>
                  </button>
                ))}
              </div>
            )}

            {attachedImages.length > 0 && (
              <div className="attached-images-bar">
                {attachedImages.map((img) => (
                  <div key={img.id} className="attached-image-card">
                    <img src={img.previewUrl} alt={img.name} />
                    <button
                      type="button"
                      className="remove-image-btn"
                      onClick={() =>
                        setAttachedImages((prev) => prev.filter((x) => x.id !== img.id))
                      }
                      title="Görseli kaldır"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files) addImageFiles(e.target.files);
                e.target.value = '';
              }}
            />

            <textarea
              ref={textareaRef}
              rows={2}
              value={prompt}
              onChange={(e) => handlePromptChange(e.target.value, e.target.selectionStart)}
              onPaste={(e) => {
                if (e.clipboardData?.files?.length) {
                  const hasImg = Array.from(e.clipboardData.files).some((f) =>
                    f.type.startsWith('image/')
                  );
                  if (hasImg) {
                    e.preventDefault();
                    addImageFiles(e.clipboardData.files);
                  }
                }
              }}
              onKeyDown={(e) => {
                if (showSlashMenu) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSlashActiveIdx((i) => (i + 1) % slashSuggestions.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSlashActiveIdx((i) => (i - 1 + slashSuggestions.length) % slashSuggestions.length);
                    return;
                  }
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    handleApplySlash(slashSuggestions[slashActiveIdx] ?? slashSuggestions[0]);
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setPrompt('');
                    return;
                  }
                }

                if (showAtMenu) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setAtActiveIdx((i) => (i + 1) % atFiles.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setAtActiveIdx((i) => (i - 1 + atFiles.length) % atFiles.length);
                    return;
                  }
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    handleApplyAtFile(atFiles[atActiveIdx] ?? atFiles[0]);
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setAtQuery(null);
                    return;
                  }
                }

                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={
                activeSummary
                  ? `Mesaj yazın... (/ komutlar, @ dosya ekle, Ctrl+V görsel yapıştır)`
                  : 'Claude Code ile bir görev başlatın... (/ komutlar, @ dosya ekle, Ctrl+V görsel)'
              }
              disabled={isRunning}
            />

            {advancedOpen && (
              <div className="advanced-options-panel">
                <div className="adv-row">
                  <label className="adv-field">
                    <span>Yedek Model (--fallback-model)</span>
                    <select
                      value={fallbackModel}
                      onChange={(e) => setFallbackModel(e.target.value)}
                      disabled={isRunning}
                    >
                      <option value="default">Yok</option>
                      <option value="sonnet">Sonnet</option>
                      <option value="haiku">Haiku</option>
                      <option value="opus">Opus</option>
                    </select>
                  </label>

                  <label className="adv-field">
                    <span>Bütçe Limiti ($ USD)</span>
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      value={maxBudgetUsd}
                      onChange={(e) => setMaxBudgetUsd(e.target.value)}
                      placeholder="Sınırsız"
                      disabled={isRunning}
                    />
                  </label>

                  <label className="adv-checkbox">
                    <input
                      type="checkbox"
                      checked={useWorktree}
                      onChange={(e) => setUseWorktree(e.target.checked)}
                      disabled={isRunning}
                    />
                    <GitMerge size={13} />
                    <span>Git Worktree (--worktree)</span>
                  </label>
                </div>

                <label className="adv-field">
                  <span>Ek Sistem Talimatı (--append-system-prompt)</span>
                  <input
                    type="text"
                    value={appendSystemPrompt}
                    onChange={(e) => setAppendSystemPrompt(e.target.value)}
                    placeholder="Örn: Yanıtları kısa ve Türkçe tut..."
                    disabled={isRunning}
                  />
                </label>

                <div className="adv-dirs">
                  <div className="adv-dirs-head">
                    <span>Ek Çalışma Klasörleri (--add-dir)</span>
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => setAddDirPickerOpen(true)}
                      disabled={isRunning}
                    >
                      <FolderPlus size={12} />
                      <span>Klasör Ekle</span>
                    </button>
                  </div>
                  {addDirs.length > 0 && (
                    <div className="add-dirs-chips">
                      {addDirs.map((d) => (
                        <span key={d} className="add-dir-chip" title={d}>
                          <span>{d}</span>
                          <button
                            type="button"
                            onClick={() => setAddDirs((prev) => prev.filter((x) => x !== d))}
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="composer-toolbar">
              <div className="composer-options">
                <label className="option-chip" title="Model">
                  <Cpu size={13} />
                  <select
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    disabled={isRunning}
                  >
                    <option value="default">Varsayılan Model</option>
                    <option value="opus">Opus</option>
                    <option value="sonnet">Sonnet</option>
                    <option value="haiku">Haiku</option>
                  </select>
                </label>

                <label className="option-chip" title="Düşünme Eforu">
                  <Gauge size={13} />
                  <select
                    value={effort}
                    onChange={(e) => setEffort(e.target.value)}
                    disabled={isRunning}
                  >
                    <option value="default">Normal Efor</option>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="xhigh">XHigh</option>
                    <option value="max">Max</option>
                  </select>
                </label>

                <label className="option-chip" title="İzin Modu">
                  <ShieldCheck size={13} />
                  <select
                    value={permissionMode}
                    onChange={(e) => setPermissionMode(e.target.value)}
                    disabled={isRunning}
                  >
                    <option value="default">İzin: Varsayılan</option>
                    <option value="acceptEdits">İzin: Accept Edits</option>
                    <option value="auto">İzin: Auto</option>
                    <option value="plan">İzin: Plan Modu</option>
                    <option value="dontAsk">İzin: Dont Ask</option>
                    <option value="bypassPermissions">İzin: Bypass</option>
                  </select>
                </label>

                {activeSummary && (
                  <button
                    type="button"
                    className={`option-toggle ${forkOnResume ? 'active' : ''}`}
                    onClick={() => setForkOnResume((v) => !v)}
                    disabled={isRunning}
                    title="Açıkken orijinal VS Code oturumunu değiştirmeden yeni bir kopya (--fork-session) oluşturur"
                  >
                    <GitFork size={13} />
                    <span>{forkOnResume ? 'Dallandır (Fork)' : 'Devam Et (Resume)'}</span>
                  </button>
                )}

                <button
                  type="button"
                  className="option-toggle"
                  onClick={() => {
                    const next = prompt ? `${prompt}${prompt.endsWith(' ') ? '' : ' '}@` : '@';
                    handlePromptChange(next, next.length);
                    textareaRef.current?.focus();
                  }}
                  disabled={isRunning || !activeCwd}
                  title="Dosya veya klasör referansı ekle (@)"
                >
                  <AtSign size={13} />
                  <span className="hide-sm">Dosya</span>
                </button>

                <button
                  type="button"
                  className="option-toggle"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isRunning}
                  title="Görsel ekle (veya Ctrl+V ile yapıştır)"
                >
                  <ImagePlus size={13} />
                  <span className="hide-sm">Görsel</span>
                </button>

                <button
                  type="button"
                  className={`option-toggle ${advancedOpen || addDirs.length > 0 || useWorktree || Boolean(maxBudgetUsd) || Boolean(appendSystemPrompt) ? 'active' : ''}`}
                  onClick={() => setAdvancedOpen((v) => !v)}
                  title="Gelişmiş CLI Seçenekleri (--add-dir, --worktree, bütçe, sistem talimatı)"
                >
                  <SlidersHorizontal size={13} />
                </button>
              </div>

              <div className="composer-actions">
                {isRunning ? (
                  <button
                    type="button"
                    className="btn-stop"
                    onClick={handleStop}
                  >
                    <Square size={14} />
                    <span>Durdur</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-send"
                    onClick={() => handleSend()}
                    disabled={!prompt.trim() && attachedImages.length === 0}
                  >
                    <Send size={14} />
                    <span>Gönder</span>
                    <CornerDownLeft size={12} className="enter-hint" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </footer>
      </main>

      {folderPickerOpen && (
        <FolderPickerModal
          initialPath={cwd}
          onSelect={(selected) => {
            setCwd(selected);
            setFolderPickerOpen(false);
          }}
          onClose={() => setFolderPickerOpen(false)}
        />
      )}

      {addDirPickerOpen && (
        <FolderPickerModal
          initialPath={activeCwd || cwd}
          onSelect={(selected) => {
            setAddDirs((prev) => (prev.includes(selected) ? prev : [...prev, selected]));
            setAddDirPickerOpen(false);
          }}
          onClose={() => setAddDirPickerOpen(false)}
        />
      )}

      {toolsDrawerTab && (
        <ToolsDrawerModal
          initialTab={toolsDrawerTab}
          cwd={activeCwd}
          onInsertSlash={(slashText) => {
            setPrompt(slashText);
            textareaRef.current?.focus();
          }}
          onClose={() => setToolsDrawerTab(null)}
        />
      )}

      {gitModalOpen && (
        <GitPanelModal
          cwd={activeCwd}
          onAttachFile={(relPath) => {
            const next = prompt ? `${prompt}${prompt.endsWith(' ') ? '' : ' '}@${relPath} ` : `@${relPath} `;
            setPrompt(next);
            textareaRef.current?.focus();
          }}
          onSendPrompt={(text) => handleSend(text)}
          onClose={() => setGitModalOpen(false)}
        />
      )}

      {terminalOpen && (
        <TerminalDrawerModal
          cwd={activeCwd}
          onSendOutputToClaude={(text) => {
            setPrompt((prev) => (prev ? `${prev}\n\n${text}` : text));
            textareaRef.current?.focus();
          }}
          onClose={() => setTerminalOpen(false)}
        />
      )}

      {accountsModalOpen && (
        <AccountsModal
          activeSessionId={activeSummary?.sessionId ?? null}
          activeProjectDirName={activeSummary?.projectDirName}
          onAccountsChanged={() => {
            fetchHealth();
            fetchSessions();
          }}
          onClose={() => setAccountsModalOpen(false)}
        />
      )}
    </div>
  );
}

export default App;
