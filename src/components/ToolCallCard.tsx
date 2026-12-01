import React, { useState } from 'react';
import {
  Terminal,
  FileText,
  FileEdit,
  FilePlus,
  Search,
  Globe,
  Bot,
  Wrench,
  ChevronRight,
  ChevronDown,
  CheckCircle2,
  XCircle,
  Loader2,
} from 'lucide-react';
import type { ToolUseBlock } from '../types';

interface Props {
  block: ToolUseBlock;
}

function getToolIcon(name: string) {
  switch (name) {
    case 'Bash':
      return <Terminal size={14} />;
    case 'Read':
      return <FileText size={14} />;
    case 'Edit':
    case 'MultiEdit':
      return <FileEdit size={14} />;
    case 'Write':
      return <FilePlus size={14} />;
    case 'Grep':
    case 'Glob':
      return <Search size={14} />;
    case 'WebFetch':
    case 'WebSearch':
      return <Globe size={14} />;
    case 'Agent':
    case 'Task':
      return <Bot size={14} />;
    default:
      return <Wrench size={14} />;
  }
}

function getToolSummary(name: string, input: Record<string, unknown>): string {
  if (name === 'Bash' && typeof input.command === 'string') {
    return input.command.split('\n')[0].slice(0, 90);
  }
  if ((name === 'Read' || name === 'Edit' || name === 'Write') && typeof input.file_path === 'string') {
    return input.file_path;
  }
  if (name === 'Grep' && typeof input.pattern === 'string') {
    return `${input.pattern}${typeof input.path === 'string' ? ` in ${input.path}` : ''}`;
  }
  if (name === 'Glob' && typeof input.pattern === 'string') {
    return input.pattern;
  }
  if (name === 'Agent' || name === 'Task') {
    const desc = input.description ?? input.prompt;
    if (typeof desc === 'string') return desc.slice(0, 80);
  }
  if (typeof input.url === 'string') return input.url;
  if (typeof input.query === 'string') return input.query;

  const firstKey = Object.keys(input)[0];
  if (firstKey && typeof input[firstKey] === 'string') {
    return String(input[firstKey]).slice(0, 80);
  }
  return '';
}

export const ToolCallCard: React.FC<Props> = ({ block }) => {
  const [expanded, setExpanded] = useState(false);
  const summary = getToolSummary(block.name, block.input);
  const isError = block.result?.isError;
  const hasResult = block.result !== undefined;

  const isEditTool =
    block.name === 'Edit' &&
    typeof block.input.old_string === 'string' &&
    typeof block.input.new_string === 'string';

  return (
    <div className={`tool-card ${isError ? 'tool-error' : ''}`}>
      <button
        type="button"
        className="tool-card-header"
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="tool-chevron">
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </span>
        <span className="tool-icon">{getToolIcon(block.name)}</span>
        <span className="tool-name">{block.name}</span>
        {summary && <span className="tool-summary">{summary}</span>}
        <span className="tool-status">
          {block.isRunning && !hasResult ? (
            <Loader2 size={14} className="spin" />
          ) : isError ? (
            <XCircle size={14} className="status-err" />
          ) : hasResult ? (
            <CheckCircle2 size={14} className="status-ok" />
          ) : null}
        </span>
      </button>

      {expanded && (
        <div className="tool-card-body">
          {isEditTool ? (
            <div className="tool-diff">
              <div className="tool-section-label">Değişiklik</div>
              <pre className="diff-removed">
                {String(block.input.old_string)
                  .split('\n')
                  .map((l) => `- ${l}`)
                  .join('\n')}
              </pre>
              <pre className="diff-added">
                {String(block.input.new_string)
                  .split('\n')
                  .map((l) => `+ ${l}`)
                  .join('\n')}
              </pre>
            </div>
          ) : (
            <div className="tool-section">
              <div className="tool-section-label">Girdi</div>
              <pre className="tool-pre">
                {block.name === 'Bash' && typeof block.input.command === 'string'
                  ? block.input.command
                  : JSON.stringify(block.input, null, 2)}
              </pre>
            </div>
          )}

          {block.result && (
            <div className="tool-section">
              <div className="tool-section-label">
                {block.result.isError ? 'Hata Çıktısı' : 'Çıktı'}
              </div>
              <pre className={`tool-pre ${block.result.isError ? 'pre-err' : ''}`}>
                {block.result.content.length > 8000
                  ? `${block.result.content.slice(0, 8000)}\n\n... (${block.result.content.length - 8000} karakter kısaltıldı)`
                  : block.result.content || '(Boş çıktı)'}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
