/** The browser's own interface. The only page that may talk to the app. */
export const RENDERER_URL = 'app://gloren/index.html';
/** The address of a link, in a corner of the page. It has no way to talk to the app. */
export const STATUS_URL = 'app://gloren/status.html';

export function isTrustedRendererUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === 'app:' &&
    url.hostname === 'gloren' &&
    url.port === '' &&
    url.username === '' &&
    url.password === ''
  );
}

const LOCAL_PROTOCOLS = new Set(['app:', 'blob:', 'data:', 'devtools:']);

/** True when loading this URL cannot reach the network. */
export function isLocalUrl(value: string): boolean {
  return URL.canParse(value) && LOCAL_PROTOCOLS.has(new URL(value).protocol);
}
