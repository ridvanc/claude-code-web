import { spawn } from 'node:child_process';

const procs = [];

function start(name, cmd, args) {
  const child = spawn(cmd, args, {
    stdio: 'inherit',
    env: process.env,
    shell: process.platform === 'win32',
  });
  procs.push(child);
  child.on('exit', (code) => {
    if (code !== null && code !== 0) {
      console.error(`[${name}] exited with code ${code}`);
    }
  });
  return child;
}

start('server', 'npx', ['tsx', 'watch', 'server/index.ts']);
start('client', 'npx', ['vite']);

function shutdown() {
  for (const p of procs) {
    p.kill('SIGTERM');
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
