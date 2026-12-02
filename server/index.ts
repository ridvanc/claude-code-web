#!/usr/bin/env node
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import {
  createAccount,
  deleteAccount,
  getActiveAccount,
  getAutoFailoverEnabled,
  listAccountsWithStatus,
  logoutAccount,
  setActiveAccount,
  setAutoFailover,
  startAccountLogin,
  syncAllHistoryBetweenAccounts,
  syncSessionToAccount,
} from './accounts.js';
import {
  deleteSession,
  listDirectories,
  listSessionsAndProjects,
  readSessionDetail,
  renameSession,
} from './history.js';
import { getClaudeAuthStatus, startClaudeRun, stopClaudeRun, type PromptImageInput } from './runner.js';
import {
  discoverSlashItems,
  getGitDiff,
  getGitStatus,
  getProjectScripts,
  listMcpServers,
  listPlugins,
  readClaudeMdFiles,
  runClaudeDoctor,
  runWorkspaceCommand,
  searchWorkspaceFiles,
  togglePlugin,
  writeClaudeMdFile,
} from './workspace.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '2mb' }));

app.get('/api/ping', (_req, res) => {
  res.json({ ok: true, pid: process.pid, uptime: process.uptime() });
});

app.get('/api/health', async (_req, res) => {
  const active = getActiveAccount();
  const auth = await getClaudeAuthStatus(active.configDir);
  res.json({
    ok: true,
    auth,
    activeAccount: { id: active.id, name: active.name },
    autoFailover: getAutoFailoverEnabled(),
  });
});

app.get('/api/accounts', async (_req, res) => {
  try {
    const data = await listAccountsWithStatus();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Hesaplar listelenemedi' });
  }
});

app.post('/api/accounts', async (req, res) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name : '';
    const copySettings = req.body?.copySettings !== false;
    const configDir = typeof req.body?.configDir === 'string' ? req.body.configDir : undefined;
    const created = await createAccount(name, copySettings, configDir);
    res.json({ ok: true, account: created });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Hesap oluşturulamadı' });
  }
});

app.post('/api/accounts/:id/activate', async (req, res) => {
  try {
    const store = setActiveAccount(req.params.id);
    const active = getActiveAccount();
    const auth = await getClaudeAuthStatus(active.configDir);
    res.json({ ok: true, activeAccountId: store.activeAccountId, auth, activeAccount: { id: active.id, name: active.name } });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Hesap değiştirilemedi' });
  }
});

app.post('/api/accounts/:id/login', (req, res) => {
  try {
    const result = startAccountLogin(req.params.id);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Giriş başlatılamadı' });
  }
});

app.post('/api/accounts/:id/logout', async (req, res) => {
  try {
    await logoutAccount(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Çıkış yapılamadı' });
  }
});

app.delete('/api/accounts/:id', async (req, res) => {
  try {
    const store = await deleteAccount(req.params.id);
    res.json({ ok: true, activeAccountId: store.activeAccountId });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Hesap silinemedi' });
  }
});

app.patch('/api/accounts/settings', (req, res) => {
  try {
    const autoFailover = Boolean(req.body?.autoFailover);
    const store = setAutoFailover(autoFailover);
    res.json({ ok: true, autoFailover: store.autoFailover });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Ayar güncellenemedi' });
  }
});

app.post('/api/accounts/sync-history', async (req, res) => {
  try {
    const sourceAccountId = typeof req.body?.sourceAccountId === 'string' ? req.body.sourceAccountId : '';
    const targetAccountId = typeof req.body?.targetAccountId === 'string' ? req.body.targetAccountId : '';
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
    const projectDirName = typeof req.body?.projectDirName === 'string' ? req.body.projectDirName : undefined;

    if (sessionId && targetAccountId) {
      const result = await syncSessionToAccount(sessionId, targetAccountId, projectDirName);
      res.json({ ok: true, ...result });
      return;
    }

    if (!sourceAccountId || !targetAccountId) {
      res.status(400).json({ error: 'Kaynak ve hedef hesap seçilmelidir.' });
      return;
    }

    const result = await syncAllHistoryBetweenAccounts(sourceAccountId, targetAccountId);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Geçmiş aktarılamadı' });
  }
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
  const includeHidden = req.query.includeHidden === '1' || req.query.includeHidden === 'true';
  const result = await listDirectories(target, includeHidden);
  res.json(result);
});

app.patch('/api/sessions/:projectDirName/:sessionId/title', async (req, res) => {
  try {
    const title = typeof req.body?.title === 'string' ? req.body.title : '';
    const ok = await renameSession(req.params.projectDirName, req.params.sessionId, title);
    if (!ok) {
      res.status(400).json({ error: 'Oturum yeniden adlandırılamadı.' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Yeniden adlandırma hatası' });
  }
});

app.delete('/api/sessions/:projectDirName/:sessionId', async (req, res) => {
  try {
    const ok = await deleteSession(req.params.projectDirName, req.params.sessionId);
    if (!ok) {
      res.status(404).json({ error: 'Oturum bulunamadı.' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Silme hatası' });
  }
});

app.get('/api/workspace/files', async (req, res) => {
  const cwd = typeof req.query.cwd === 'string' ? req.query.cwd : '';
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const files = await searchWorkspaceFiles(cwd, q);
  res.json({ files });
});

app.get('/api/workspace/slash-items', async (req, res) => {
  const cwd = typeof req.query.cwd === 'string' ? req.query.cwd : undefined;
  const items = await discoverSlashItems(cwd);
  res.json({ items });
});

app.get('/api/workspace/git-status', async (req, res) => {
  const cwd = typeof req.query.cwd === 'string' ? req.query.cwd : '';
  const status = await getGitStatus(cwd);
  res.json(status);
});

app.get('/api/workspace/git-diff', async (req, res) => {
  const cwd = typeof req.query.cwd === 'string' ? req.query.cwd : '';
  const file = typeof req.query.file === 'string' ? req.query.file : undefined;
  const result = await getGitDiff(cwd, file);
  res.json(result);
});

app.get('/api/workspace/scripts', async (req, res) => {
  const cwd = typeof req.query.cwd === 'string' ? req.query.cwd : '';
  const scripts = await getProjectScripts(cwd);
  res.json({ scripts });
});

app.post('/api/workspace/exec', async (req, res) => {
  const addr = req.socket.remoteAddress ?? '';
  const isLoopback = addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
  if (!isLoopback) {
    res.status(403).json({ error: 'Komut çalıştırma yalnızca yerel bağlantılar (localhost) için etkindir.' });
    return;
  }

  try {
    const cwd = typeof req.body?.cwd === 'string' ? req.body.cwd : '';
    const command = typeof req.body?.command === 'string' ? req.body.command : '';
    const result = await runWorkspaceCommand(cwd, command);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Komut çalıştırılamadı' });
  }
});

app.get('/api/workspace/claude-md', async (req, res) => {
  const cwd = typeof req.query.cwd === 'string' ? req.query.cwd : undefined;
  const data = await readClaudeMdFiles(cwd);
  res.json(data);
});

app.put('/api/workspace/claude-md', async (req, res) => {
  try {
    const scope = req.body?.scope === 'global' ? 'global' : 'project';
    const cwd = typeof req.body?.cwd === 'string' ? req.body.cwd : undefined;
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    const saved = await writeClaudeMdFile(scope, cwd, content);
    res.json({ ok: true, ...saved });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Kaydedilemedi' });
  }
});

app.get('/api/claude/mcp', async (_req, res) => {
  try {
    const result = await listMcpServers();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'MCP listesi alınamadı' });
  }
});

app.get('/api/claude/plugins', async (_req, res) => {
  try {
    const result = await listPlugins();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Eklenti listesi alınamadı' });
  }
});

app.post('/api/claude/plugins/toggle', async (req, res) => {
  try {
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    const enable = Boolean(req.body?.enable);
    const cwd = typeof req.body?.cwd === 'string' ? req.body.cwd : undefined;
    if (!id) {
      res.status(400).json({ error: 'Eklenti kimliği gerekli.' });
      return;
    }
    const result = await togglePlugin(id, enable, cwd);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Eklenti güncellenemedi' });
  }
});

app.get('/api/claude/doctor', async (req, res) => {
  try {
    const cwd = typeof req.query.cwd === 'string' ? req.query.cwd : undefined;
    const result = await runClaudeDoctor(cwd);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Doctor çalıştırılamadı' });
  }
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

export interface StartServerOptions {
  port?: number;
  host?: string;
}

export function startServer(opts: StartServerOptions = {}): Promise<{
  server: http.Server;
  port: number;
  host: string;
  url: string;
}> {
  const port = Number(opts.port ?? process.env.PORT ?? 3456);
  const host = opts.host ?? process.env.HOST ?? '127.0.0.1';
  const displayHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
  const url = `http://${displayHost}:${port}`;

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
            projectDirName:
              typeof msg.projectDirName === 'string' && msg.projectDirName
                ? msg.projectDirName
                : undefined,
            forkSession: Boolean(msg.forkSession),
            accountId:
              typeof msg.accountId === 'string' && msg.accountId
                ? msg.accountId
                : undefined,
            autoFailover:
              typeof msg.autoFailover === 'boolean' ? msg.autoFailover : undefined,
            model: typeof msg.model === 'string' ? msg.model : undefined,
            fallbackModel:
              typeof msg.fallbackModel === 'string' && msg.fallbackModel !== 'default'
                ? msg.fallbackModel
                : undefined,
            effort: typeof msg.effort === 'string' ? msg.effort : undefined,
            permissionMode:
              typeof msg.permissionMode === 'string' ? msg.permissionMode : undefined,
            addDirs: Array.isArray(msg.addDirs)
              ? msg.addDirs.filter((x): x is string => typeof x === 'string')
              : undefined,
            useWorktree: Boolean(msg.useWorktree),
            maxBudgetUsd:
              typeof msg.maxBudgetUsd === 'number' && Number.isFinite(msg.maxBudgetUsd)
                ? msg.maxBudgetUsd
                : undefined,
            appendSystemPrompt:
              typeof msg.appendSystemPrompt === 'string' ? msg.appendSystemPrompt : undefined,
            images: Array.isArray(msg.images)
              ? (msg.images as PromptImageInput[])
              : undefined,
          });
        } else if (msg.type === 'stop' && typeof msg.runId === 'string') {
          stopClaudeRun(msg.runId);
        }
      } catch {
        // Ignore invalid WS messages
      }
    });
  });

  const shutdown = () => {
    wss.close();
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 1500).unref();
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return new Promise((resolve, reject) => {
    server.once('error', (err: NodeJS.ErrnoException) => {
      console.error(`Sunucu başlatılamadı (${url}): ${err.message}`);
      reject(err);
    });

    server.listen(port, host, () => {
      console.log(`Claude Code Web UI server running at ${url}`);
      resolve({ server, port, host, url });
    });
  });
}

function isDirectEntry(): boolean {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(fs.realpathSync(process.argv[1])).href === pathToFileURL(fs.realpathSync(__filename)).href;
  } catch {
    return false;
  }
}

if (isDirectEntry()) {
  startServer().catch(() => {
    process.exit(1);
  });
}
