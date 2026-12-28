import type { CardHost } from '@bendyline/gloren';
import { FloatingCard } from '@bendyline/gloren-react';
import { createRoot } from 'react-dom/client';
import '@bendyline/gloren-react/styles.css';

const host = Reflect.get(window, 'glorenCard') as CardHost;
const container = document.getElementById('root');
if (!container) throw new Error('card.html has no #root element');
createRoot(container).render(<FloatingCard host={host} />);
