# Claude Code Web

A web-based UI for **Claude Code** that unifies and resumes your **VS Code**, **CLI**, and **Desktop** session history in one place.

## Features

- **Unified Local History (`~/.claude`)**: Automatically discovers sessions from the Claude Code VS Code extension (`claude-vscode`), Terminal CLI (`cli`), and Claude Desktop (`claude-desktop`).
- **Fast Indexing & Filtering**: Filter by source (`All`, `VS Code`, `CLI`, `Desktop`), filter by project folder, or search across titles, prompts, and paths.
- **Rich Conversation Viewer**:
  - Cleanly separates IDE context tags (`<ide_opened_file>`, `<ide_selection>`, `<browser_instruction>`) into collapsible pills.
  - Renders Markdown with syntax-highlighted code blocks and copy buttons.
  - Collapsible thinking blocks and tool call cards (`Bash`, `Read`, `Edit` diff view, `Write`, `Grep`, `Glob`, `Agent`, etc.) paired with their outputs.
  - Export any session to Markdown (`.md`).
- **Resume & Live Streaming**:
  - Continue any existing VS Code or CLI session (`--resume`) or branch it (`--fork-session`), or start a new session in any local folder.
  - Real-time token and tool streaming via `claude -p --output-format stream-json --verbose --include-partial-messages`.
  - Configurable model, effort level (`low` / `medium` / `high` / `max`), and permission mode (`default`, `acceptEdits`, `plan`, `bypassPermissions`).

## Prerequisites

- **Node.js** 18+
- **Claude Code CLI** (`claude`) installed and authenticated (`claude auth login`) for sending live prompts (history browsing works even without an active CLI login).

## Getting Started

```bash
git clone https://github.com/ridvanc/claude-code-web.git
cd claude-code-web
npm install
npm run build
npm start
```

Then open [http://localhost:3456](http://localhost:3456) in your browser.

### Development Mode

Runs both the backend API/WebSocket server (`:3456`) and the Vite dev server (`:5173`) with hot reload:

```bash
npm run dev
```

### CLI & Background Mode

After `npm run build` (or installing globally via `npm link`), you can control the server with CLI commands or npm scripts:

```bash
# Start in foreground (custom port & auto-open browser)
npm start -- --port 4000 --open

# Run in background (daemon mode)
npm run start:bg
npm run start:bg -- --port 4000 --open

# Check status, inspect/follow logs, restart, or stop
npm run status
npm run logs
npm run logs -- -n 100 -f
npm run restart
npm run stop
```

Or using the `claude-code-web` CLI directly:

```bash
claude-code-web start -d --port 4000 --open
claude-code-web status
claude-code-web logs -f
claude-code-web restart
claude-code-web stop
claude-code-web --help
```

## Project Structure

```text
claude-code-web/
├── server/
│   ├── cli.ts        # CLI & background daemon manager (start/stop/status/logs)
│   ├── index.ts      # Express API, static serving & WebSocket server
│   ├── history.ts    # Fast mtime-cached ~/.claude JSONL indexer & parser
│   ├── runner.ts     # Claude CLI stream-json process runner & auth check
│   └── types.ts      # Shared server types
├── src/
│   ├── components/   # Sidebar, MessageList, ToolCallCard, FolderPickerModal, MarkdownContent
│   ├── utils/        # Markdown & highlight.js renderer
│   ├── App.tsx       # Main UI, multi-session background runs & WebSocket state
│   └── index.css     # Dark IDE theme styles
└── scripts/
    ├── dev.mjs       # Concurrent dev runner
    └── start.mjs     # Cross-platform CLI launcher
```

## License

MIT
