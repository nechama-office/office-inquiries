// שרת לפיתוח מקומי. באוויר Vercel מגיש את public ומריץ את api
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { appFromEnv } from './lib/setup.js';

const app = appFromEnv();
const ROOT = path.resolve('public');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const { headers } = JSON.parse(fs.readFileSync('vercel.json', 'utf8')).headers[0];

http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) return app(req, res);
  const { pathname } = new URL(req.url, 'http://x');
  let file = path.join(ROOT, pathname === '/' ? 'index.html' : pathname);
  if (!path.extname(file)) file += '.html';
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file)) return res.writeHead(404).end('Not found');
  for (const { key, value } of headers) res.setHeader(key, value);
  res.writeHead(200, { 'Content-Type': `${TYPES[path.extname(file)] ?? 'application/octet-stream'}; charset=utf-8` });
  fs.createReadStream(file).pipe(res);
}).listen(3000, '127.0.0.1', () => console.log('http://localhost:3000'));
