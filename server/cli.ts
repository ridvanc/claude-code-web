#!/usr/bin/env node
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const STATE_DIR = path.join(os.homedir(), '.claude-code-web');
const PID_FILE = path.join(STATE_DIR, 'server.json');
const LOG_FILE = path.join(STATE_DIR, 'server.log');

interface ServerState {
  pid: number;
  port: number;
  host: string;
  startedAt: number;
  logFile: string;
}

interface CliArgs {
  command: string;
  background: boolean;
  port?: number;
  host?: string;
  open: boolean;
  lines: number;
  follow: boolean;
  help: boolean;
  version: boolean;
}

function getPackageVersion(): string {
  try {
    const pkgPath = path.resolve(__dirname, '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return pkg.version ?? '1.0.0';
  } catch {
    return '1.0.0';
  }
}

function printHelp(): void {
  const version = getPackageVersion();
  console.log(`Claude Code Web v${version}

Kullanım:
  claude-code-web [komut] [seçenekler]

Komutlar:
  start                Sunucuyu başlat (varsayılan)
  stop                 Arka planda çalışan sunucuyu durdur
  restart              Arka plan sunucusunu yeniden başlat
  status               Sunucu ve Claude CLI durumunu göster
  logs                 Arka plan sunucu loglarını göster
  open                 Çalışan arayüzü tarayıcıda aç
  help                 Bu yardım mesajını göster

Seçenekler:
  -d, --background     Sunucuyu arka planda (daemon) çalıştır
  -p, --port <port>    Port numarası (varsayılan: 3456 veya $PORT)
  -H, --host <host>    Dinlenecek adres (varsayılan: 127.0.0.1 veya $HOST)
  -o, --open           Başladıktan sonra tarayıcıyı aç
  -n, --lines <sayı>   logs için gösterilecek satır sayısı (varsayılan: 50)
  -f, --follow         logs çıktısını canlı takip et
  -v, --version        Sürüm bilgisini göster
  -h, --help           Yardımı göster

Örnekler:
  claude-code-web start -d --open
  claude-code-web start --port 4000 --background
  claude-code-web status
  claude-code-web logs -n 100 -f
  claude-code-web stop

npm kısayolları:
  npm start [-- --port 4000 --open]
  npm run start:bg [-- --port 4000]
  npm run status
  npm run logs [-- -f]
  npm run restart
  npm run stop`);
}

function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    command: 'start',
    background: false,
    open: false,
    lines: 50,
    follow: false,
    help: false,
    version: false,
  };

  let commandSet = false;

  const takeValue = (idx: number, current: string): { value: string; nextIdx: number } => {
    const eq = current.indexOf('=');
    if (eq !== -1) {
      return { value: current.slice(eq + 1), nextIdx: idx };
    }
    const next = argv[idx + 1];
    if (!next || next.startsWith('-')) {
      throw new Error(`'${current}' seçeneği bir değer gerektirir.`);
    }
    return { value: next, nextIdx: idx + 1 };
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token) continue;

    if (!token.startsWith('-') && !commandSet) {
      args.command = token.toLowerCase();
      commandSet = true;
      continue;
    }

    if (token === '-h' || token === '--help') {
      args.help = true;
    } else if (token === '-v' || token === '--version') {
      args.version = true;
    } else if (token === '-d' || token === '--background' || token === '--daemon') {
      args.background = true;
    } else if (token === '-o' || token === '--open') {
      args.open = true;
    } else if (token === '-f' || token === '--follow') {
      args.follow = true;
    } else if (token === '-p' || token === '--port' || token.startsWith('--port=')) {
      const { value, nextIdx } = takeValue(i, token);
      i = nextIdx;
      const num = Number(value);
      if (!Number.isInteger(num) || num < 1 || num > 65535) {
        throw new Error(`Geçersiz port numarası: ${value}`);
      }
      args.port = num;
    } else if (token === '-H' || token === '--host' || token.startsWith('--host=')) {
      const { value, nextIdx } = takeValue(i, token);
      i = nextIdx;
      args.host = value.trim();
    } else if (token === '-n' || token === '--lines' || token.startsWith('--lines=')) {
      const { value, nextIdx } = takeValue(i, token);
      i = nextIdx;
      const num = Number(value);
      if (!Number.isInteger(num) || num < 1) {
        throw new Error(`Geçersiz satır sayısı: ${value}`);
      }
      args.lines = num;
    } else {
      throw new Error(`Bilinmeyen argüman: ${token}`);
    }
  }

  return args;
}

function buildDisplayUrl(host: string, port: number): string {
  const displayHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
  return `http://${displayHost}:${port}`;
}

function buildConnectUrl(host: string, port: number): string {
  const connectHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  return `http://${connectHost}:${port}`;
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

function readState(): ServerState | null {
  try {
    if (!fs.existsSync(PID_FILE)) return null;
    const raw = fs.readFileSync(PID_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ServerState>;
    if (
      typeof parsed.pid === 'number' &&
      typeof parsed.port === 'number' &&
      typeof parsed.host === 'string'
    ) {
      return {
        pid: parsed.pid,
        port: parsed.port,
        host: parsed.host,
        startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : Date.now(),
        logFile: typeof parsed.logFile === 'string' ? parsed.logFile : LOG_FILE,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeState(state: ServerState): void {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(PID_FILE, JSON.stringify(state, null, 2), 'utf8');
}

function clearState(): void {
  try {
    if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
  } catch {
    // ignore
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function checkReady(url: string, timeoutMs = 800): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}/api/ping`, { signal: controller.signal });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean };
    return Boolean(data.ok);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function checkHealth(
  url: string,
  timeoutMs = 4000
): Promise<{ ok: boolean; auth?: { loggedIn?: boolean; cliVersion?: string } }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}/api/health`, { signal: controller.signal });
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as {
      ok?: boolean;
      auth?: { loggedIn?: boolean; cliVersion?: string };
    };
    return { ok: Boolean(data.ok), auth: data.auth };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

function openBrowser(url: string): void {
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd', ['/c', 'start', '', url], {
        detached: true,
        windowsHide: true,
        stdio: 'ignore',
      });
      child.unref();
    } else if (process.platform === 'darwin') {
      const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
      child.unref();
    } else {
      const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
      child.unref();
    }
  } catch {
    console.warn(`Tarayıcı otomatik açılamadı. Manuel açın: ${url}`);
  }
}

function formatDuration(ms: number): string {
  const secs = Math.max(0, Math.floor(ms / 1000));
  if (secs < 60) return `${secs} sn`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins} dk ${secs % 60} sn`;
  const hrs = Math.floor(mins / 60);
  return `${hrs} sa ${mins % 60} dk`;
}

function readTailLines(filePath: string, count: number): string[] {
  if (!fs.existsSync(filePath)) return [];
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.slice(-count);
}

async function cmdStart(args: CliArgs): Promise<void> {
  const port = args.port ?? Number(process.env.PORT ?? 3456);
  const host = args.host ?? process.env.HOST ?? '127.0.0.1';
  const displayUrl = buildDisplayUrl(host, port);
  const connectUrl = buildConnectUrl(host, port);

  const existing = readState();
  if (existing && isProcessAlive(existing.pid)) {
    const existingUrl = buildDisplayUrl(existing.host, existing.port);
    console.log(`Sunucu zaten arka planda çalışıyor (PID: ${existing.pid}) -> ${existingUrl}`);
    if (args.open) openBrowser(existingUrl);
    return;
  }
  if (existing) clearState();

  if (!args.background) {
    process.env.NODE_ENV = 'production';
    process.env.PORT = String(port);
    process.env.HOST = host;
    const { startServer } = await import('./index.js');
    const started = await startServer({ port, host });
    if (args.open) openBrowser(started.url);
    return;
  }

  fs.mkdirSync(STATE_DIR, { recursive: true });
  const outFd = fs.openSync(LOG_FILE, 'a');
  const header = `\n[${new Date().toISOString()}] Starting Claude Code Web (${displayUrl})\n`;
  fs.writeSync(outFd, header);

  const serverEntry = path.join(__dirname, 'index.js');
  const child = spawn(process.execPath, [serverEntry], {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', outFd, outFd],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      HOST: host,
    },
  });

  let exitedCode: number | null = null;
  let exitedSignal: NodeJS.Signals | null = null;
  child.once('exit', (code, signal) => {
    exitedCode = code;
    exitedSignal = signal;
  });

  const deadline = Date.now() + 6000;
  let healthy = false;
  while (Date.now() < deadline) {
    if (exitedCode !== null || exitedSignal !== null) break;
    if (await checkReady(connectUrl, 600)) {
      healthy = true;
      break;
    }
    await sleep(150);
  }

  fs.closeSync(outFd);

  if (!healthy || !child.pid) {
    if (child.pid && isProcessAlive(child.pid)) {
      try {
        process.kill(child.pid);
      } catch {
        // ignore
      }
    }
    console.error('Arka plan sunucusu başlatılamadı.');
    const tail = readTailLines(LOG_FILE, 12);
    if (tail.length > 0) {
      console.error('Son log satırları:');
      console.error(tail.join('\n'));
    }
    process.exit(1);
  }

  writeState({
    pid: child.pid,
    port,
    host,
    startedAt: Date.now(),
    logFile: LOG_FILE,
  });

  child.unref();

  console.log(`Claude Code Web arka planda başlatıldı.`);
  console.log(`  URL:    ${displayUrl}`);
  console.log(`  PID:    ${child.pid}`);
  console.log(`  Log:    ${LOG_FILE}`);
  console.log(`  Komut:  claude-code-web status | logs | stop`);

  if (args.open) {
    openBrowser(displayUrl);
  }
}

async function cmdStop(): Promise<boolean> {
  const state = readState();
  if (!state) {
    console.log('Arka planda çalışan sunucu bulunamadı.');
    return false;
  }

  if (!isProcessAlive(state.pid)) {
    clearState();
    console.log('Kayıtlı arka plan sunucusu artık çalışmıyor (durum dosyası temizlendi).');
    return false;
  }

  try {
    process.kill(state.pid, 'SIGTERM');
  } catch {
    // fallback handled below
  }

  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && isProcessAlive(state.pid)) {
    await sleep(120);
  }

  if (isProcessAlive(state.pid)) {
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/T', '/F', '/PID', String(state.pid)], { stdio: 'ignore' });
      } catch {
        // ignore
      }
    } else {
      try {
        process.kill(state.pid, 'SIGKILL');
      } catch {
        // ignore
      }
    }
    await sleep(150);
  }

  clearState();
  console.log(`Sunucu durduruldu (PID: ${state.pid}).`);
  return true;
}

async function cmdStatus(): Promise<void> {
  const state = readState();
  if (!state) {
    console.log('Durum: Arka planda çalışan sunucu yok.');
    const fallbackPort = Number(process.env.PORT ?? 3456);
    const health = await checkHealth(`http://127.0.0.1:${fallbackPort}`, 800);
    if (health.ok) {
      console.log(`Not: http://localhost:${fallbackPort} üzerinde ön planda bir sunucu yanıt veriyor.`);
    }
    return;
  }

  const alive = isProcessAlive(state.pid);
  if (!alive) {
    clearState();
    console.log('Durum: Sunucu çalışmıyor (eski durum dosyası temizlendi).');
    return;
  }

  const displayUrl = buildDisplayUrl(state.host, state.port);
  const connectUrl = buildConnectUrl(state.host, state.port);
  const ready = await checkReady(connectUrl, 1500);
  const health = ready ? await checkHealth(connectUrl, 10000) : { ok: false };
  const uptime = formatDuration(Date.now() - state.startedAt);

  console.log('Durum: Çalışıyor (arka plan)');
  console.log(`  URL:     ${displayUrl}`);
  console.log(`  PID:     ${state.pid}`);
  console.log(`  Süre:    ${uptime}`);
  console.log(`  Sağlık:  ${ready ? 'Yanıt veriyor' : 'Yanıt vermiyor'}`);
  if (health.auth) {
    console.log(
      `  CLI:     ${health.auth.loggedIn ? 'Bağlı' : 'Oturum açılmamış'}${
        health.auth.cliVersion ? ` (${health.auth.cliVersion})` : ''
      }`
    );
  }
  console.log(`  Log:     ${state.logFile}`);
}

async function cmdLogs(args: CliArgs): Promise<void> {
  const state = readState();
  const logPath = state?.logFile ?? LOG_FILE;

  if (!fs.existsSync(logPath)) {
    console.log(`Henüz log dosyası yok (${logPath}).`);
    return;
  }

  const initialLines = readTailLines(logPath, args.lines);
  if (initialLines.length > 0) {
    console.log(initialLines.join('\n'));
  }

  if (!args.follow) return;

  let offset = fs.statSync(logPath).size;
  console.log('--- Log takibi aktif (çıkmak için Ctrl+C) ---');

  await new Promise<void>((resolve) => {
    const timer = setInterval(() => {
      try {
        if (!fs.existsSync(logPath)) return;
        const stat = fs.statSync(logPath);
        if (stat.size < offset) {
          offset = 0;
        }
        if (stat.size > offset) {
          const len = stat.size - offset;
          const buf = Buffer.alloc(len);
          const fd = fs.openSync(logPath, 'r');
          try {
            fs.readSync(fd, buf, 0, len, offset);
          } finally {
            fs.closeSync(fd);
          }
          offset = stat.size;
          process.stdout.write(buf.toString('utf8'));
        }
      } catch {
        // ignore transient read errors
      }
    }, 500);

    const stopFollow = () => {
      clearInterval(timer);
      resolve();
    };
    process.once('SIGINT', stopFollow);
    process.once('SIGTERM', stopFollow);
  });
}

async function cmdOpen(args: CliArgs): Promise<void> {
  const state = readState();
  if (state && isProcessAlive(state.pid)) {
    const url = buildDisplayUrl(state.host, state.port);
    console.log(`Açılıyor: ${url}`);
    openBrowser(url);
    return;
  }
  const port = args.port ?? Number(process.env.PORT ?? 3456);
  const host = args.host ?? process.env.HOST ?? '127.0.0.1';
  const url = buildDisplayUrl(host, port);
  console.log(`Açılıyor: ${url}`);
  openBrowser(url);
}

async function main(): Promise<void> {
  let args: CliArgs;
  try {
    args = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    console.error('Yardım için: claude-code-web --help');
    process.exit(1);
    return;
  }

  if (args.version || args.command === 'version') {
    console.log(`claude-code-web v${getPackageVersion()}`);
    return;
  }

  if (args.help || args.command === 'help') {
    printHelp();
    return;
  }

  switch (args.command) {
    case 'start':
      await cmdStart(args);
      break;
    case 'bg':
    case 'background':
      await cmdStart({ ...args, background: true });
      break;
    case 'stop':
      await cmdStop();
      break;
    case 'restart': {
      const prev = readState();
      await cmdStop();
      await cmdStart({
        ...args,
        background: true,
        port: args.port ?? prev?.port,
        host: args.host ?? prev?.host,
      });
      break;
    }
    case 'status':
      await cmdStatus();
      break;
    case 'logs':
      await cmdLogs(args);
      break;
    case 'open':
      await cmdOpen(args);
      break;
    default:
      console.error(`Bilinmeyen komut: ${args.command}`);
      console.error('Yardım için: claude-code-web --help');
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
