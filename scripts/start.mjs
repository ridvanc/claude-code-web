import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(__dirname, '..', 'dist-server', 'cli.js');

if (!fs.existsSync(cliPath)) {
  console.error("Derlenmiş sunucu bulunamadı. Önce 'npm run build' çalıştırın.");
  process.exit(1);
}

await import(pathToFileURL(cliPath).href);
