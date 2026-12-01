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
  ListChecks,
  Circle,
} from 'lucide-react';
import type { ToolUseBlock } from '../types';

interface Props {
  block: ToolUseBlock;
}

interface TodoItem {
  content: string;
  status?: string;
  activeForm?: string;
}

function getToolIcon(name: string) {
  switch (name) {
    case 'Bash':
    case 'PowerShell':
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
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
      return <ListChecks size={14} />;
    default:
      return <Wrench size={14} />;
  }
}

function getToolSummary(name: string, input: Record<string, unknown>): string {
  if ((name === 'Bash' || name === 'PowerShell') && typeof input.command === 'string') {
    return input.command.split('\n')[0].slice(0, 90);
  }
  if (
    (name === 'Read' || name === 'Edit' || name === 'MultiEdit' || name === 'Write') &&
    typeof input.file_path === 'string'
  ) {
    return input.file_path;
  }
  if (name === 'TodoWrite' && Array.isArray(input.todos)) {
    const done = input.todos.filter(
      (t) => t && typeof t === 'object' && (t as TodoItem).status === 'completed'
    ).length;
    return `${done}/${input.todos.length} görev tamamlandı`;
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

function renderDiffSnippet(oldStr: string, newStr: string, keyPrefix = 'diff') {
  const oldLines = oldStr.split('\n');
  const newLines = newStr.split('\n');
  return (
    <div key={keyPrefix} className="tool-diff">
      <div className="diff-stats">
        <span className="diff-stat-del">-{oldLines.length}</span>
        <span className="diff-stat-add">+{newLines.length}</span>
      </div>
      <pre className="diff-removed">{oldLines.map((l) => `- ${l}`).join('\n')}</pre>
      <pre className="diff-added">{newLines.map((l) => `+ ${l}`).join('\n')}</pre>
    </div>
  );
}

export const ToolCallCard: React.FC<Props> = ({ block }) => {
  const [expanded, setExpanded] = useState(block.name === 'TodoWrite');
  const summary = getToolSummary(block.name, block.input);
  const isError = block.result?.isError;
  const hasResult = block.result !== undefined;

  const isEditTool =
    block.name === 'Edit' &&
    typeof block.input.old_string === 'string' &&
    typeof block.input.new_string === 'string';

  const isMultiEditTool =
    block.name === 'MultiEdit' && Array.isArray(block.input.edits);

  const isTodoWrite =
    block.name === 'TodoWrite' && Array.isArray(block.input.todos);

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
          {isTodoWrite ? (
            <div className="todo-checklist">
              {(block.input.todos as TodoItem[]).map((todo, idx) => {
                const st = todo?.status ?? 'pending';
                return (
                  <div key={idx} className={`todo-item todo-${st}`}>
                    <span className="todo-status-icon">
                      {st === 'completed' ? (
                        <CheckCircle2 size={14} className="status-ok" />
                      ) : st === 'in_progress' ? (
                        <Loader2 size={14} className="spin todo-progress-icon" />
                      ) : (
                        <Circle size={14} className="todo-pending-icon" />
                      )}
                    </span>
                    <span className="todo-text">
                      {st === 'in_progress' && todo.activeForm ? todo.activeForm : todo.content}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : isEditTool ? (
            renderDiffSnippet(String(block.input.old_string), String(block.input.new_string))
          ) : isMultiEditTool ? (
            <div className="multi-diff-list">
              {(block.input.edits as Array<{ old_string?: string; new_string?: string }>).map(
                (ed, idx) =>
                  typeof ed?.old_string === 'string' && typeof ed?.new_string === 'string'
                    ? renderDiffSnippet(ed.old_string, ed.new_string, `medit-${idx}`)
                    : null
              )}
            </div>
          ) : block.name === 'Write' && typeof block.input.content === 'string' ? (
            <div className="tool-section">
              <div className="tool-section-label">
                Yazılan İçerik ({block.input.content.split('\n').length} satır)
              </div>
              <pre className="tool-pre diff-added">
                {block.input.content.length > 6000
                  ? `${block.input.content.slice(0, 6000)}\n\n... (${block.input.content.length - 6000} karakter kısaltıldı)`
                  : block.input.content}
              </pre>
            </div>
          ) : (
            <div className="tool-section">
              <div className="tool-section-label">Girdi</div>
              <pre className="tool-pre">
                {(block.name === 'Bash' || block.name === 'PowerShell') &&
                typeof block.input.command === 'string'
                  ? block.input.command
                  : JSON.stringify(block.input, null, 2)}
              </pre>
            </div>
          )}

          {block.result && !isTodoWrite && (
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
