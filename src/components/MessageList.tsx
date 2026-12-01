import React, { useEffect, useRef, useState } from 'react';
import {
  Brain,
  ChevronDown,
  ChevronRight,
  Code2,
  FolderGit2,
  Sparkles,
  Terminal,
  Laptop,
  User,
  FileCode2,
  MessageSquare,
  AlertTriangle,
} from 'lucide-react';
import type {
  ContextTag,
  ParsedMessage,
  ProjectSummary,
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

export const MessageList: React.FC<Props> = ({
  messages,
  loadingSession,
  isRunning,
  sessions,
  projects,
  onSelectSession,
  onStartInProject,
}) => {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, isRunning]);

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
    const vscodeSessions = sessions.filter((s) => s.source === 'claude-vscode').slice(0, 6);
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
            <div className="stat-card stat-vscode">
              <Code2 size={18} />
              <div>
                <div className="stat-value">{vscodeCount}</div>
                <div className="stat-label">VS Code Oturumu</div>
              </div>
            </div>
            <div className="stat-card stat-cli">
              <Terminal size={18} />
              <div>
                <div className="stat-value">{cliCount}</div>
                <div className="stat-label">CLI Oturumu</div>
              </div>
            </div>
            <div className="stat-card stat-desktop">
              <Laptop size={18} />
              <div>
                <div className="stat-value">{desktopCount}</div>
                <div className="stat-label">Desktop Oturumu</div>
              </div>
            </div>
            <div className="stat-card stat-proj">
              <FolderGit2 size={18} />
              <div>
                <div className="stat-value">{projects.length}</div>
                <div className="stat-label">Proje Klasörü</div>
              </div>
            </div>
          </div>

          {vscodeSessions.length > 0 && (
            <div className="welcome-section">
              <h2>Son VS Code Sohbetleri</h2>
              <div className="quick-cards">
                {vscodeSessions.map((s) => (
                  <button
                    key={`${s.projectDirName}-${s.sessionId}`}
                    type="button"
                    className="quick-card"
                    onClick={() => onSelectSession(s)}
                  >
                    <div className="quick-card-top">
                      <span className="source-badge source-claude-vscode">VS Code</span>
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

          {projects.length > 0 && (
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
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="messages-scroll">
      <div className="messages-container">
        {messages.map((msg) => {
          if (msg.role === 'user') {
            return (
              <div key={msg.id} className="message-row message-user">
                <div className="avatar avatar-user">
                  <User size={15} />
                </div>
                <div className="message-body">
                  <div className="message-meta">
                    <span className="message-author">Siz</span>
                    <span className="message-time">{formatTime(msg.timestamp)}</span>
                  </div>
                  {msg.contextTags && msg.contextTags.length > 0 && (
                    <ContextTagsBar tags={msg.contextTags} />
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
  );
};
