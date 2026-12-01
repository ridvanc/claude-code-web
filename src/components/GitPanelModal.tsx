import React, { useCallback, useEffect, useState } from 'react';
import {
  X,
  GitBranch,
  RefreshCw,
  Copy,
  Check,
  Sparkles,
  AtSign,
  GitCommitHorizontal,
} from 'lucide-react';
import type { GitStatusInfo } from '../types';

interface Props {
  cwd: string;
  onAttachFile: (relPath: string) => void;
  onSendPrompt: (prompt: string) => void;
  onClose: () => void;
}

export const GitPanelModal: React.FC<Props> = ({
  cwd,
  onAttachFile,
  onSendPrompt,
  onClose,
}) => {
  const [status, setStatus] = useState<GitStatusInfo | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [diffText, setDiffText] = useState('');
  const [loading, setLoading] = useState(false);
  const [diffLoading, setDiffLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const loadDiff = useCallback(
    async (filePath: string | null) => {
      if (!cwd) return;
      setDiffLoading(true);
      try {
        const q = filePath
          ? `?cwd=${encodeURIComponent(cwd)}&file=${encodeURIComponent(filePath)}`
          : `?cwd=${encodeURIComponent(cwd)}`;
        const res = await fetch(`/api/workspace/git-diff${q}`);
        if (res.ok) {
          const data = (await res.json()) as { diff: string };
          setDiffText(data.diff);
        }
      } finally {
        setDiffLoading(false);
      }
    },
    [cwd]
  );

  const loadStatus = useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/workspace/git-status?cwd=${encodeURIComponent(cwd)}`);
      if (res.ok) {
        const data = (await res.json()) as GitStatusInfo;
        setStatus(data);
        const first = data.files[0]?.path ?? null;
        setSelectedFile((prev) => {
          const target = prev && data.files.some((f) => f.path === prev) ? prev : first;
          loadDiff(target);
          return target;
        });
      }
    } finally {
      setLoading(false);
    }
  }, [cwd, loadDiff]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handleSelectFile = (filePath: string | null) => {
    setSelectedFile(filePath);
    loadDiff(filePath);
  };

  const handleCopyDiff = async () => {
    if (!diffText) return;
    try {
      await navigator.clipboard.writeText(diffText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  const renderColorizedDiff = (raw: string) => {
    if (!raw.trim()) {
      return <div className="dir-empty">Gösterilecek diff bulunamadı.</div>;
    }
    return (
      <pre className="git-diff-view">
        {raw.split('\n').map((line, i) => {
          let cls = 'diff-ctx';
          if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git')) {
            cls = 'diff-meta';
          } else if (line.startsWith('@@')) {
            cls = 'diff-hunk';
          } else if (line.startsWith('+')) {
            cls = 'diff-line-add';
          } else if (line.startsWith('-')) {
            cls = 'diff-line-del';
          }
          return (
            <div key={i} className={cls}>
              {line || ' '}
            </div>
          );
        })}
      </pre>
    );
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-xl" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="git-modal-title">
            <GitBranch size={16} />
            <h3>Git Değişiklikleri {status?.branch ? `(${status.branch})` : ''}</h3>
          </div>
          <div className="git-modal-actions">
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={loadStatus}
              disabled={loading}
              title="Git durumunu yenile"
            >
              <RefreshCw size={12} className={loading ? 'spin' : ''} />
              <span>Yenile</span>
            </button>
            <button type="button" className="icon-btn" onClick={onClose} title="Kapat (Esc)">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="git-panel-body">
          <div className="git-file-sidebar">
            <button
              type="button"
              className={`git-file-item ${selectedFile === null ? 'active' : ''}`}
              onClick={() => handleSelectFile(null)}
            >
              <span className="git-status-badge all">ALL</span>
              <span className="git-file-path">Tüm Değişiklikler ({status?.files.length ?? 0})</span>
            </button>

            {loading ? (
              <div className="dir-empty">Taranıyor...</div>
            ) : !status?.isRepo ? (
              <div className="dir-empty">Bu klasör bir Git deposu değil.</div>
            ) : status.files.length === 0 ? (
              <div className="dir-empty">Çalışma ağacı temiz.</div>
            ) : (
              status.files.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  className={`git-file-item ${selectedFile === f.path ? 'active' : ''}`}
                  onClick={() => handleSelectFile(f.path)}
                  title={f.path}
                >
                  <span
                    className={`git-status-badge ${
                      f.status.includes('D')
                        ? 'del'
                        : f.status.includes('?') || f.status.includes('A')
                          ? 'add'
                          : 'mod'
                    }`}
                  >
                    {f.status}
                  </span>
                  <span className="git-file-path">{f.path}</span>
                </button>
              ))
            )}
          </div>

          <div className="git-diff-pane">
            <div className="git-diff-toolbar">
              <span className="git-diff-filename">
                {selectedFile || 'Tüm Değişiklikler'}
              </span>
              <div className="git-diff-btns">
                {selectedFile && (
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => {
                      onAttachFile(selectedFile);
                      onClose();
                    }}
                  >
                    <AtSign size={12} />
                    <span>@ Ekle</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={handleCopyDiff}
                  disabled={!diffText}
                >
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                  <span>{copied ? 'Kopyalandı' : 'Diff Kopyala'}</span>
                </button>
              </div>
            </div>

            <div className="git-diff-scroll">
              {diffLoading ? (
                <div className="dir-empty">Diff yükleniyor...</div>
              ) : (
                renderColorizedDiff(diffText)
              )}
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <div className="modal-selected-path" title={cwd}>
            {cwd}
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="btn-secondary"
              disabled={!status?.files.length}
              onClick={() => {
                onSendPrompt(
                  'Mevcut `git diff` değişikliklerine bakarak kısa, net bir Conventional Commit mesajı öner (henüz commit atma).'
                );
                onClose();
              }}
            >
              <GitCommitHorizontal size={14} />
              <span>Commit Mesajı Öner</span>
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!status?.files.length}
              onClick={() => {
                const target = selectedFile ? `@${selectedFile} dosyasındaki` : 'Mevcut `git diff` içindeki';
                onSendPrompt(
                  `${target} değişiklikleri olası hatalar, kenar durumlar ve kod kalitesi açısından incele.`
                );
                onClose();
              }}
            >
              <Sparkles size={14} />
              <span>Claude ile İncele</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
