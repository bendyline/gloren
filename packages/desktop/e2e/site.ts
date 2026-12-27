import { readFileSync } from 'node:fs';
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

export const page = (title: string, body: string, head = '') =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${head}</head><body>${body}</body></html>`;

const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';

const PAGES: Readonly<Record<string, string>> = {
  '/': page(
    'Home',
    `<h1>Home</h1><a id="next" href="/next">Next</a> <a id="blank" href="/next" target="_blank">New tab</a>
     <a id="mail" href="mailto:someone@example.com">Mail</a> <a id="file" href="/file" >File</a>
     <a id="file-blank" href="/file" target="_blank">File in new tab</a>`,
    '<link rel="icon" href="/icon.png">',
  ),
  '/next': page('Next', '<h1>Next</h1><p>needle one, needle two, needle three</p>'),
  '/article': page(
    'Article',
    `<nav>Menu of the site</nav><article><h1>Lighthouses</h1><p>${'The keeper lit the lamp at dusk. '.repeat(60)}</p></article><footer>Imprint</footer>`,
    '<meta name="description" content="About those who keep the light."><meta name="author" content="Mara Dusk"><meta property="article:published_time" content="2026-12-24T12:00:00Z">',
  ),
  '/storage': page('Storage', '<h1>Storage</h1>'),
  '/opener': page(
    'Opener',
    `<button onclick="window.open('/popup', 'login', 'width=420,height=360')">Sign in</button><output></output>
     <script>addEventListener('message', (e) => { document.querySelector('output').textContent = e.data; });</script>`,
  ),
  '/popup': page(
    'Popup',
    `<button onclick="opener.postMessage('signed in', location.origin); window.close()">Yes, it is me</button>`,
  ),
  '/pushy': page('Pushy', `<script>setTimeout(() => window.open('/next'), 50);</script>`),
  '/film': page('Film', '<h1 onclick="this.requestFullscreen()">Film</h1>'),
  '/unload': page(
    'Unload',
    `<textarea></textarea><script>addEventListener('beforeunload', (e) => e.preventDefault());</script>`,
  ),
  '/greedy': page(
    'Greedy',
    // Chromium drops keys until a page has something to show.
    `<h1>Greedy</h1><output></output><script>addEventListener('keydown', (e) => { e.preventDefault();
       document.querySelector('output').textContent += e.key + ' '; });</script>`,
  ),
};

function answer(request: IncomingMessage, response: ServerResponse): void {
  const { pathname } = new URL(request.url ?? '/', 'http://site');
  const html = (text: string, status = 200, headers = {}) =>
    response.writeHead(status, { 'Content-Type': 'text/html', ...headers }).end(text);

  if (pathname === '/icon.png') {
    response.writeHead(200, { 'Content-Type': 'image/png' }).end(Buffer.from(PIXEL, 'base64'));
  } else if (pathname === '/file') {
    const headers = { 'Content-Disposition': 'attachment; filename="report.txt"' };
    response.writeHead(200, headers).end('the report');
  } else if (pathname === '/worker.js') {
    response
      .writeHead(200, { 'Content-Type': 'text/javascript' })
      .end(
        `addEventListener('fetch', (e) => { if (e.request.url.endsWith('/from-worker')) e.respondWith(new Response('hello from the worker')); });`,
      );
  } else if (pathname === '/cookies') {
    html(page('Cookies', `<pre>${request.headers.cookie ?? 'none'}</pre>`), 200, {
      'Set-Cookie': 'user=mara; Max-Age=86400; HttpOnly',
      // Going back shows a page from the cache otherwise, however old.
      'Cache-Control': 'no-store',
    });
  } else if (pathname === '/headers') {
    response
      .writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify(request.headers));
  } else if (pathname === '/secret') {
    const good = `Basic ${Buffer.from('mara:dusk').toString('base64')}`;
    if (request.headers.authorization === good) html(page('Secret', '<h1>Welcome, Mara</h1>'));
    else html(page('No', 'No'), 401, { 'WWW-Authenticate': 'Basic realm="Lighthouse"' });
  } else if (pathname === '/slow') {
    setTimeout(() => html(page('Slow', '<h1>Slow</h1>')), 1500);
  } else html(PAGES[pathname] ?? page('Nothing', 'Nothing'), PAGES[pathname] ? 200 : 404);
}

export interface Site {
  readonly url: string;
  /** Without the scheme, as a person types it. */
  readonly host: string;
  /** The paths that were asked for, with the cookies that came along. */
  readonly requests: { path: string; cookie: string | undefined }[];
  /** Answer a path with this from now on. */
  set(path: string, body: string, answer?: { status?: number; headers?: object }): void;
  close(): void;
}

export async function startSite({ secure = false } = {}): Promise<Site> {
  const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name));
  const requests: Site['requests'] = [];
  const own = new Map<string, (response: ServerResponse) => void>();
  const listen = (request: IncomingMessage, response: ServerResponse) => {
    const { pathname } = new URL(request.url ?? '/', 'http://site');
    requests.push({ path: pathname, cookie: request.headers.cookie });
    const set = own.get(pathname);
    if (set) set(response);
    else answer(request, response);
  };
  const server = secure
    ? createSecureServer({ key: fixture('test-key.pem'), cert: fixture('test-cert.pem') }, listen)
    : createServer(listen);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: `${secure ? 'https' : 'http'}://${host}`,
    host,
    requests,
    set(path, body, { status = 200, headers = {} } = {}) {
      own.set(path, (response) =>
        response.writeHead(status, { 'Content-Type': 'text/html', ...headers }).end(body),
      );
    },
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
