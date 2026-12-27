import { type Session, session } from 'electron';
import { INLINE_FILES } from './mhtml.ts';
import type { PageArchive } from './page-archive.ts';

/**
 * An old copy was made by strangers like any page, and nobody updates it. So it
 * runs nothing, and every request it makes is answered from the archive.
 */
const POLICY = [
  "default-src 'none'",
  "style-src * 'unsafe-inline' data:",
  'img-src * data: blob:',
  'font-src * data:',
  `frame-src ${INLINE_FILES}`,
  "form-action 'none'",
].join('; ');

export type OpenCopy = NonNullable<ReturnType<PageArchive['copyOf']>>;

/** What every window with a copy in it needs, whatever its session is. */
export const COPY_PREFERENCES = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  javascript: false,
  webviewTag: false,
} as const;

/** A session that knows one copy at a time and nothing else. The network is not there. */
export function copySession(name: string, copyNow: () => OpenCopy | null): Session {
  const target = session.fromPartition(name);
  if (target.protocol.isProtocolHandled('https')) return target;
  target.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  target.setPermissionCheckHandler(() => false);
  target.setDevicePermissionHandler(() => false);
  target.on('will-download', (event) => event.preventDefault());
  // Nothing listens there. It stops what does not ask the protocol first, such as a connection made early.
  void target.setProxy({ proxyRules: 'http://127.0.0.1:9', proxyBypassRules: '<-loopback>' });
  const answer = async ({ url }: Request): Promise<Response> => {
    const copy = copyNow();
    const wanted = url.split('#', 1)[0] ?? '';
    const file =
      (await copy?.read(wanted)) ??
      // A page on HTTPS asks for its older pictures by HTTPS, too.
      (await copy?.read(wanted.replace(/^https:/, 'http:')));
    if (!file) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(file.body), {
      headers: {
        'Content-Type': file.type,
        'Content-Security-Policy': POLICY,
        'X-DNS-Prefetch-Control': 'off',
        'X-Content-Type-Options': 'nosniff',
        // Fonts are only used when their server allows it.
        'Access-Control-Allow-Origin': '*',
        // Another version may have something else at the same address.
        'Cache-Control': 'no-store',
      },
    });
  };
  target.protocol.handle('https', answer);
  target.protocol.handle('http', answer);
  return target;
}
