import React, { useEffect, useRef, useState } from 'react';
import {
  Brain,
  ChevronDown,
  ChevronRight,
  Code2,
  FolderGit2,
  FolderOpen,
  Sparkles,
  Terminal,
  Laptop,
  User,
  FileCode2,
  MessageSquare,
  AlertTriangle,
  Copy,
  Check,
  ArrowDown,
} from 'lucide-react';
import type {
  ContextTag,
  ParsedMessage,
  ProjectSummary,
  SessionSource,
  SessionSummary,
  ThinkingBlock,
} from '../types';
import { MarkdownContent } from './MarkdownContent';
import { ToolCallCard } from './ToolCallCard';

interface Props {
  messages: ParsedMessage[];
  loadingSession: boolean;
  isRunning: boolean;
  sessions: SessionSummary[];
  projects: ProjectSummary[];
  onSelectSession: (session: SessionSummary) => void;
  onStartInProject: (cwd: string) => void;
  onFilterSource: (source: SessionSource) => void;
  onOpenFolderPicker: () => void;
}

const ThinkingView: React.FC<{ block: ThinkingBlock }> = ({ block }) => {
  const [open, setOpen] = useState(false);
  const seconds = block.durationMs ? (block.durationMs / 1000).toFixed(1) : null;

  return (
    <div className="thinking-block">
      <button
        type="button"
        className="thinking-toggle"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <Brain size={13} />
        <span>Düşünme Süreci{seconds ? ` (${seconds}s)` : ''}</span>
      </button>
      {open && (
        <div className="thinking-content">
          {block.thinking ? (
            <MarkdownContent content={block.thinking} />
          ) : (
            <span className="muted-italic">
              (İmzalanmış düşünme bloğu — metin özeti kaydedilmemiş)
            </span>
          )}
        </div>
      )}
    </div>
  );
};

const ContextTagsBar: React.FC<{ tags: ContextTag[] }> = ({ tags }) => {
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  const labelForTag = (tag: string, content: string) => {
    if (tag === 'ide_opened_file') {
      const m = content.match(/([^\s/\\]+\.[a-zA-Z0-9]+)/);
      return `VS Code Dosya: ${m ? m[1] : 'Açık dosya'}`;
    }
    if (tag === 'ide_selection') return 'VS Code Seçim';
    if (tag === 'browser_instruction') return 'Tarayıcı Aracı Talimatı';
    if (tag === 'system-reminder') return 'Sistem Notu';
    return tag;
  };

  return (
    <div className="context-tags-wrap">
      <div className="context-tags-row">
        {tags.map((t, idx) => (
          <button
            key={`${t.tag}-${idx}`}
            type="button"
            className={`context-tag-pill ${expandedIdx === idx ? 'active' : ''}`}
            onClick={() => setExpandedIdx(expandedIdx === idx ? null : idx)}
          >
            <FileCode2 size={12} />
            <span>{labelForTag(t.tag, t.content)}</span>
          </button>
        ))}
      </div>
      {expandedIdx !== null && tags[expandedIdx] && (
        <pre className="context-tag-detail">{tags[expandedIdx].content}</pre>
      )}
    </div>
  );
};

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('tr-TR', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function getSourceLabel(source: SessionSource): string {
  switch (source) {
    case 'claude-vscode':
      return 'VS Code';
    case 'cli':
      return 'CLI';
    case 'claude-desktop':
      return 'Desktop';
    default:
      return 'Yerel';
  }
}

function getMessagePlainText(msg: ParsedMessage): string {
  if (msg.role === 'user') return msg.text ?? '';
  const parts: string[] = [];
  for (const b of msg.blocks ?? []) {
    if (b.type === 'text' && b.text) parts.push(b.text);
  }
  return parts.join('\n\n').trim();
}

export const MessageList: React.FC<Props> = ({
  messages,
  loadingSession,
  isRunning,
  sessions,
  projects,
  onSelectSession,
  onStartInProject,
  onFilterSource,
  onOpenFolderPicker,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottomRef.current = distanceFromBottom < 120;
    setShowScrollBottom(distanceFromBottom > 240);
  };

  useEffect(() => {
    if (nearBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: isRunning ? 'auto' : 'smooth', block: 'end' });
    }
  }, [messages, isRunning]);

  const scrollToBottom = () => {
    nearBottomRef.current = true;
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  };

  const handleCopyMessage = async (msg: ParsedMessage) => {
    const text = getMessagePlainText(msg);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsgId(msg.id);
      setTimeout(() => {
        setCopiedMsgId((prev) => (prev === msg.id ? null : prev));
      }, 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  if (loadingSession) {
    return (
      <div className="messages-scroll">
        <div className="empty-state">
          <div className="pulse-orb" />
          <p>Oturum geçmişi yükleniyor...</p>
        </div>
      </div>
    );
  }

  if (messages.length === 0) {
    const recentSessions = sessions.slice(0, 6);
    const cliCount = sessions.filter((s) => s.source === 'cli').length;
    const vscodeCount = sessions.filter((s) => s.source === 'claude-vscode').length;
    const desktopCount = sessions.filter((s) => s.source === 'claude-desktop').length;

    return (
      <div className="messages-scroll">
        <div className="welcome-container">
          <div className="welcome-hero">
            <div className="welcome-logo">
              <Sparkles size={26} />
            </div>
            <h1>Claude Code Web</h1>
            <p>
              VS Code eklentisi, Terminal CLI ve Claude Desktop geçmişiniz tek bir web
              arayüzünde. Geçmiş sohbetleri inceleyin veya kaldığınız yerden devam edin.
            </p>
          </div>

          <div className="stats-grid">
            <button
              type="button"
              className="stat-card stat-vscode stat-clickable"
              onClick={() => onFilterSource('claude-vscode')}
              title="VS Code oturumlarını filtrele"
            >
              <Code2 size={18} />
              <div>
                <div className="stat-value">{vscodeCount}</div>
                <div className="stat-label">VS Code Oturumu</div>
              </div>
            </button>
            <button
              type="button"
              className="stat-card stat-cli stat-clickable"
              onClick={() => onFilterSource('cli')}
              title="CLI oturumlarını filtrele"
            >
              <Terminal size={18} />
              <div>
                <div className="stat-value">{cliCount}</div>
                <div className="stat-label">CLI Oturumu</div>
              </div>
            </button>
            <button
              type="button"
              className="stat-card stat-desktop stat-clickable"
              onClick={() => onFilterSource('claude-desktop')}
              title="Desktop oturumlarını filtrele"
            >
              <Laptop size={18} />
              <div>
                <div className="stat-value">{desktopCount}</div>
                <div className="stat-label">Desktop Oturumu</div>
              </div>
            </button>
            <button
              type="button"
              className="stat-card stat-proj stat-clickable"
              onClick={onOpenFolderPicker}
              title="Yeni sohbet için klasör seç"
            >
              <FolderGit2 size={18} />
              <div>
                <div className="stat-value">{projects.length}</div>
                <div className="stat-label">Proje Klasörü</div>
              </div>
            </button>
          </div>

          {recentSessions.length > 0 && (
            <div className="welcome-section">
              <h2>Son Sohbetler</h2>
              <div className="quick-cards">
                {recentSessions.map((s) => (
                  <button
                    key={`${s.projectDirName}-${s.sessionId}`}
                    type="button"
                    className="quick-card"
                    onClick={() => onSelectSession(s)}
                  >
                    <div className="quick-card-top">
                      <span className={`source-badge source-${s.source}`}>
                        {getSourceLabel(s.source)}
                      </span>
                      <span className="quick-project">{s.projectName}</span>
                    </div>
                    <div className="quick-card-title">{s.title}</div>
                    <div className="quick-card-meta">
                      <span>{new Date(s.updatedAt).toLocaleDateString('tr-TR')}</span>
                      {s.model && <span>{s.model}</span>}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="welcome-section">
            <h2>Projelerde Yeni Sohbet Başlat</h2>
            <div className="project-chips">
              {projects.slice(0, 8).map((p) => (
                <button
                  key={p.projectDirName}
                  type="button"
                  className="project-chip"
                  onClick={() => onStartInProject(p.cwd)}
                  title={p.cwd}
                >
                  <FolderGit2 size={14} />
                  <span>{p.name}</span>
                  <span className="chip-count">{p.sessionCount}</span>
                </button>
              ))}
              <button
                type="button"
                className="project-chip project-chip-browse"
                onClick={onOpenFolderPicker}
              >
                <FolderOpen size={14} />
                <span>Başka Klasör Seç...</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="messages-scroll-wrap">
      <div className="messages-scroll" ref={scrollRef} onScroll={handleScroll}>
        <div className="messages-container">
          {messages.map((msg) => {
            if (msg.role === 'user') {
              const canCopy = Boolean(msg.text?.trim());
              return (
                <div key={msg.id} className="message-row message-user">
                  <div className="avatar avatar-user">
                    <User size={15} />
                  </div>
                  <div className="message-body">
                    <div className="message-meta">
                      <span className="message-author">Siz</span>
                      <span className="message-time">{formatTime(msg.timestamp)}</span>
                      {canCopy && (
                        <button
                          type="button"
                          className={`msg-copy-btn ${copiedMsgId === msg.id ? 'copied' : ''}`}
                          onClick={() => handleCopyMessage(msg)}
                          title="Mesajı kopyala"
                        >
                          {copiedMsgId === msg.id ? <Check size={12} /> : <Copy size={12} />}
                          <span>{copiedMsgId === msg.id ? 'Kopyalandı' : 'Kopyala'}</span>
                        </button>
                      )}
                    </div>
                    {msg.contextTags && msg.contextTags.length > 0 && (
                      <ContextTagsBar tags={msg.contextTags} />
                    )}
                    {msg.images && msg.images.length > 0 && (
                      <div className="user-images-row">
                        {msg.images.map((img, i) => (
                          <img
                            key={`${img.name}-${i}`}
                            src={img.previewUrl}
                            alt={img.name}
                            className="user-image-thumb"
                          />
                        ))}
                      </div>
                    )}
                    {msg.text && <div className="user-text">{msg.text}</div>}
                  </div>
                </div>
              );
            }

            if (msg.role === 'system') {
              return (
                <div key={msg.id} className="message-system">
                  <AlertTriangle size={14} />
                  <span>{msg.text}</span>
                </div>
              );
            }

            const assistantText = getMessagePlainText(msg);

            return (
              <div
                key={msg.id}
                className={`message-row message-assistant ${msg.isError ? 'message-error' : ''}`}
              >
                <div className="avatar avatar-claude">
                  <Sparkles size={15} />
                </div>
                <div className="message-body">
                  <div className="message-meta">
                    <span className="message-author">Claude</span>
                    {msg.model && msg.model !== '<synthetic>' && (
                      <span className="model-pill">{msg.model}</span>
                    )}
                    <span className="message-time">{formatTime(msg.timestamp)}</span>
                    {msg.usage && msg.usage.outputTokens > 0 && (
                      <span className="usage-pill">
                        {msg.usage.outputTokens.toLocaleString('tr-TR')} tok
                      </span>
                    )}
                    {assistantText && !msg.isStreaming && (
                      <button
                        type="button"
                        className={`msg-copy-btn ${copiedMsgId === msg.id ? 'copied' : ''}`}
                        onClick={() => handleCopyMessage(msg)}
                        title="Yanıtı kopyala"
                      >
                        {copiedMsgId === msg.id ? <Check size={12} /> : <Copy size={12} />}
                        <span>{copiedMsgId === msg.id ? 'Kopyalandı' : 'Kopyala'}</span>
                      </button>
                    )}
                  </div>

                  <div className="assistant-blocks">
                    {(msg.blocks ?? []).map((block, i) => {
                      if (block.type === 'thinking') {
                        return <ThinkingView key={`think-${i}`} block={block} />;
                      }
                      if (block.type === 'tool_use') {
                        return <ToolCallCard key={block.id || `tool-${i}`} block={block} />;
                      }
                      if (block.type === 'text') {
                        return (
                          <MarkdownContent
                            key={`text-${i}`}
                            content={block.text}
                          />
                        );
                      }
                      return null;
                    })}

                    {msg.isStreaming && (
                      <div className="streaming-indicator">
                        <span className="dot" />
                        <span className="dot" />
                        <span className="dot" />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {messages.length > 0 && !isRunning && (
            <div className="history-end-note">
              <MessageSquare size={13} />
              <span>
                Bu sohbete devam etmek için aşağıdan mesaj yazabilirsiniz.
              </span>
            </div>
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {showScrollBottom && (
        <button
          type="button"
          className="scroll-bottom-btn"
          onClick={scrollToBottom}
          title="En alta git"
        >
          <ArrowDown size={15} />
          <span>En Alta İn</span>
        </button>
      )}
    </div>
  );
};
