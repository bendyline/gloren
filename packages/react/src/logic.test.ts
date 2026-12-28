import type { ModelLibrary } from '@bendyline/gezel-app-kit';
import { createFakeAiHost } from '@bendyline/gezel-app-kit/testing';
import type { PageWatch, Suggestion } from '@bendyline/gloren';
import { describe, expect, it, vi } from 'vitest';
import { choicesFor } from './address-bar.tsx';
import { tellingAdded } from './ai-settings.tsx';
import { answeringModel, goesByItself, whoAnswers } from './assistant.tsx';
import { labelsOf } from './note-folders.tsx';
import { queryOf } from './notebook-pane.tsx';
import {
  COLLAPSE_BELOW,
  NARROWEST,
  afterKey,
  draggedTo,
  fitToolbox,
  toolboxAfterKey,
} from './pane-size.ts';
import { labelOf } from './person.tsx';
import { byDay, countOf, languageOf, readingTime, sizeOf, visitsOf, whenOf } from './text.ts';
import { stateOf } from './versions.tsx';

const known = (url: string): Suggestion => ({ kind: 'history', url, title: 'T', icon: null });

describe('choicesFor', () => {
  it('puts what was typed first, so Enter never does something else', () => {
    const choices = choicesFor('dawn', 'duckduckgo', [known('https://dawn.example/')]);
    expect(choices.map(({ text }) => text)).toEqual(['dawn', 'https://dawn.example/']);
    expect(choices[0]?.detail).toBe('Search with DuckDuckGo');
  });

  it('does not offer the typed address twice', () => {
    expect(choicesFor('a.example', 'bing', [known('https://a.example/')])).toHaveLength(1);
    expect(choicesFor('  ', 'bing', [known('https://a.example/')])).toEqual([]);
  });
});

it('offers the chat as soon as a model can answer, however it was added', () => {
  const model = { id: 'm', label: 'M', local: true, contextWindow: null, isDefault: true };
  const provider = { name: 'Gezel', version: null, mode: 'hosted' } as const;
  const ready = { kind: 'ready', provider, activeRequests: 0 } as const;
  expect(answeringModel({ ...ready, model })).toBe(model);
  expect(answeringModel({ ...ready, model: null })).toBeNull();
  const downloading = { ...model, availability: 'downloading' } as const;
  expect(answeringModel({ ...ready, model: downloading })).toBeNull();
  expect(answeringModel({ kind: 'unavailable', reason: 'opt-out' })).toBeNull();
  expect(answeringModel(null)).toBeNull();
});

describe('the size of the tabs', () => {
  const open = { paneWidth: 232, paneCollapsed: false };
  const collapsed = { paneWidth: 232, paneCollapsed: true };

  it('follows the mouse, and leaves the larger part of the window to the page', () => {
    expect(draggedTo(300.4, open, 1280)).toEqual({ paneWidth: 300, paneCollapsed: false });
    expect(draggedTo(900, open, 1280).paneWidth).toBe(480);
    expect(draggedTo(900, open, 800).paneWidth).toBe(320);
  });

  it('collapses only after a firm pull, and remembers how wide it was', () => {
    expect(draggedTo(COLLAPSE_BELOW, open, 1280)).toEqual({
      paneWidth: NARROWEST,
      paneCollapsed: false,
    });
    expect(draggedTo(COLLAPSE_BELOW - 1, open, 1280)).toEqual(collapsed);
    expect(draggedTo(200, collapsed, 1280)).toEqual({ paneWidth: 200, paneCollapsed: false });
  });

  it('works with the keyboard, too', () => {
    expect(afterKey('Enter', open, 1280)).toEqual(collapsed);
    expect(afterKey('Enter', collapsed, 1280)).toEqual(open);
    expect(afterKey('ArrowRight', open, 1280)?.paneWidth).toBe(248);
    expect(afterKey('ArrowRight', collapsed, 1280)).toEqual(open);
    expect(afterKey('ArrowLeft', { ...open, paneWidth: NARROWEST }, 1280)?.paneCollapsed).toBe(
      true,
    );
    expect(afterKey('a', open, 1280)).toBeNull();
  });
});

it('keeps the toolbox wide enough for its tools, and the page in sight', () => {
  expect(fitToolbox(100, 1280)).toBe(312);
  expect(fitToolbox(9000, 1280)).toBe(512);
  expect(fitToolbox(9000, 3000)).toBe(640);
  expect(toolboxAfterKey('ArrowLeft', 340, 1280)).toBe(356);
  expect(toolboxAfterKey('ArrowRight', 320, 1280)).toBe(312);
  expect(toolboxAfterKey('Enter', 500, 1280)).toBe(340);
  expect(toolboxAfterKey('x', 500, 1280)).toBeNull();
});

it('tells when a download has started, and not when it was refused', async () => {
  const onAdded = vi.fn();
  const add = vi.fn(async (id: string) =>
    id === 'good'
      ? ({ ok: true, value: null } as const)
      : ({ ok: false, error: { code: 'unknown', message: 'No room' } } as const),
  );
  const host = { ...createFakeAiHost(), library: { add } as unknown as ModelLibrary };
  const { library } = tellingAdded(host, onAdded);
  expect(await library?.add('bad')).toMatchObject({ ok: false });
  expect(onAdded).not.toHaveBeenCalled();
  expect(await library?.add('good')).toMatchObject({ ok: true });
  expect(onAdded).toHaveBeenCalledOnce();
});

it('says under the textbox what is sent away, or what is still to do', () => {
  const provider = { name: 'Gezel', version: null, mode: 'hosted' } as const;
  const model = { id: 'm', label: 'Qwen', local: true, contextWindow: null, isDefault: true };
  const ready = { kind: 'ready', provider, activeRequests: 0 } as const;
  expect(whoAnswers(null)).toBe('');
  expect(whoAnswers({ kind: 'unavailable', reason: 'opt-out' })).toMatch(/^AI is off until/);
  expect(whoAnswers({ ...ready, model: null })).toContain('needs a model');
  expect(whoAnswers({ ...ready, model })).toBe('');
  expect(whoAnswers({ ...ready, model: { ...model, local: false } })).toMatch(
    /^Qwen does not run on this computer\. .* are sent to the company that runs it\.$/,
  );
  expect(whoAnswers({ ...ready, model: { ...model, local: false } }, true)).toMatch(
    /and so is what it looks up in your notebook and in what you browsed\.$/,
  );
});

it('sends a question that waited only to a model here, and about the page it was asked on', () => {
  const question = { address: 'https://a.example/' };
  expect(goesByItself(question, { local: true }, 'https://a.example/')).toBe(true);
  expect(goesByItself(question, { local: true }, 'https://b.example/')).toBe(false);
  expect(goesByItself(question, { local: true }, null)).toBe(false);
  expect(goesByItself(question, { local: false }, 'https://a.example/')).toBe(false);
  expect(goesByItself(question, null, 'https://a.example/')).toBe(false);
  expect(goesByItself({ address: null }, { local: true }, null)).toBe(true);
});

it('writes facts about a page for people', () => {
  expect(readingTime(1150)).toMatch(/^5 min/);
  expect(readingTime(210)).toMatch(/^1 min/);
  expect(languageOf('nl')).not.toBe('');
  expect(visitsOf({ count: 1, firstAt: 0 })).toBe('Your first');
  expect(visitsOf({ count: 3, firstAt: Date.UTC(2026, 5, 15) })).toMatch(/^3, since .*2026/);
});

it('writes sizes and days for people', () => {
  expect([0, 999, 1500, 123_456_789].map(sizeOf)).toEqual([
    '0 bytes',
    '999 bytes',
    '1.5 KB',
    '123 MB',
  ]);
  const now = new Date(2026, 11, 26, 12);
  const at = (day: number, hour: number) => ({
    visitedAt: new Date(2026, 11, day, hour).getTime(),
  });
  const days = byDay([at(26, 1), at(25, 23), at(25, 0), at(20, 5)], now);
  expect(days.map(([, entries]) => entries.length)).toEqual([1, 2, 1]);
  expect(days.slice(0, 2).map(([day]) => day)).toEqual(['Today', 'Yesterday']);
});

it('knows what a place in the notebook stands for', () => {
  const nothing = { kind: null, tag: null, site: null, person: null, folder: null };
  for (const place of ['here', 'all', 'kind:recipe', 'kind:person'])
    expect(queryOf(place)).toEqual(nothing);
  expect(queryOf('kind:post')).toEqual({ ...nothing, kind: 'post' });
  expect(queryOf('site:lamps.example:8080')).toEqual({ ...nothing, site: 'lamps.example:8080' });
  expect(queryOf('tag:to do: read')).toEqual({ ...nothing, tag: 'to do: read' });
  const person = 'x.com/person/foobar';
  expect(queryOf(`person:${person}`)).toEqual({ ...nothing, person });
  expect(queryOf('folder:/1a2b/a b')).toEqual({ ...nothing, folder: '/1a2b/a b' });
});

it('names a folder with those around it', () => {
  const folder = (id: string, depth: number) => ({
    ...{ id, depth, count: 1 },
    name: id.split('/').at(-1) ?? '',
  });
  const tree = [folder('/a', 0), folder('/a/b', 1), folder('/a/b/c', 2), folder('/a/d', 1)];
  const names = labelsOf([...tree, folder('/e', 0)]).map(({ name }) => name);
  expect(names).toEqual(['a', 'a / b', 'a / b / c', 'a / d', 'e']);
});

it('tells people of the same name apart', () => {
  const mara = { id: 'x.com/person/mara', author: 'mara', site: 'x.com', count: 2 };
  expect(labelOf({ ...mara, name: 'Mara Dusk' })).toBe('Mara Dusk (mara), x.com');
  expect(labelOf({ ...mara, name: 'mara' })).toBe('mara, x.com');
  expect(labelOf({ ...mara, name: 'mara', site: null })).toBe('mara');
});

describe('versions', () => {
  const now = new Date(2026, 11, 26, 18, 0);
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();

  it('say when they are from and what changed', () => {
    expect(whenOf(at(26, 9), now)).toMatch(/^Today, /);
    expect(whenOf(at(25, 9), now)).toMatch(/^Yesterday, /);
    expect(whenOf(at(3, 9), now)).toContain('2026');
    expect([countOf(1, 'page'), countOf(2, 'page')]).toEqual(['1 page', '2 pages']);
  });

  it('say how the last check went', () => {
    const watch: PageWatch = {
      address: 'https://a.example/',
      title: 'A',
      every: 24,
      notify: true,
      signedIn: false,
      checkedAt: at(26, 9),
      changedAt: null,
      problem: null,
      checking: false,
    };
    expect(stateOf({ ...watch, checkedAt: Date.now() })).toMatch(/^Checked today, /);
    expect(stateOf(watch)).toMatch(/^Checked .*\. No change so far\.$/);
    expect(stateOf({ ...watch, changedAt: at(3, 9) })).toMatch(/ Changed .*2026.*\.$/);
    expect(stateOf({ ...watch, problem: 'moved' })).toContain('leads to another site');
    expect(stateOf({ ...watch, checkedAt: null })).toBe('Not checked yet.');
    expect(stateOf({ ...watch, checking: true })).toBe('Checking…');
    const signedIn = { ...watch, signedIn: true };
    expect(stateOf(signedIn)).toMatch(/, with your sign-in\. No change so far\.$/);
    expect(stateOf({ ...watch, problem: 'sign-in' })).toContain('without your sign-in');
    expect(stateOf({ ...signedIn, problem: 'sign-in' })).toContain('to sign in again');
  });
});
