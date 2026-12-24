import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { getHeadersForPath, parseHeadersFile } from './headers.mjs';

const repoRoot = path.resolve(import.meta.dirname, '..');
const distDir = path.join(repoRoot, 'apps', 'web', 'dist');
const headersFilePath = path.join(repoRoot, 'apps', 'web', 'public', '_headers');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.traineddata': 'application/octet-stream',
  '.ort': 'application/octet-stream',
  '.bin': 'application/octet-stream',
  '.gz': 'application/gzip',
  '.txt': 'text/plain; charset=utf-8',
};

function resolveStaticFile(pathname) {
  const normalized = path.posix.normalize(decodeURIComponent(pathname));
  if (normalized.includes('..')) {
    return null;
  }

  const trimmed = normalized.replace(/^\/+/, '');
  const candidates = [];
  if (!trimmed) {
    candidates.push(path.join(distDir, 'index.html'));
  } else {
    candidates.push(path.join(distDir, trimmed));
    if (!path.extname(trimmed)) {
      candidates.push(path.join(distDir, `${trimmed}.html`));
      candidates.push(path.join(distDir, trimmed, 'index.html'));
    }
  }

  for (const candidate of candidates) {
    if (!candidate.startsWith(distDir)) continue;
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

if (!existsSync(distDir)) {
  console.error(`Static dist directory not found: ${distDir}. Run "pnpm build" first.`);
  process.exit(1);
}

const headerRules = parseHeadersFile(readFileSync(headersFilePath, 'utf8'));
const port = Number(process.env.PORT ?? 4173);
const host = process.env.HOST ?? '127.0.0.1';

const server = createServer((req, res) => {
  const method = req.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  const url = new URL(req.url ?? '/', `http://${host}:${port}`);
  const filePath = resolveStaticFile(url.pathname);
  const responseHeaders = getHeadersForPath(headerRules, url.pathname);

  if (!filePath) {
    res.writeHead(404, { ...responseHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const body = readFileSync(filePath);

  res.writeHead(200, {
    ...responseHeaders,
    'Content-Type': contentType,
    'Content-Length': String(body.length),
  });

  if (method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
});

server.listen(port, host, () => {
  console.log(`Serving ${distDir} with ${headersFilePath} at http://${host}:${port}`);
});
