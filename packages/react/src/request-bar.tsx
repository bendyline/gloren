import type { GlorenHost, PageRequest, SitePermission, TabState } from '@bendyline/gloren';
import { type FormEvent, useState } from 'react';
import { IconButton } from './icons.tsx';

const WISHES: Readonly<Record<SitePermission, string>> = {
  camera: 'use your camera',
  microphone: 'use your microphone',
  location: 'know where you are',
  notifications: 'show notifications',
  clipboard: 'read what you copied',
  midi: 'use your music devices',
  'storage-access': 'use its cookies on this page',
  'idle-detection': 'know when you are away from this computer',
  files: 'change files that you pick',
  'local-network': 'reach other devices on your network',
  popups: 'open pop-up windows',
};
export const wishOf = (permission: SitePermission): string => WISHES[permission];

const siteName = (origin: string | null) =>
  origin ? origin.replace(/^https:\/\//, '') : 'This page';

/** The first of the page's requests. The next one shows once this is answered. */
export function RequestBar({ host, tab }: { host: GlorenHost; tab: TabState }) {
  const [request] = tab.requests;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  if (!request) return null;
  const answer = (kind: 'allow' | 'block' | 'dismiss') =>
    host.answerRequest(tab.id, request.id, { kind });

  if (request.kind === 'sign-in') {
    const signIn = (event: FormEvent) => {
      event.preventDefault();
      void host.answerRequest(tab.id, request.id, { kind: 'credentials', username, password });
    };
    return (
      <form className="gl-bar gl-request" onSubmit={signIn} aria-label="Sign in">
        <p>
          <strong>{request.origin}</strong>{' '}
          {request.isProxy ? '(your proxy) wants you to sign in' : 'wants you to sign in'}
          {request.realm && <>. It says: “{request.realm}”</>}
        </p>
        <input
          className="gl-input"
          aria-label="User name"
          placeholder="User name"
          autoComplete="off"
          // biome-ignore lint/a11y/noAutofocus: the page waits for exactly this.
          autoFocus
          value={username}
          onChange={({ currentTarget }) => setUsername(currentTarget.value)}
        />
        <input
          className="gl-input"
          type="password"
          aria-label="Password"
          placeholder="Password"
          value={password}
          onChange={({ currentTarget }) => setPassword(currentTarget.value)}
        />
        <button type="submit" className="gl-button" data-main>
          Sign in
        </button>
        <button type="button" className="gl-button" onClick={() => answer('dismiss')}>
          Cancel
        </button>
      </form>
    );
  }

  const [yes, no] = {
    permission: ['Allow', 'Block'],
    popup: ['Allow', 'Always block'],
    external: ['Open', 'Do not open'],
    likes: ['Keep them', 'Not on this site'],
  }[request.kind] as [string, string];
  return (
    <section
      className="gl-bar gl-request"
      aria-label={request.kind === 'likes' ? 'Question from Gloren' : 'Question from this page'}
    >
      <Question request={request} />
      <button type="button" className="gl-button" data-main onClick={() => answer('allow')}>
        {yes}
      </button>
      <button type="button" className="gl-button" onClick={() => answer('block')}>
        {no}
      </button>
      <IconButton name="close" label="Not now" onClick={() => answer('dismiss')} />
    </section>
  );
}

function Question({ request }: { request: Exclude<PageRequest, { kind: 'sign-in' }> }) {
  const site = <strong>{siteName(request.origin)}</strong>;
  if (request.kind === 'permission') {
    return (
      <p>
        {site} wants to {WISHES[request.permission]}.
      </p>
    );
  }
  if (request.kind === 'popup') {
    return <p>{site} tried to open a window by itself. Gloren stopped it.</p>;
  }
  if (request.kind === 'likes') {
    return (
      <p>
        Keep what you like on {site} in your notebook? Gloren then saves each post there, with its
        pictures and who wrote it.
      </p>
    );
  }
  return (
    <p>
      {request.origin === null ? 'Open this address' : <>{site} wants to open this</>} in another
      app? <code>{request.url.slice(0, 120)}</code>
    </p>
  );
}
