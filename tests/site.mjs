// Servidor HTTPS local que responde por cualquier dominio.
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const wav = (() => {
  const n = 8000, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.sin(i / 3) * 9000, 44 + i * 2);
  return b;
})();

export async function serve(pages, custom) {
  const key = join(mkdtempSync(join(tmpdir(), 'tls-')), 'k');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=pruebas', '-days', '2', '-keyout', `${key}.key`, '-out', `${key}.crt`], { stdio: 'ignore' });
  const hits = [];
  const server = https.createServer({ key: readFileSync(`${key}.key`), cert: readFileSync(`${key}.crt`) }, (req, res) => {
    const host = req.headers.host;
    hits.push(host + req.url);
    const send = (type, body) => res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }).end(body);
    if (custom?.(req, send)) return;
    if (req.url === '/tono.wav') return send('audio/wav', wav);
    if (req.url.endsWith('.js')) return send('text/javascript', `(window.cargados ??= []).push(${JSON.stringify(host)})`);
    send('text/html; charset=utf-8', pages[host] ?? pages['*'] ?? `<body><h1>${host}</h1>`);
  });
  await new Promise(r => server.listen(0, r));
  return { hits, port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

export const wait = ms => new Promise(r => setTimeout(r, ms));
export async function until(fn, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (await fn()) return true;
  return false;
}
export function suite() {
  let failed = 0;
  return {
    async test(name, fn) {
      try { await fn(); console.log(`✓ ${name}`); } catch (e) { failed++; console.log(`✗ ${name}\n    ${String(e.message).split('\n').slice(0, 6).join('\n    ')}`); }
    },
    end() { console.log(failed ? `\n${failed} pruebas fallidas` : '\nTodo correcto'); process.exit(failed ? 1 : 0); },
  };
}
