import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Terminal,
  Play,
  Loader2,
  Send,
  Trash2,
  CheckCircle2,
  XCircle,
} from 'lucide-react';

interface CommandEntry {
  id: string;
  command: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
}

interface Props {
  cwd: string;
  onSendOutputToClaude: (formattedText: string) => void;
  onClose: () => void;
}

export const TerminalDrawerModal: React.FC<Props> = ({
  cwd,
  onSendOutputToClaude,
  onClose,
}) => {
  const [command, setCommand] = useState('');
  const [running, setRunning] = useState(false);
  const [scripts, setScripts] = useState<{ name: string; command: string }[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [entries, setEntries] = useState<CommandEntry[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!cwd) return;
    fetch(`/api/workspace/scripts?cwd=${encodeURIComponent(cwd)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { scripts?: { name: string; command: string }[] } | null) => {
        setScripts(d?.scripts ?? []);
      })
      .catch(() => setScripts([]));
  }, [cwd]);

  const execute = async (cmdText: string) => {
    const trimmed = cmdText.trim();
    if (!trimmed || running) return;
    setRunning(true);
    setHistory((prev) => [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 30));
    setHistoryIdx(-1);

    try {
      const res = await fetch('/api/workspace/exec', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd, command: trimmed }),
      });
      const data = (await res.json()) as {
        exitCode?: number | null;
        stdout?: string;
        stderr?: string;
        durationMs?: number;
        error?: string;
      };

      setEntries((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          command: trimmed,
          exitCode: res.ok ? (data.exitCode ?? 0) : 1,
          stdout: data.stdout ?? '',
          stderr: data.stderr ?? (data.error || ''),
          durationMs: data.durationMs ?? 0,
        },
        ...prev,
      ]);
      setCommand('');
    } finally {
      setRunning(false);
    }
  };

  const handleSendToClaude = (entry: CommandEntry) => {
    const combined = [entry.stdout.trim(), entry.stderr.trim()].filter(Boolean).join('\n');
    const clipped = combined.length > 6000 ? `${combined.slice(0, 6000)}\n... (kısaltıldı)` : combined;
    const msg = `\`${entry.command}\` komutunu çalıştırdım (çıkış kodu: ${entry.exitCode ?? '?'}):\n\n\`\`\`\n${clipped || '(Boş çıktı)'}\n\`\`\`\n\n`;
    onSendOutputToClaude(msg);
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-xl" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="git-modal-title">
            <Terminal size={16} />
            <h3>Proje Terminali</h3>
            <span className="terminal-cwd-badge" title={cwd}>
              {cwd || 'Klasör seçilmedi'}
            </span>
          </div>
          <div className="git-modal-actions">
            {entries.length > 0 && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => setEntries([])}
                title="Çıktıları temizle"
              >
                <Trash2 size={12} />
                <span>Temizle</span>
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onClose} title="Kapat (Esc)">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="terminal-presets">
          {scripts.slice(0, 6).map((sc) => (
            <button
              key={sc.name}
              type="button"
              className="terminal-preset-chip"
              onClick={() => execute(`npm run ${sc.name}`)}
              disabled={running || !cwd}
              title={sc.command}
            >
              npm run {sc.name}
            </button>
          ))}
          <button
            type="button"
            className="terminal-preset-chip"
            onClick={() => execute('git status -s')}
            disabled={running || !cwd}
          >
            git status -s
          </button>
          <button
            type="button"
            className="terminal-preset-chip"
            onClick={() => execute('git log -n 5 --oneline')}
            disabled={running || !cwd}
          >
            git log -n 5
          </button>
        </div>

        <form
          className="modal-path-bar"
          onSubmit={(e) => {
            e.preventDefault();
            execute(command);
          }}
        >
          <input
            ref={inputRef}
            type="text"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' && history.length > 0) {
                e.preventDefault();
                const next = Math.min(historyIdx + 1, history.length - 1);
                setHistoryIdx(next);
                setCommand(history[next]);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                const next = historyIdx - 1;
                if (next < 0) {
                  setHistoryIdx(-1);
                  setCommand('');
                } else {
                  setHistoryIdx(next);
                  setCommand(history[next]);
                }
              }
            }}
            placeholder="Komut yazın (örn. npm test, npx tsc --noEmit, git status)..."
            disabled={running || !cwd}
          />
          <button
            type="submit"
            className="btn-primary"
            disabled={running || !command.trim() || !cwd}
          >
            {running ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
            <span>{running ? 'Çalışıyor' : 'Çalıştır'}</span>
          </button>
        </form>

        <div className="terminal-output-list">
          {entries.length === 0 ? (
            <div className="dir-empty">
              Yukarıdan bir `package.json` betiği seçin veya çalışma klasöründe komut çalıştırın.
            </div>
          ) : (
            entries.map((entry) => {
              const ok = entry.exitCode === 0;
              return (
                <div key={entry.id} className="terminal-entry">
                  <div className="terminal-entry-head">
                    <div className="terminal-entry-cmd">
                      {ok ? (
                        <CheckCircle2 size={13} className="status-ok" />
                      ) : (
                        <XCircle size={13} className="status-err" />
                      )}
                      <code>$ {entry.command}</code>
                    </div>
                    <div className="terminal-entry-meta">
                      <span className={`status-pill ${ok ? 'ok' : 'warn'}`}>
                        exit {entry.exitCode ?? '?'}
                      </span>
                      <span className="terminal-dur">
                        {(entry.durationMs / 1000).toFixed(2)}s
                      </span>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => handleSendToClaude(entry)}
                        title="Bu çıktıyı Claude mesaj kutusuna aktar"
                      >
                        <Send size={11} />
                        <span>Claude'a Aktar</span>
                      </button>
                    </div>
                  </div>
                  {(entry.stdout || entry.stderr) && (
                    <pre className={`tool-pre ${!ok && entry.stderr ? 'pre-err' : ''}`}>
                      {[entry.stdout.trimEnd(), entry.stderr.trimEnd()].filter(Boolean).join('\n')}
                    </pre>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
