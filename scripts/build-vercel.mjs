import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const output = resolve(root, 'dist');

function loadEnvFile(name) {
  const file = resolve(root, name);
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

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

for (const file of ['index.html', 'service-worker.js']) {
  await cp(resolve(root, file), resolve(output, file));
}
for (const directory of ['css', 'js', 'formatos', 'misjusdment', 'heydi']) {
  await cp(resolve(root, directory), resolve(output, directory), { recursive: true });
}

const runtimeConfig = `// Generated during build. Public browser configuration only.\n` +
  `globalThis.__APP_ENV__ = Object.freeze({\n` +
  `  SUPABASE_URL: ${JSON.stringify(process.env.SUPABASE_URL?.trim() || '')},\n` +
  `  SUPABASE_PUBLISHABLE_KEY: ${JSON.stringify(process.env.SUPABASE_PUBLISHABLE_KEY?.trim() || '')},\n` +
  `  AUTOLOGIN_EMAIL: ${JSON.stringify(process.env.AUTOLOGIN_EMAIL?.trim() || '')},\n` +
  `  AUTOLOGIN_PASSWORD: ${JSON.stringify(process.env.AUTOLOGIN_PASSWORD?.trim() || '')}\n` +
  `});\n`;
await writeFile(resolve(output, 'formatos', 'env.js'), runtimeConfig, 'utf8');

console.log('Hub bundle generated in dist/.');
