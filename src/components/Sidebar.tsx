import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Search,
  RefreshCw,
  Code2,
  Terminal,
  Laptop,
  Layers,
  FolderGit2,
  Folder,
  FolderOpen,
  ChevronRight,
  ChevronDown,
  ChevronsUpDown,
  ChevronsDownUp,
  Clock,
  Pencil,
  Trash2,
  Check,
  X,
} from 'lucide-react';
import type { ProjectSummary, SessionSource, SessionSummary } from '../types';

export type SourceFilter = 'all' | SessionSource;
type GroupByMode = 'folder' | 'date';

interface Props {
  sessions: SessionSummary[];
  projects: ProjectSummary[];
  activeSessionId: string | null;
  runningSessionIds: Set<string>;
  runningCwds: Set<string>;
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
  onNewChat: (cwd?: string) => void;
  onRenameSession: (session: SessionSummary, title: string) => Promise<void>;
  onDeleteSession: (session: SessionSummary) => Promise<void>;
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
  runningSessionIds,
  runningCwds,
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
  onRenameSession,
  onDeleteSession,
  onRefresh,
}) => {
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [groupBy, setGroupBy] = useState<GroupByMode>(() => {
    try {
      return localStorage.getItem('ccw-sidebar-group-by') === 'date' ? 'date' : 'folder';
    } catch {
      return 'folder';
    }
  });
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (projectFilter !== 'all') {
      setExpandedFolders((prev) => {
        if (prev.has(projectFilter)) return prev;
        const next = new Set(prev);
        next.add(projectFilter);
        return next;
      });
    }
  }, [projectFilter]);

  const handleGroupByChange = (mode: GroupByMode) => {
    setGroupBy(mode);
    try {
      localStorage.setItem('ccw-sidebar-group-by', mode);
    } catch {
      // ignore storage errors
    }
  };

  const toggleFolder = (projectDirName: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(projectDirName)) {
        next.delete(projectDirName);
      } else {
        next.add(projectDirName);
      }
      return next;
    });
  };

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

  const groupedByDate = useMemo(() => {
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

  const groupedByFolder = useMemo(() => {
    const map = new Map<
      string,
      {
        projectDirName: string;
        name: string;
        cwd: string;
        items: SessionSummary[];
        lastUpdatedAt: number;
      }
    >();
    for (const s of filteredSessions) {
      const existing = map.get(s.projectDirName);
      if (!existing) {
        map.set(s.projectDirName, {
          projectDirName: s.projectDirName,
          name: s.projectName,
          cwd: s.cwd,
          items: [s],
          lastUpdatedAt: s.updatedAt,
        });
      } else {
        existing.items.push(s);
        if (s.updatedAt > existing.lastUpdatedAt) {
          existing.lastUpdatedAt = s.updatedAt;
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.lastUpdatedAt - a.lastUpdatedAt);
  }, [filteredSessions]);

  const isSearching = searchQuery.trim().length > 0;
  const allFoldersExpanded =
    groupedByFolder.length > 0 &&
    groupedByFolder.every((g) => expandedFolders.has(g.projectDirName));

  const toggleAllFolders = () => {
    if (allFoldersExpanded) {
      setExpandedFolders(new Set());
    } else {
      setExpandedFolders(new Set(groupedByFolder.map((g) => g.projectDirName)));
    }
  };

  const renderSessionItem = (s: SessionSummary, hideProjectName = false) => {
    const badge = getSourceBadge(s.source);
    const active = s.sessionId === activeSessionId;
    const isSessionRunning = runningSessionIds.has(s.sessionId);
    const itemKey = `${s.projectDirName}-${s.sessionId}`;
    const isEditing = editingKey === itemKey;

    if (isEditing) {
      return (
        <form
          key={itemKey}
          className={`session-item session-editing ${active ? 'active' : ''}`}
          onSubmit={async (e) => {
            e.preventDefault();
            const trimmed = editTitle.trim();
            if (trimmed) {
              await onRenameSession(s, trimmed);
            }
            setEditingKey(null);
          }}
        >
          <input
            type="text"
            className="session-rename-input"
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setEditingKey(null);
            }}
            autoFocus
          />
          <div className="session-rename-actions">
            <button type="submit" className="icon-btn-xs" title="Kaydet">
              <Check size={12} />
            </button>
            <button
              type="button"
              className="icon-btn-xs"
              onClick={() => setEditingKey(null)}
              title="İptal"
            >
              <X size={12} />
            </button>
          </div>
        </form>
      );
    }

    return (
      <div key={itemKey} className={`session-item-wrap ${active ? 'active' : ''}`}>
        <button
          type="button"
          className={`session-item ${active ? 'active' : ''}`}
          onClick={() => onSelectSession(s)}
        >
          <div className="session-item-title">{s.title}</div>
          <div className="session-item-meta">
            <span className={`source-badge ${badge.cls}`}>{badge.label}</span>
            {isSessionRunning && (
              <span className="running-pill">
                <span className="pulse-dot-xs" />
                <span>Çalışıyor</span>
              </span>
            )}
            {!hideProjectName && (
              <span className="session-project" title={s.cwd}>
                {s.projectName}
              </span>
            )}
            <span className="session-time" style={hideProjectName ? { marginLeft: 'auto' } : undefined}>
              {formatRelative(s.updatedAt)}
            </span>
          </div>
        </button>

        <div className="session-item-actions">
          <button
            type="button"
            className="icon-btn-xs"
            title="Yeniden Adlandır"
            onClick={(e) => {
              e.stopPropagation();
              setEditingKey(itemKey);
              setEditTitle(s.title);
            }}
          >
            <Pencil size={11} />
          </button>
          <button
            type="button"
            className="icon-btn-xs danger"
            title="Sohbeti Sil"
            onClick={(e) => {
              e.stopPropagation();
              if (window.confirm(`"${s.title}" sohbetini silmek istiyor musunuz?`)) {
                onDeleteSession(s);
              }
            }}
          >
            <Trash2 size={11} />
          </button>
        </div>
      </div>
    );
  };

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
        <button type="button" className="new-chat-btn" onClick={() => onNewChat()}>
          <Plus size={16} />
          <span>Yeni Sohbet</span>
        </button>

        <div className="search-box">
          <Search size={14} className="search-icon" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && searchQuery) {
                e.preventDefault();
                onSearchChange('');
              }
            }}
            placeholder="Sohbet veya klasör ara..."
          />
          {searchQuery ? (
            <button
              type="button"
              className="clear-search"
              onClick={() => onSearchChange('')}
              title="Aramayı temizle (Esc)"
            >
              <X size={12} />
            </button>
          ) : (
            <kbd className="search-kbd">Ctrl+K</kbd>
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

        <div className="sidebar-view-bar">
          <div className="group-toggle" role="tablist" aria-label="Gruplama türü">
            <button
              type="button"
              role="tab"
              aria-selected={groupBy === 'folder'}
              className={`group-toggle-btn ${groupBy === 'folder' ? 'active' : ''}`}
              onClick={() => handleGroupByChange('folder')}
            >
              <Folder size={12} />
              <span>Klasör</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={groupBy === 'date'}
              className={`group-toggle-btn ${groupBy === 'date' ? 'active' : ''}`}
              onClick={() => handleGroupByChange('date')}
            >
              <Clock size={12} />
              <span>Tarih</span>
            </button>
          </div>

          {groupBy === 'folder' && groupedByFolder.length > 0 && !isSearching && (
            <button
              type="button"
              className="collapse-all-btn"
              onClick={toggleAllFolders}
              title={allFoldersExpanded ? 'Tüm klasörleri kapat' : 'Tüm klasörleri aç'}
            >
              {allFoldersExpanded ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
              <span>{allFoldersExpanded ? 'Kapat' : 'Aç'}</span>
            </button>
          )}
        </div>

        {(sourceFilter !== 'all' || projectFilter !== 'all' || isSearching) && (
          <div className="active-filter-bar">
            <span>{filteredSessions.length} sohbet gösteriliyor</span>
            <button
              type="button"
              className="filter-reset-btn"
              onClick={() => {
                onSourceFilterChange('all');
                onProjectFilterChange('all');
                onSearchChange('');
              }}
            >
              Filtreyi Temizle
            </button>
          </div>
        )}
      </div>

      <div className="session-list">
        {filteredSessions.length === 0 ? (
          <div className="sidebar-empty">
            {loading ? 'Geçmiş taranıyor...' : 'Eşleşen sohbet bulunamadı.'}
          </div>
        ) : groupBy === 'folder' ? (
          groupedByFolder.map((group) => {
            const isExpanded = isSearching || expandedFolders.has(group.projectDirName);
            const hasActiveChild = group.items.some((s) => s.sessionId === activeSessionId);
            const hasRunningChild =
              runningCwds.has(group.cwd) ||
              group.items.some((s) => runningSessionIds.has(s.sessionId));
            return (
              <div key={group.projectDirName} className="folder-group">
                <div className={`folder-header-row ${isExpanded ? 'expanded' : ''} ${hasActiveChild ? 'has-active' : ''}`}>
                  <button
                    type="button"
                    className="folder-header"
                    onClick={() => {
                      if (!isSearching) toggleFolder(group.projectDirName);
                    }}
                    title={group.cwd}
                    aria-expanded={isExpanded}
                  >
                    <span className="folder-chevron">
                      {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </span>
                    <span className="folder-icon">
                      {isExpanded ? <FolderOpen size={14} /> : <Folder size={14} />}
                    </span>
                    <span className="folder-info">
                      <span className="folder-name">
                        {group.name}
                        {hasRunningChild && <span className="pulse-dot-xs folder-running-dot" title="Bu klasörde çalışan görev var" />}
                      </span>
                      <span className="folder-path">{group.cwd}</span>
                    </span>
                    <span className="folder-meta">
                      <span className="folder-count">{group.items.length}</span>
                      <span className="folder-time">{formatRelative(group.lastUpdatedAt)}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="folder-new-chat-btn"
                    onClick={() => onNewChat(group.cwd)}
                    title={`${group.name} içinde yeni sohbet`}
                    aria-label={`${group.name} içinde yeni sohbet`}
                  >
                    <Plus size={13} />
                  </button>
                </div>

                {isExpanded && (
                  <div className="folder-sessions">
                    {group.items.map((s) => renderSessionItem(s, true))}
                  </div>
                )}
              </div>
            );
          })
        ) : (
          groupedByDate.map((group) => (
            <div key={group.label} className="session-group">
              <div className="session-group-label">{group.label}</div>
              {group.items.map((s) => renderSessionItem(s, false))}
            </div>
          ))
        )}
      </div>
    </aside>
  );
};
