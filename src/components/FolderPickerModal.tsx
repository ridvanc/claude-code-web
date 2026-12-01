import React, { useEffect, useState } from 'react';
import { Folder, FolderGit2, ArrowUp, X, Check } from 'lucide-react';

interface DirEntry {
  name: string;
  path: string;
  isGitRepo: boolean;
}

interface Props {
  initialPath: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}

export const FolderPickerModal: React.FC<Props> = ({
  initialPath,
  onSelect,
  onClose,
}) => {
  const [current, setCurrent] = useState(initialPath);
  const [parent, setParent] = useState<string | null>(null);
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [manualPath, setManualPath] = useState(initialPath);
  const [loading, setLoading] = useState(false);

  const loadDir = async (dir?: string) => {
    setLoading(true);
    try {
      const q = dir ? `?path=${encodeURIComponent(dir)}` : '';
      const res = await fetch(`/api/fs/dirs${q}`);
      if (res.ok) {
        const data = (await res.json()) as {
          current: string;
          parent: string | null;
          entries: DirEntry[];
        };
        setCurrent(data.current);
        setManualPath(data.current);
        setParent(data.parent);
        setEntries(data.entries);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDir(initialPath || undefined);
  }, [initialPath]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Çalışma Klasörü Seç</h3>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form
          className="modal-path-bar"
          onSubmit={(e) => {
            e.preventDefault();
            loadDir(manualPath);
          }}
        >
          <input
            type="text"
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
            placeholder="/Users/..."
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
              onClick={() => onSelect(manualPath || current)}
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
