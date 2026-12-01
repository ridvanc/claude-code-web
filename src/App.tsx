import { useCallback, useEffect, useRef, useState } from 'react';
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
} from 'lucide-react';
import type {
  AssistantContentBlock,
  ClaudeAuthStatus,
  ParsedMessage,
  ProjectSummary,
  SessionDetail,
  SessionSource,
  SessionSummary,
  ToolUseBlock,
} from './types';
import { Sidebar, type SourceFilter } from './components/Sidebar';
import { MessageList } from './components/MessageList';
import { FolderPickerModal } from './components/FolderPickerModal';

function makeId(prefix = 'id'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function App() {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);

  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [projectFilter, setProjectFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [activeSummary, setActiveSummary] = useState<SessionSummary | null>(null);
  const [messages, setMessages] = useState<ParsedMessage[]>([]);
  const [totalUsage, setTotalUsage] = useState({
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
  });
  const [loadingSession, setLoadingSession] = useState(false);

  const [cwd, setCwd] = useState<string>('');
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);

  const [prompt, setPrompt] = useState('');
  const [model, setModel] = useState('default');
  const [effort, setEffort] = useState('default');
  const [permissionMode, setPermissionMode] = useState('default');
  const [forkOnResume, setForkOnResume] = useState(false);

  const [auth, setAuth] = useState<ClaudeAuthStatus | null>(null);
  const [copiedLoginCmd, setCopiedLoginCmd] = useState(false);
  const [copiedCwd, setCopiedCwd] = useState(false);
  const [copiedResume, setCopiedResume] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(false);

  const [isRunning, setIsRunning] = useState(false);
  const [statusLabel, setStatusLabel] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const streamingMsgIdRef = useRef<string | null>(null);
  const blockIndexMapRef = useRef<Map<number, number>>(new Map());
  const toolInputJsonRef = useRef<Map<number, string>>(new Map());
  const textareaRef = useRef<HTMLTextAreaElement>(null);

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
        const data = (await res.json()) as { auth: ClaudeAuthStatus };
        setAuth(data.auth);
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

  const handleClaudeEvent = useCallback(
    (event: Record<string, unknown>) => {
      const type = event.type;

      if (type === 'system') {
        if (event.subtype === 'init') {
          setStatusLabel('Claude hazırlanıyor...');
          const sid = typeof event.session_id === 'string' ? event.session_id : null;
          if (sid) {
            setActiveSummary((prev) =>
              prev
                ? { ...prev, sessionId: sid }
                : {
                    sessionId: sid,
                    projectDirName: '',
                    cwd: typeof event.cwd === 'string' ? event.cwd : cwd,
                    projectName: (typeof event.cwd === 'string' ? event.cwd : cwd)
                      .split('/')
                      .filter(Boolean)
                      .pop() || 'Proje',
                    source: 'cli',
                    title: 'Yeni Sohbet',
                    firstPrompt: '',
                    lastPrompt: '',
                    model: typeof event.model === 'string' ? event.model : null,
                    gitBranch: null,
                    createdAt: Date.now(),
                    updatedAt: Date.now(),
                    fileSize: 0,
                    messageCount: 1,
                    hasSubagents: false,
                  }
            );
          }
        } else if (event.subtype === 'status' && typeof event.status === 'string') {
          setStatusLabel(
            event.status === 'requesting' ? 'Yanıt bekleniyor...' : String(event.status)
          );
        }
        return;
      }

      if (type === 'stream_event' && event.event && typeof event.event === 'object') {
        const inner = event.event as Record<string, unknown>;
        const innerType = inner.type;
        const targetId = streamingMsgIdRef.current;
        if (!targetId) return;

        if (innerType === 'content_block_start') {
          const idx = Number(inner.index ?? 0);
          const cb = inner.content_block as Record<string, unknown> | undefined;
          if (!cb) return;

          setMessages((prev) =>
            prev.map((m) => {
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
                toolInputJsonRef.current.set(idx, '');
              }
              if (newBlock) {
                blockIndexMapRef.current.set(idx, blocks.length);
                blocks.push(newBlock);
              }
              return { ...m, blocks };
            })
          );
        } else if (innerType === 'content_block_delta') {
          const idx = Number(inner.index ?? 0);
          const delta = inner.delta as Record<string, unknown> | undefined;
          if (!delta) return;

          if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
            const nextJson = (toolInputJsonRef.current.get(idx) ?? '') + delta.partial_json;
            toolInputJsonRef.current.set(idx, nextJson);
            return;
          }

          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== targetId) return m;
              const mappedIdx = blockIndexMapRef.current.get(idx);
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
            })
          );
        } else if (innerType === 'content_block_stop') {
          const idx = Number(inner.index ?? 0);
          const rawJson = toolInputJsonRef.current.get(idx);
          if (rawJson) {
            try {
              const parsedInput = JSON.parse(rawJson) as Record<string, unknown>;
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== targetId) return m;
                  const mappedIdx = blockIndexMapRef.current.get(idx);
                  if (mappedIdx === undefined || !m.blocks?.[mappedIdx]) return m;
                  const blocks = [...m.blocks];
                  const targetBlock = blocks[mappedIdx];
                  if (targetBlock.type === 'tool_use') {
                    blocks[mappedIdx] = { ...targetBlock, input: parsedInput };
                  }
                  return { ...m, blocks };
                })
              );
            } catch {
              // ignore partial parse failure
            }
          }
        }
        return;
      }

      if (type === 'assistant' && event.message && typeof event.message === 'object') {
        const msgObj = event.message as Record<string, unknown>;
        const targetId = streamingMsgIdRef.current;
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
          setMessages((prev) =>
            prev.map((m) =>
              m.id === targetId
                ? {
                    ...m,
                    model: typeof msgObj.model === 'string' ? msgObj.model : m.model,
                    blocks,
                    usage: usage ?? m.usage,
                    isError: Boolean(event.is_api_error_message || event.error),
                  }
                : m
            )
          );
        }
        return;
      }

      if (type === 'user' && event.message && typeof event.message === 'object') {
        const msgObj = event.message as Record<string, unknown>;
        if (!Array.isArray(msgObj.content)) return;

        // Attach tool results to any matching tool_use in messages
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
          setMessages((prev) =>
            prev.map((m) => {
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
            })
          );
          // Prepare a fresh streaming assistant bubble for the next turn after tool results
          const nextAssistantId = makeId('assistant');
          streamingMsgIdRef.current = nextAssistantId;
          blockIndexMapRef.current.clear();
          toolInputJsonRef.current.clear();
          setMessages((prev) => [
            ...prev,
            {
              id: nextAssistantId,
              role: 'assistant',
              timestamp: Date.now(),
              blocks: [],
              isStreaming: true,
            },
          ]);
        }
        return;
      }

      if (type === 'result') {
        const rawUsage = event.usage as Record<string, unknown> | undefined;
        if (rawUsage) {
          setTotalUsage((u) => ({
            inputTokens: u.inputTokens + Number(rawUsage.input_tokens ?? 0),
            outputTokens: u.outputTokens + Number(rawUsage.output_tokens ?? 0),
            cacheReadTokens: u.cacheReadTokens + Number(rawUsage.cache_read_input_tokens ?? 0),
            cacheCreationTokens:
              u.cacheCreationTokens + Number(rawUsage.cache_creation_input_tokens ?? 0),
          }));
        }
        if (event.is_error && typeof event.result === 'string' && event.result.includes('authenticate')) {
          fetchHealth();
        }
      }
    },
    [cwd, fetchHealth]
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
          if (payload.type === 'run_started') {
            setIsRunning(true);
            setStatusLabel('Claude başlatıldı...');
          } else if (payload.type === 'claude_event' && payload.event) {
            handleClaudeEvent(payload.event as Record<string, unknown>);
          } else if (payload.type === 'run_stderr' && typeof payload.text === 'string') {
            setStatusLabel(payload.text.slice(0, 100));
          } else if (payload.type === 'run_error') {
            setIsRunning(false);
            setStatusLabel(null);
            setMessages((prev) => [
              ...prev,
              {
                id: makeId('sys'),
                role: 'system',
                timestamp: Date.now(),
                text: `Çalıştırma hatası: ${String(payload.error ?? 'Bilinmeyen hata')}`,
              },
            ]);
          } else if (payload.type === 'run_finished') {
            setIsRunning(false);
            setStatusLabel(null);
            const targetId = streamingMsgIdRef.current;
            if (targetId) {
              setMessages((prev) =>
                prev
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
                    (m) =>
                      m.role !== 'assistant' || (m.blocks && m.blocks.length > 0)
                  )
              );
            }
            streamingMsgIdRef.current = null;
            activeRunIdRef.current = null;
            fetchSessions();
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
  }, [fetchSessions, handleClaudeEvent]);

  const handleSelectSession = async (session: SessionSummary) => {
    if (isRunning) return;
    setSidebarOpen(false);
    setLoadingSession(true);
    setActiveSummary(session);
    setCwd(session.cwd);
    setForkOnResume(false);

    try {
      const res = await fetch(
        `/api/sessions/${encodeURIComponent(session.projectDirName)}/${encodeURIComponent(session.sessionId)}`
      );
      if (res.ok) {
        const detail = (await res.json()) as SessionDetail;
        setActiveSummary(detail.summary);
        setMessages(detail.messages);
        setTotalUsage(detail.totalUsage);
      }
    } finally {
      setLoadingSession(false);
    }
  };

  const handleNewChat = (customCwd?: string) => {
    if (isRunning) return;
    setSidebarOpen(false);
    setActiveSummary(null);
    setMessages([]);
    setTotalUsage({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
    });
    if (customCwd) setCwd(customCwd);
    setForkOnResume(false);
    textareaRef.current?.focus();
  };

  const handleSend = () => {
    const trimmed = prompt.trim();
    if (!trimmed || isRunning) return;

    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setMessages((prev) => [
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

    activeRunIdRef.current = runId;
    streamingMsgIdRef.current = assistantMsgId;
    blockIndexMapRef.current.clear();
    toolInputJsonRef.current.clear();

    setMessages((prev) => [
      ...prev,
      {
        id: userMsgId,
        role: 'user',
        timestamp: Date.now(),
        text: trimmed,
      },
      {
        id: assistantMsgId,
        role: 'assistant',
        timestamp: Date.now(),
        blocks: [],
        isStreaming: true,
      },
    ]);

    setPrompt('');
    setIsRunning(true);
    setStatusLabel('Gönderiliyor...');

    ws.send(
      JSON.stringify({
        type: 'run',
        runId,
        prompt: trimmed,
        cwd: activeSummary?.cwd || cwd,
        resumeSessionId: activeSummary?.sessionId || undefined,
        forkSession: activeSummary ? forkOnResume : false,
        model,
        effort,
        permissionMode,
      })
    );
  };

  const handleStop = () => {
    const runId = activeRunIdRef.current;
    const ws = wsRef.current;
    if (runId && ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'stop', runId }));
      setStatusLabel('Durduruluyor...');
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
    totalUsage.inputTokens +
    totalUsage.outputTokens +
    totalUsage.cacheReadTokens +
    totalUsage.cacheCreationTokens;

  return (
    <div className="app-shell">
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

                {activeSummary?.gitBranch && (
                  <span className="branch-pill">
                    <GitBranch size={12} />
                    <span>{activeSummary.gitBranch}</span>
                  </span>
                )}

                {totalTokens > 0 && (
                  <span
                    className="token-summary-pill"
                    title={`Girdi: ${totalUsage.inputTokens.toLocaleString('tr-TR')} • Çıktı: ${totalUsage.outputTokens.toLocaleString('tr-TR')} • Önbellek Okuma: ${totalUsage.cacheReadTokens.toLocaleString('tr-TR')} • Önbellek Yazma: ${totalUsage.cacheCreationTokens.toLocaleString('tr-TR')}`}
                  >
                    {totalTokens.toLocaleString('tr-TR')} token
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="topbar-right">
            {activeSummary && (
              <>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => handleNewChat(activeSummary.cwd)}
                  disabled={isRunning}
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

            <div
              className={`auth-pill ${auth?.loggedIn ? 'auth-ok' : 'auth-warn'}`}
              title={auth?.cliVersion ? `Claude CLI ${auth.cliVersion}` : undefined}
            >
              <span className="auth-dot" />
              <span>{auth?.loggedIn ? 'CLI Bağlı' : 'Oturum Açılmamış'}</span>
            </div>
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

        <MessageList
          messages={messages}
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
          onOpenFolderPicker={() => !isRunning && setFolderPickerOpen(true)}
        />

        <footer className="composer-wrap">
          {statusLabel && (
            <div className="live-status-bar">
              <span className="pulse-dot" />
              <span>{statusLabel}</span>
            </div>
          )}

          <div className="composer-box">
            <textarea
              ref={textareaRef}
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={
                activeSummary
                  ? `${activeSummary.source === 'claude-vscode' ? 'VS Code' : 'Mevcut'} oturumuna devam etmek için mesaj yazın... (Enter: Gönder, Shift+Enter: Yeni satır)`
                  : 'Claude Code ile bir görev başlatın... (Enter: Gönder, Shift+Enter: Yeni satır)'
              }
              disabled={isRunning}
            />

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
                    <option value="plan">İzin: Plan Modu</option>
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
                    onClick={handleSend}
                    disabled={!prompt.trim()}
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
    </div>
  );
}

export default App;
