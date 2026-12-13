import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const host = '127.0.0.1';
const port = Number(process.env.PORT || 4180);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mimeTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
  ['.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.svg', 'image/svg+xml'],
  ['.ico', 'image/x-icon'],
]);

function loadEnvFile(name) {
  const file = path.resolve(root, name);
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const index = trimmed.indexOf('=');
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnvFile('.env');
loadEnvFile('.env.local');

function safePath(url) {
  const pathname = decodeURIComponent(new URL(url, `http://${host}:${port}`).pathname);
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  if (relative.startsWith('.') || relative.includes('..') || relative.startsWith('node_modules/')) return null;
  const resolved = path.resolve(root, relative);
  return resolved.startsWith(`${root}${path.sep}`) ? resolved : null;
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', `http://${request.headers.host || `${host}:${port}`}`);
    if (url.pathname.startsWith('/api/')) {
      const moduleUrl = pathToFileURL(path.resolve(root, 'api/index.mjs')).href;
      const mod = await import(`${moduleUrl}?t=${Date.now()}`);
      return mod.default(request, response);
    }
    if (url.pathname === '/formatos/env.js') {
      const runtimeConfig = `globalThis.__APP_ENV__ = Object.freeze({\n` +
        `  SUPABASE_URL: ${JSON.stringify(process.env.SUPABASE_URL?.trim() || '')},\n` +
        `  SUPABASE_PUBLISHABLE_KEY: ${JSON.stringify(process.env.SUPABASE_PUBLISHABLE_KEY?.trim() || '')},\n` +
        `  AUTOLOGIN_EMAIL: ${JSON.stringify(process.env.AUTOLOGIN_EMAIL?.trim() || '')},\n` +
        `  AUTOLOGIN_PASSWORD: ${JSON.stringify(process.env.AUTOLOGIN_PASSWORD?.trim() || '')}\n` +
        `});\n`;
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store, max-age=0' });
      response.end(runtimeConfig);
      return;
    }
    let target = safePath(request.url || '/');
    if (!target) throw Object.assign(new Error('Not found'), { code: 'ENOENT' });
    if ((await stat(target)).isDirectory()) target = path.join(target, 'index.html');
    const content = await readFile(target);
    response.writeHead(200, {
      'Content-Type': mimeTypes.get(path.extname(target).toLowerCase()) || 'application/octet-stream',
      'Cache-Control': 'no-store, max-age=0',
    });
    response.end(content);
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end(error.code === 'ENOENT' ? 'Archivo no encontrado' : error.message || 'Error del servidor local');
  }
});

server.on('error', error => {
  if (error.code === 'EADDRINUSE') console.error(`El puerto ${port} ya esta ocupado. Cierra el servidor anterior e intenta de nuevo.`);
  else console.error(error);
  process.exitCode = 1;
});

server.listen(port, host, () => {
  console.log(`Hub unificado disponible en http://${host}:${port}`);
  console.log('Manten esta ventana abierta. Presiona Ctrl+C para detenerla.');
});
