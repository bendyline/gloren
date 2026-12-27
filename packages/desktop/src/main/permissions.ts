import type { Decision, SitePermission } from '@bendyline/gloren';

/** `grant` needs no question, `refuse` is never possible, and the rest is up to the person. */
export type PermissionRule = 'grant' | 'refuse' | readonly SitePermission[];

interface Details {
  readonly mediaTypes?: readonly string[] | undefined;
  readonly mediaType?: string | undefined;
  readonly fileAccessType?: string | undefined;
}

/** What Chrome allows without asking, because the browser keeps the person in control. */
const GRANTED = new Set([
  'fullscreen',
  'pointerLock',
  'clipboard-sanitized-write',
  'persistent-storage',
  'screen-wake-lock',
  'sensors',
  'background-sync',
]);

const ASKED: Readonly<Record<string, SitePermission>> = {
  geolocation: 'location',
  'geolocation-approximate': 'location',
  notifications: 'notifications',
  'clipboard-read': 'clipboard',
  midi: 'midi',
  midiSysex: 'midi',
  'storage-access': 'storage-access',
  'top-level-storage-access': 'storage-access',
  'idle-detection': 'idle-detection',
  'local-network': 'local-network',
  'local-network-access': 'local-network',
  'loopback-network': 'local-network',
};

/** How to treat a permission of Chromium's. One that this list does not know is refused. */
export function permissionRule(permission: string, details: Details): PermissionRule {
  if (GRANTED.has(permission)) return 'grant';
  if (permission === 'media') {
    const types = details.mediaTypes ?? [details.mediaType ?? 'unknown'];
    const wanted = new Set<SitePermission>();
    for (const type of types) {
      if (type !== 'audio') wanted.add('camera');
      if (type !== 'video') wanted.add('microphone');
    }
    return [...wanted];
  }
  if (permission === 'fileSystem') {
    // To read a file the person has just picked it. To change it is another matter.
    return details.fileAccessType === 'writable' ? ['files'] : 'grant';
  }
  const asked = ASKED[permission];
  return asked ? [asked] : 'refuse';
}

/** What is already decided, or null when the person has to be asked. */
export function settledAnswer(
  rule: PermissionRule,
  decisionFor: (permission: SitePermission) => Decision | null,
): boolean | null {
  if (rule === 'grant') return true;
  if (rule === 'refuse' || rule.length === 0) return false;
  const decisions = rule.map(decisionFor);
  if (decisions.includes('block')) return false;
  return decisions.every((decision) => decision === 'allow') ? true : null;
}

/**
 * Schemes that a page may never hand to another program, even with a yes: they
 * are Gloren's or Chromium's own, or have been used to attack Windows.
 */
const NEVER_EXTERNAL = new Set([
  ...['http', 'https', 'about', 'app', 'gloren', 'chrome', 'chrome-extension', 'devtools'],
  ...['file', 'filesystem', 'blob', 'data', 'javascript', 'vbscript', 'view-source', 'shell'],
  ...['afp', 'disk', 'disks', 'hcp', 'ie.http', 'mk', 'ms-help', 'ms-msdt', 'nntp', 'res'],
  ...['search', 'search-ms', 'ms-officecmd', 'ms-cxh', 'ms-cxh-full', 'vnd.ms.radio'],
]);

export function mayOpenExternally(url: string): boolean {
  return (
    url.length <= 8192 &&
    URL.canParse(url) &&
    !NEVER_EXTERNAL.has(new URL(url).protocol.slice(0, -1))
  );
}
