import React, { useMemo } from 'react';
import {
  Plus,
  Search,
  RefreshCw,
  Code2,
  Terminal,
  Laptop,
  Layers,
  FolderGit2,
  X,
} from 'lucide-react';
import type { ProjectSummary, SessionSource, SessionSummary } from '../types';

export type SourceFilter = 'all' | SessionSource;

interface Props {
  sessions: SessionSummary[];
  projects: ProjectSummary[];
  activeSessionId: string | null;
  sourceFilter: SourceFilter;
  projectFilter: string;
  searchQuery: string;
  loading: boolean;
  isOpen: boolean;
  onCloseMobile: () => void;
  onSourceFilterChange: (source: SourceFilter) => void;
  onProjectFilterChange: (projectDirName: string) => void;
  onSearchChange: (q: string) => void;
  onSelectSession: (session: SessionSummary) => void;
  onNewChat: () => void;
  onRefresh: () => void;
}

function getSourceBadge(source: SessionSource) {
  switch (source) {
    case 'claude-vscode':
      return { label: 'VS Code', cls: 'source-claude-vscode' };
    case 'cli':
      return { label: 'CLI', cls: 'source-cli' };
    case 'claude-desktop':
      return { label: 'Desktop', cls: 'source-claude-desktop' };
    default:
      return { label: 'Yerel', cls: 'source-unknown' };
  }
}

function getDateBucket(ts: number): string {
  const now = new Date();
  const d = new Date(ts);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86400_000;
  const startOfWeek = startOfToday - 7 * 86400_000;

  if (d.getTime() >= startOfToday) return 'Bugün';
  if (d.getTime() >= startOfYesterday) return 'Dün';
  if (d.getTime() >= startOfWeek) return 'Son 7 Gün';
  return 'Daha Eski';
}

function formatRelative(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'şimdi';
  if (mins < 60) return `${mins} dk`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} sa`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days} gün`;
  return new Date(ts).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
}

export const Sidebar: React.FC<Props> = ({
  sessions,
  projects,
  activeSessionId,
  sourceFilter,
  projectFilter,
  searchQuery,
  loading,
  isOpen,
  onCloseMobile,
  onSourceFilterChange,
  onProjectFilterChange,
  onSearchChange,
  onSelectSession,
  onNewChat,
  onRefresh,
}) => {
  const counts = useMemo(() => {
    const c = { all: sessions.length, vscode: 0, cli: 0, desktop: 0 };
    for (const s of sessions) {
      if (s.source === 'claude-vscode') c.vscode++;
      else if (s.source === 'cli') c.cli++;
      else if (s.source === 'claude-desktop') c.desktop++;
    }
    return c;
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sessions.filter((s) => {
      if (sourceFilter !== 'all' && s.source !== sourceFilter) return false;
      if (projectFilter !== 'all' && s.projectDirName !== projectFilter) return false;
      if (q) {
        return (
          s.title.toLowerCase().includes(q) ||
          s.firstPrompt.toLowerCase().includes(q) ||
          s.lastPrompt.toLowerCase().includes(q) ||
          s.cwd.toLowerCase().includes(q) ||
          s.sessionId.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [sessions, sourceFilter, projectFilter, searchQuery]);

  const grouped = useMemo(() => {
    const order = ['Bugün', 'Dün', 'Son 7 Gün', 'Daha Eski'];
    const buckets = new Map<string, SessionSummary[]>();
    for (const key of order) buckets.set(key, []);
    for (const s of filteredSessions) {
      const b = getDateBucket(s.updatedAt);
      buckets.get(b)?.push(s);
    }
    return order
      .map((label) => ({ label, items: buckets.get(label) ?? [] }))
      .filter((g) => g.items.length > 0);
  }, [filteredSessions]);

  return (
    <aside className={`sidebar ${isOpen ? 'open' : ''}`}>
      <div className="sidebar-header">
        <div className="brand">
          <div className="brand-mark">C</div>
          <div>
            <div className="brand-title">Claude Code Web</div>
            <div className="brand-sub">VS Code & CLI Geçmişi</div>
          </div>
        </div>
        <div className="sidebar-header-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={onRefresh}
            title="Geçmişi Yenile"
          >
            <RefreshCw size={15} className={loading ? 'spin' : ''} />
          </button>
          <button
            type="button"
            className="icon-btn mobile-only"
            onClick={onCloseMobile}
            title="Menüyü Kapat"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="sidebar-controls">
        <button type="button" className="new-chat-btn" onClick={onNewChat}>
          <Plus size={16} />
          <span>Yeni Sohbet</span>
        </button>

        <div className="search-box">
          <Search size={14} className="search-icon" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Sohbet, prompt veya proje ara..."
          />
          {searchQuery && (
            <button
              type="button"
              className="clear-search"
              onClick={() => onSearchChange('')}
            >
              <X size={12} />
            </button>
          )}
        </div>

        <div className="source-tabs">
          <button
            type="button"
            className={`source-tab ${sourceFilter === 'all' ? 'active' : ''}`}
            onClick={() => onSourceFilterChange('all')}
          >
            <Layers size={12} />
            <span>Tümü</span>
            <span className="tab-count">{counts.all}</span>
          </button>
          <button
            type="button"
            className={`source-tab tab-vscode ${sourceFilter === 'claude-vscode' ? 'active' : ''}`}
            onClick={() => onSourceFilterChange('claude-vscode')}
          >
            <Code2 size={12} />
            <span>VS Code</span>
            <span className="tab-count">{counts.vscode}</span>
          </button>
          <button
            type="button"
            className={`source-tab ${sourceFilter === 'cli' ? 'active' : ''}`}
            onClick={() => onSourceFilterChange('cli')}
          >
            <Terminal size={12} />
            <span>CLI</span>
            <span className="tab-count">{counts.cli}</span>
          </button>
          <button
            type="button"
            className={`source-tab ${sourceFilter === 'claude-desktop' ? 'active' : ''}`}
            onClick={() => onSourceFilterChange('claude-desktop')}
          >
            <Laptop size={12} />
            <span>Desktop</span>
            <span className="tab-count">{counts.desktop}</span>
          </button>
        </div>

        <div className="project-select-wrap">
          <FolderGit2 size={14} className="project-select-icon" />
          <select
            value={projectFilter}
            onChange={(e) => onProjectFilterChange(e.target.value)}
            aria-label="Projeye göre filtrele"
          >
            <option value="all">Tüm Projeler ({projects.length})</option>
            {projects.map((p) => (
              <option key={p.projectDirName} value={p.projectDirName}>
                {p.name} ({p.sessionCount})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="session-list">
        {grouped.length === 0 ? (
          <div className="sidebar-empty">
            {loading ? 'Geçmiş taranıyor...' : 'Eşleşen sohbet bulunamadı.'}
          </div>
        ) : (
          grouped.map((group) => (
            <div key={group.label} className="session-group">
              <div className="session-group-label">{group.label}</div>
              {group.items.map((s) => {
                const badge = getSourceBadge(s.source);
                const active = s.sessionId === activeSessionId;
                return (
                  <button
                    key={`${s.projectDirName}-${s.sessionId}`}
                    type="button"
                    className={`session-item ${active ? 'active' : ''}`}
                    onClick={() => onSelectSession(s)}
                  >
                    <div className="session-item-title">{s.title}</div>
                    <div className="session-item-meta">
                      <span className={`source-badge ${badge.cls}`}>{badge.label}</span>
                      <span className="session-project" title={s.cwd}>
                        {s.projectName}
                      </span>
                      <span className="session-time">{formatRelative(s.updatedAt)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          ))
        )}
      </div>
    </aside>
  );
};
