import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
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
  '.xml': 'application/xml; charset=utf-8',
};

/** Extensions that Cloudflare Pages serves with Content-Encoding when accepted by the client. */
const COMPRESSIBLE_EXTENSIONS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.webmanifest',
  '.svg',
  '.wasm',
  '.onnx',
  '.traineddata',
  '.ort',
  '.bin',
  '.txt',
  '.xml',
]);

/** Minimum payload size worth compressing (matches typical CDN thresholds). */
const MIN_COMPRESS_BYTES = 1024;

export function selectContentEncoding(acceptEncodingHeader, ext, byteLength) {
  if (!COMPRESSIBLE_EXTENSIONS.has(ext) || byteLength < MIN_COMPRESS_BYTES) {
    return null;
  }
  const header = typeof acceptEncodingHeader === 'string' ? acceptEncodingHeader.toLowerCase() : '';
  if (!header) return null;

  const encodings = new Map();
  for (const rawPart of header.split(',')) {
    const [rawName, ...params] = rawPart.trim().split(';');
    const name = rawName?.trim();
    if (!name) continue;
    let q = 1;
    for (const param of params) {
      const match = /^q\s*=\s*([0-9.]+)$/.exec(param.trim());
      if (match) {
        q = Number(match[1]);
      }
    }
    if (Number.isFinite(q) && q > 0) {
      encodings.set(name, q);
    }
  }

  const brQ = encodings.get('br') ?? 0;
  const gzipQ = encodings.get('gzip') ?? 0;
  if (brQ > 0 && brQ >= gzipQ) return 'br';
  if (gzipQ > 0) return 'gzip';
  return null;
}

export function compressPayload(body, encoding) {
  if (encoding === 'br') {
    return brotliCompressSync(body, {
      params: {
        [zlibConstants.BROTLI_PARAM_QUALITY]: 4,
      },
    });
  }
  if (encoding === 'gzip') {
    return gzipSync(body, { level: 1 });
  }
  return body;
}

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

function startServer() {
  if (!existsSync(distDir)) {
    console.error(`Static dist directory not found: ${distDir}. Run "pnpm build" first.`);
    process.exit(1);
  }

  const headerRules = parseHeadersFile(readFileSync(headersFilePath, 'utf8'));
  const port = Number(process.env.PORT ?? 4173);
  const host = process.env.HOST ?? '127.0.0.1';
  const rawCache = new Map();
  const compressedCache = new Map();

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
      const notFoundPath = path.join(distDir, '404.html');
      if (existsSync(notFoundPath) && statSync(notFoundPath).isFile()) {
        const body = readFileSync(notFoundPath);
        res.writeHead(404, {
          ...responseHeaders,
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': String(body.length),
        });
        res.end(method === 'HEAD' ? undefined : body);
        return;
      }
      res.writeHead(404, { ...responseHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(method === 'HEAD' ? undefined : 'Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    let rawBody = rawCache.get(filePath);
    if (!rawBody) {
      rawBody = readFileSync(filePath);
      rawCache.set(filePath, rawBody);
    }

    const encoding = selectContentEncoding(req.headers['accept-encoding'], ext, rawBody.length);
    let payload = rawBody;
    const headers = {
      ...responseHeaders,
      'Content-Type': contentType,
    };

    if (encoding) {
      const cacheKey = `${filePath}:${encoding}`;
      let encoded = compressedCache.get(cacheKey);
      if (!encoded) {
        encoded = compressPayload(rawBody, encoding);
        compressedCache.set(cacheKey, encoded);
      }
      payload = encoded;
      headers['Content-Encoding'] = encoding;
      headers.Vary = 'Accept-Encoding';
    }

    headers['Content-Length'] = String(payload.length);
    res.writeHead(200, headers);

    if (method === 'HEAD') {
      res.end();
      return;
    }
    res.end(payload);
  });

  server.listen(port, host, () => {
    console.log(`Serving ${distDir} with ${headersFilePath} at http://${host}:${port}`);
  });
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  startServer();
}
