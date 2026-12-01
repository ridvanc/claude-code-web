#!/usr/bin/env node
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import {
  listDirectories,
  listSessionsAndProjects,
  readSessionDetail,
} from './history.js';
import { getClaudeAuthStatus, startClaudeRun, stopClaudeRun } from './runner.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3456);

const app = express();
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', async (_req, res) => {
  const auth = await getClaudeAuthStatus();
  res.json({ ok: true, auth });
});

app.get('/api/sessions', async (req, res) => {
  try {
    const { sessions, projects } = await listSessionsAndProjects();
    const sourceFilter = typeof req.query.source === 'string' ? req.query.source : '';
    const projectFilter = typeof req.query.project === 'string' ? req.query.project : '';
    const query = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    let filtered = sessions;
    if (sourceFilter && sourceFilter !== 'all') {
      filtered = filtered.filter((s) => s.source === sourceFilter);
    }
    if (projectFilter && projectFilter !== 'all') {
      filtered = filtered.filter((s) => s.projectDirName === projectFilter);
    }
    if (query) {
      filtered = filtered.filter(
        (s) =>
          s.title.toLowerCase().includes(query) ||
          s.firstPrompt.toLowerCase().includes(query) ||
          s.lastPrompt.toLowerCase().includes(query) ||
          s.cwd.toLowerCase().includes(query) ||
          s.sessionId.toLowerCase().includes(query)
      );
    }

    res.json({
      total: sessions.length,
      filteredCount: filtered.length,
      sessions: filtered,
      projects,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Oturumlar listelenemedi',
    });
  }
});

app.get('/api/sessions/:projectDirName/:sessionId', async (req, res) => {
  try {
    const detail = await readSessionDetail(req.params.projectDirName, req.params.sessionId);
    if (!detail) {
      res.status(404).json({ error: 'Oturum bulunamadı' });
      return;
    }
    res.json(detail);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Oturum okunamadı',
    });
  }
});

app.get('/api/sessions/:projectDirName/:sessionId/export', async (req, res) => {
  try {
    const detail = await readSessionDetail(req.params.projectDirName, req.params.sessionId);
    if (!detail) {
      res.status(404).send('Oturum bulunamadı');
      return;
    }

    const lines: string[] = [
      `# ${detail.summary.title}`,
      '',
      `- **Session ID:** \`${detail.summary.sessionId}\``,
      `- **Kaynak:** ${detail.summary.source}`,
      `- **Proje:** \`${detail.summary.cwd}\``,
      `- **Model:** ${detail.summary.model ?? 'Bilinmiyor'}`,
      `- **Tarih:** ${new Date(detail.summary.updatedAt).toLocaleString('tr-TR')}`,
      '',
      '---',
      '',
    ];

    for (const msg of detail.messages) {
      if (msg.role === 'user') {
        lines.push(`## Kullanıcı`);
        lines.push('');
        if (msg.text) lines.push(msg.text);
        lines.push('');
      } else if (msg.role === 'assistant') {
        lines.push(`## Claude${msg.model ? ` (${msg.model})` : ''}`);
        lines.push('');
        for (const block of msg.blocks ?? []) {
          if (block.type === 'text') {
            lines.push(block.text);
            lines.push('');
          } else if (block.type === 'tool_use') {
            lines.push(`> **Tool:** \`${block.name}\``);
            lines.push('');
          }
        }
      }
    }

    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="claude-session-${detail.summary.sessionId.slice(0, 8)}.md"`
    );
    res.send(lines.join('\n'));
  } catch (err) {
    res.status(500).send(err instanceof Error ? err.message : 'Export hatası');
  }
});

app.get('/api/fs/dirs', async (req, res) => {
  const target = typeof req.query.path === 'string' ? req.query.path : undefined;
  const result = await listDirectories(target);
  res.json(result);
});

// Serve built frontend in production
const distDir = path.resolve(__dirname, '..', 'dist');
app.use(express.static(distDir));
app.get('/{*splat}', (req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) {
    next();
    return;
  }
  res.sendFile(path.join(distDir, 'index.html'), (err) => {
    if (err) next();
  });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      if (msg.type === 'run' && typeof msg.runId === 'string' && typeof msg.prompt === 'string') {
        startClaudeRun(ws, {
          runId: msg.runId,
          prompt: msg.prompt,
          cwd: typeof msg.cwd === 'string' ? msg.cwd : process.cwd(),
          resumeSessionId:
            typeof msg.resumeSessionId === 'string' && msg.resumeSessionId
              ? msg.resumeSessionId
              : undefined,
          forkSession: Boolean(msg.forkSession),
          model: typeof msg.model === 'string' ? msg.model : undefined,
          effort: typeof msg.effort === 'string' ? msg.effort : undefined,
          permissionMode:
            typeof msg.permissionMode === 'string' ? msg.permissionMode : undefined,
        });
      } else if (msg.type === 'stop' && typeof msg.runId === 'string') {
        stopClaudeRun(msg.runId);
      }
    } catch {
      // Ignore invalid WS messages
    }
  });
});

server.listen(PORT, () => {
  console.log(`Claude Code Web UI server running at http://localhost:${PORT}`);
});
