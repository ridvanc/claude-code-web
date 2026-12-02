import React, { useCallback, useEffect, useState } from 'react';
import { Folder, FolderGit2, ArrowUp, X, Check, Home, AlertCircle, Eye, EyeOff } from 'lucide-react';

interface DirEntry {
  name: string;
  path: string;
  isGitRepo: boolean;
}

interface Props {
  initialPath: string;
  title?: string;
  defaultIncludeHidden?: boolean;
  topMost?: boolean;
  onSelect: (path: string) => void;
  onClose: () => void;
}

export const FolderPickerModal: React.FC<Props> = ({
  initialPath,
  title = 'Çalışma Klasörü Seç',
  defaultIncludeHidden = false,
  topMost = false,
  onSelect,
  onClose,
}) => {
  const [current, setCurrent] = useState(initialPath);
  const [parent, setParent] = useState<string | null>(null);
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [manualPath, setManualPath] = useState(initialPath);
  const [showHidden, setShowHidden] = useState(defaultIncludeHidden);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadDir = useCallback(async (dir?: string, includeHidden = showHidden) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      if (dir) params.set('path', dir);
      if (includeHidden) params.set('includeHidden', '1');
      const q = params.toString() ? `?${params.toString()}` : '';
      const res = await fetch(`/api/fs/dirs${q}`);
      if (res.ok) {
        const data = (await res.json()) as {
          current: string;
          parent: string | null;
          entries: DirEntry[];
          error?: string;
        };
        setCurrent(data.current);
        setManualPath(data.current);
        setParent(data.parent);
        setEntries(data.entries);
        if (data.error) setErrorMsg(data.error);
      }
    } finally {
      setLoading(false);
    }
  }, [showHidden]);

  useEffect(() => {
    loadDir(initialPath || undefined, showHidden);
  }, [initialPath, showHidden, loadDir]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className={`modal-backdrop ${topMost ? 'modal-backdrop-top' : ''}`} onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{title}</h3>
          <div className="git-modal-actions">
            <button
              type="button"
              className={`btn-secondary btn-sm ${showHidden ? 'active' : ''}`}
              onClick={() => setShowHidden((v) => !v)}
              title="Gizli klasörleri (.claude gibi) göster/gizle"
            >
              {showHidden ? <Eye size={12} /> : <EyeOff size={12} />}
              <span>Gizli</span>
            </button>
            <button type="button" className="icon-btn" onClick={onClose} title="Kapat (Esc)">
              <X size={16} />
            </button>
          </div>
        </div>

        <form
          className="modal-path-bar"
          onSubmit={(e) => {
            e.preventDefault();
            loadDir(manualPath.trim() || undefined);
          }}
        >
          <button
            type="button"
            className="btn-secondary"
            onClick={() => loadDir(undefined)}
            title="Ana Klasöre Git"
          >
            <Home size={14} />
          </button>
          <input
            type="text"
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
            placeholder="Klasör yolu (örn. C:\Projeler veya /Users/...)"
          />
          <button type="submit" className="btn-secondary">
            Git
          </button>
        </form>

        <div className="modal-dir-list">
          {parent && (
            <button
              type="button"
              className="dir-item"
              onClick={() => loadDir(parent)}
            >
              <ArrowUp size={15} />
              <span>.. (Üst Klasör)</span>
            </button>
          )}
          {loading ? (
            <div className="dir-empty">Klasörler yükleniyor...</div>
          ) : errorMsg ? (
            <div className="dir-empty dir-error">
              <AlertCircle size={15} />
              <span>{errorMsg}</span>
            </div>
          ) : entries.length === 0 ? (
            <div className="dir-empty">Alt klasör yok</div>
          ) : (
            entries.map((entry) => (
              <button
                key={entry.path}
                type="button"
                className="dir-item"
                onClick={() => loadDir(entry.path)}
              >
                {entry.isGitRepo ? (
                  <FolderGit2 size={15} className="git-folder-icon" />
                ) : (
                  <Folder size={15} />
                )}
                <span>{entry.name}</span>
                {entry.isGitRepo && <span className="git-pill">git</span>}
              </button>
            ))
          )}
        </div>

        <div className="modal-footer">
          <div className="modal-selected-path" title={current}>
            {current}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              İptal
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => onSelect(manualPath.trim() || current)}
            >
              <Check size={14} />
              <span>Bu Klasörü Seç</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
