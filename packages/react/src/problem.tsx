import type { GlorenHost, PageProblem } from '@bendyline/gloren';
import { useState } from 'react';

const REASONS: Readonly<Record<string, readonly [string, string]>> = {
  ERR_NAME_NOT_RESOLVED: [
    'There is no site with this name',
    'Check the address for typing errors.',
  ],
  ERR_INTERNET_DISCONNECTED: ['You are offline', 'Connect to the internet and try again.'],
  ERR_CONNECTION_REFUSED: [
    'This site refused the connection',
    'The server is there, but nothing answers at this address.',
  ],
  ERR_CONNECTION_TIMED_OUT: [
    'This site takes too long to answer',
    'It may be busy or out of reach.',
  ],
  ERR_TIMED_OUT: ['This site takes too long to answer', 'It may be busy or out of reach.'],
  ERR_CONNECTION_RESET: ['The connection was cut off', 'Try again in a moment.'],
  ERR_CONNECTION_CLOSED: ['The connection was cut off', 'Try again in a moment.'],
  ERR_TOO_MANY_REDIRECTS: [
    'This page keeps sending you elsewhere',
    'Deleting its cookies may help. Do so from the label before the address.',
  ],
  ERR_EMPTY_RESPONSE: ['This site sent nothing back', 'Try again in a moment.'],
  ERR_SSL_PROTOCOL_ERROR: [
    'This site cannot set up a secure connection',
    'It does not speak HTTPS properly.',
  ],
  ERR_CERT_DATE_INVALID: [
    'The certificate of this site has expired',
    'Or the clock of this computer is wrong.',
  ],
  ERR_CERT_AUTHORITY_INVALID: [
    'Nobody vouches for this site',
    'Its certificate does not come from an authority that this computer trusts.',
  ],
  ERR_CERT_COMMON_NAME_INVALID: [
    'This certificate belongs to another site',
    'You may not be connected to the site you wanted.',
  ],
  ERR_CERT_REVOKED: [
    'The certificate of this site was withdrawn',
    'Someone may pretend to be this site.',
  ],
};

export function Problem({ host, problem }: { host: GlorenHost; problem: PageProblem }) {
  const [more, setMore] = useState(false);
  const name = URL.canParse(problem.url) ? new URL(problem.url).host : problem.url;

  if (problem.kind === 'refused') {
    return (
      <div className="gl-problem">
        <h1>Gloren does not open this kind of address</h1>
        <p>
          <code>{problem.url}</code>
        </p>
        <p>It opens pages on the web. This text was not sent to a search engine.</p>
      </div>
    );
  }
  if (problem.kind === 'crashed') {
    return (
      <div className="gl-problem">
        <h1>This page stopped working</h1>
        <p>The rest of Gloren is fine. Text you typed in the page may be lost.</p>
        <button type="button" className="gl-button" data-main onClick={() => host.reload()}>
          Load it again
        </button>
        <p className="gl-code">{problem.code}</p>
      </div>
    );
  }
  const [title, detail] = REASONS[problem.code] ?? [
    problem.kind === 'certificate'
      ? 'This site is not who it says it is'
      : 'This page did not load',
    problem.kind === 'certificate' ? 'Its certificate is not valid.' : 'Try again in a moment.',
  ];
  return (
    <div className="gl-problem">
      <h1>{title}</h1>
      <p>
        <strong>{name}</strong>
      </p>
      <p>{detail}</p>
      <button type="button" className="gl-button" data-main onClick={() => host.reload()}>
        Try again
      </button>
      {problem.canContinue && !more && (
        <button type="button" className="gl-button" onClick={() => setMore(true)}>
          I know this site…
        </button>
      )}
      {more && (
        <div className="gl-warning">
          <p>
            Others may read and change all that you send to {name}. Go on only if it is your own
            server, or one whose certificate you expected to fail.
          </p>
          <button type="button" className="gl-button" onClick={() => host.continueAnyway()}>
            Go on until Gloren closes
          </button>
        </div>
      )}
      <p className="gl-code">{problem.code}</p>
    </div>
  );
}
