import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

/**
 * Раздача собранного фронтенда (dist) с SPA-fallback на index.html.
 * Защита от path traversal: путь нормализуется и должен остаться внутри root.
 */
export function serveStatic(root, urlPath, res) {
  const rootAbs = resolve(root);
  let pathname = decodeURIComponent(new URL(urlPath, 'http://x').pathname);
  if (pathname.endsWith('/')) pathname += 'index.html';

  let filePath = normalize(join(rootAbs, pathname));
  if (!filePath.startsWith(rootAbs)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
    // SPA-fallback: любой неизвестный путь отдаёт index.html
    filePath = join(rootAbs, 'index.html');
    if (!existsSync(filePath)) {
      res.writeHead(404).end('Not Found');
      return;
    }
  }

  const type = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream';
  const cacheable = pathname.startsWith('/assets/');
  res.writeHead(200, {
    'Content-Type': type,
    'Cache-Control': cacheable ? 'public, max-age=2592000, immutable' : 'no-cache',
  });
  createReadStream(filePath).pipe(res);
}
