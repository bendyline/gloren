import type { AiHost } from '@bendyline/gezel-app-kit';
import type { GlorenHost } from '@bendyline/gloren';
import { Browser } from '@bendyline/gloren-react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@bendyline/gezel-app-kit/react/styles.css';
import '@bendyline/gloren-react/styles.css';

declare global {
  interface Window {
    glorenHost: GlorenHost;
    glorenAi: AiHost;
  }
}

const container = document.getElementById('root');
if (!container) throw new Error('index.html has no #root element');

// Both before the first drawing, so that nothing jumps.
const [first, settings] = await Promise.all([
  window.glorenHost.getWindow(),
  window.glorenHost.getSettings(),
]);
createRoot(container).render(
  <StrictMode>
    <Browser host={window.glorenHost} ai={window.glorenAi} first={first} pane={settings} />
  </StrictMode>,
);
