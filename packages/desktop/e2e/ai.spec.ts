import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChangesLookup, EntryLookup, PageLookup } from '@bendyline/gloren';
import { type Locator, type Page, expect, test } from '@playwright/test';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';
import { type Site, page as html, startSite } from './site.ts';

// What AI may look up, on pages with a rule that Gloren ships. No model runs here.

test.describe.configure({ mode: 'parallel' });

let site: Site;
let folder: string;
let gloren: Gloren;
let toolbox: Locator;

const RULE = join(import.meta.dirname, '../../site-data/src/sites/greenhouse.io.json');
const board = (...titles: string[]) =>
  html(
    'Jobs at Lamps',
    `<main><h1>Open Roles</h1><table>${titles
      .map(
        (title) => `<tr class="job-post"><td><a href="/lamps/jobs/${title.length}">
          <p class="body">${title}</p><p class="body body--metadata">Seattle</p></a></td></tr>`,
      )
      .join('')}</table></main>`,
  );

test.beforeEach(async () => {
  site = await startSite();
  folder = await newFolder();
  const file = JSON.parse(readFileSync(RULE, 'utf8'));
  const own = join(folder, 'site.json');
  const entries = { ...file.entries, examples: [] };
  await writeFile(own, JSON.stringify({ ...file, hosts: [site.host], entries }));
  gloren = await launch(folder, [], { GLOREN_SITE_DATA: own });
  toolbox = gloren.ui.getByRole('complementary', { name: 'Toolbox' });
  await gloren.ui.evaluate(() =>
    Reflect.get(window, 'glorenHost').changeSettings({ keepVersions: true }),
  );
  site.set('/lamps', board('Keeper', 'Cook'));
  await gloren.go(`${site.host}/lamps`);
  await gloren.page(`${site.url}/lamps`);
  await expect.poll(async () => (await kept()).length, { timeout: 20_000 }).toBe(2);
});
test.afterEach(async () => {
  await gloren.close();
  site.close();
  await removeFolder(folder);
});

const kept = () =>
  gloren.ui.evaluate(() =>
    Reflect.get(window, 'glorenHost').getEntries({ search: '', kind: null, before: null }),
  );
const EVERYWHERE: ChangesLookup = { page: null, since: null, until: null, skip: 0 };
const find = (query: Partial<EntryLookup> = {}, ui = gloren.ui) =>
  ui.evaluate((asked) => Reflect.get(window, 'glorenHost').findEntriesForAi(asked), {
    ...EVERYWHERE,
    words: '',
    author: null,
    to: null,
    kind: null,
    gone: null,
    ...query,
  });
const search = (words: string, query: Partial<PageLookup> = {}, ui = gloren.ui) =>
  ui.evaluate((asked) => Reflect.get(window, 'glorenHost').searchPagesForAi(asked), {
    ...EVERYWHERE,
    words,
    ...query,
  });
const changes = () =>
  gloren.ui.evaluate(
    (asked) => Reflect.get(window, 'glorenHost').findChangesForAi(asked),
    EVERYWHERE,
  );

/** Answer the questions of the system's own dialogs, and note them. */
const answerQuestions = (...answers: ('yes' | 'no')[]) =>
  gloren.app.evaluate(({ dialog }, given) => {
    const asked: string[] = [];
    Reflect.set(globalThis, 'asked', asked);
    const showMessageBox = async (_window: unknown, { message }: { message: string }) => {
      asked.push(message);
      return { response: given.shift() === 'yes' ? 0 : 1 };
    };
    Object.assign(dialog, { showMessageBox });
  }, answers);
const asked = () => gloren.app.evaluate(() => Reflect.get(globalThis, 'asked') as string[]);
const BROWSED = 'May AI look through your notebook and what you browsed?';
const CLOUD = 'May models that do not run on this computer look through it, too?';

test('AI looks through what was browsed after a yes, and models elsewhere after another', async () => {
  // The page in front needs none: the person asks about it.
  const read = await gloren.ui.evaluate(() => Reflect.get(window, 'glorenHost').readPage(0, 5_000));
  expect(read.text).toContain('Open Roles');
  expect(read.list).toMatchObject({
    kind: 'job',
    entries: [{ title: 'Keeper', place: 'Seattle' }, { title: 'Cook' }],
  });
  expect(await find()).toEqual({ kind: 'refused', missing: 'browsed' });
  expect(await changes()).toEqual({ kind: 'refused', missing: 'browsed' });
  expect(await search('keeper')).toEqual({ kind: 'refused', missing: 'browsed' });

  site.set('/lamps', board('Keeper', 'Lighter'));
  await gloren.ui.getByRole('button', { name: 'Reload' }).click();
  await expect.poll(async () => (await kept()).length, { timeout: 20_000 }).toBe(3);

  await answerQuestions('no', 'yes', 'yes');
  await gloren.go('gloren://settings');
  const browsed = gloren.ui.getByRole('checkbox', {
    name: 'AI may look through your notebook and what you browsed',
  });
  const cloud = gloren.ui.getByRole('checkbox', {
    name: 'Cloud models may, too',
  });
  await expect(browsed).not.toBeChecked();
  await expect(cloud).toBeDisabled();
  await browsed.click();
  await expect.poll(asked).toEqual([BROWSED]);
  await expect(browsed).not.toBeChecked();
  expect(await find()).toMatchObject({ missing: 'browsed' });

  // No model is there, so nothing says that it would stay on this computer.
  await browsed.click();
  await expect(browsed).toBeChecked();
  await expect(cloud).not.toBeChecked();
  expect(await find()).toEqual({ kind: 'refused', missing: 'cloud' });
  await cloud.click();
  await expect(cloud).toBeChecked();
  expect(await asked()).toEqual([BROWSED, BROWSED, CLOUD]);

  expect(await find({ gone: false })).toMatchObject({ kind: 'found', total: 2, keeping: true });
  expect(await find({ gone: true })).toMatchObject({ entries: [{ fields: { title: 'Cook' } }] });
  expect(await find({ page: 'https://other.example/' })).toMatchObject({ total: 0 });
  expect(await changes()).toMatchObject({
    total: 1,
    pages: 1,
    changes: [
      { address: `${site.url}/lamps`, counts: { kind: 'job', added: 1, removed: 1, changed: 0 } },
    ],
  });

  const address = `${site.url}/lamps`;
  expect(await search('lighter')).toMatchObject({
    kind: 'found',
    keeping: true,
    pages: 1,
    found: [{ address, title: 'Jobs at Lamps', texts: [{ goneAt: null, source: 'visit' }] }],
  });
  const { found } = await search('Where was the cook?');
  expect(found).toMatchObject([{ address, texts: [{ headings: ['Open Roles'] }] }]);
  expect(found[0].texts[0].text).toContain('Cook');
  expect(found[0].texts[0].goneAt).toBeGreaterThan(found[0].texts[0].seenAt);

  const known = new Set(gloren.app.windows());
  await gloren.ui.evaluate(() => Reflect.get(window, 'glorenHost').run('new-private-window'));
  const isNew = (one: Page) => !known.has(one) && one.url().startsWith('app://gloren/index');
  await expect.poll(() => gloren.app.windows().some(isNew)).toBe(true);
  const hidden = gloren.app.windows().find(isNew) as Page;
  await expect(find({}, hidden)).rejects.toThrow('A private window has no AI.');
  await expect(search('keeper', {}, hidden)).rejects.toThrow('A private window has no AI.');

  // Taking back needs no question, and takes the second back as well.
  await browsed.click();
  await expect(browsed).not.toBeChecked();
  await expect(cloud).not.toBeChecked();
  expect(await asked()).toHaveLength(3);
  expect(await find()).toEqual({ kind: 'refused', missing: 'browsed' });
});

test('finds a page again after a restart, and not after it was forgotten', async () => {
  const allow = () =>
    gloren.ui.evaluate(async () => {
      const host = Reflect.get(window, 'glorenHost');
      await host.allowAi('browsed', true);
      await host.allowAi('cloud', true);
    });
  const addresses = async (words: string) =>
    (await search(words)).found.map(({ address }: { address: string }) => address);
  await answerQuestions('yes', 'yes');
  await allow();
  site.set(
    '/harbor',
    html('Harbor', '<main><p>A zanzibarnightingale sang at the pier.</p></main>'),
  );
  await gloren.go(`${site.host}/harbor`);
  const harbor = `${site.url}/harbor`;
  await expect.poll(() => addresses('zanzibarnightingale'), { timeout: 20_000 }).toEqual([harbor]);

  await gloren.close();
  gloren = await launch(folder);
  await expect.poll(() => addresses('zanzibarnightingale')).toEqual([harbor]);
  await expect.poll(() => addresses('keeper')).toEqual([`${site.url}/lamps`]);

  await gloren.ui.evaluate((url) => Reflect.get(window, 'glorenHost').removeHistory(url), harbor);
  expect(await addresses('zanzibarnightingale')).toEqual([]);
  expect(await addresses('keeper')).toHaveLength(1);
  await gloren.ui.evaluate(() => Reflect.get(window, 'glorenHost').clearData(['history']));
  expect(await search('keeper')).toMatchObject({ found: [], pages: 0, waiting: 0 });

  // Nor is it in the file any more.
  await gloren.close();
  for (const name of ['search.sqlite', 'versions.sqlite']) {
    const content = readFileSync(
      join(folder, 'data', 'profiles', 'default', 'pages', name),
    ).toString('latin1');
    expect(content).not.toContain('anzibarnightingale');
    expect(content).not.toContain('keeper');
  }
  gloren = await launch(folder);
});

/**
 * Stand in for a model, behind the door that the interface knows. It looks for all jobs and
 * repeats what it was told. What it looks up is real.
 */
const standIn = (local: boolean) =>
  gloren.app.evaluate(({ ipcMain, webContents }, local) => {
    interface Turn {
      readonly history: readonly { readonly role: string }[];
      readonly input: string;
    }
    const status = {
      kind: 'ready',
      provider: { name: 'Gezel', version: null, mode: 'hosted' },
      model: { id: 'm', label: 'Dusk', local, contextWindow: null, isDefault: true },
      activeRequests: 0,
    };
    const turns: Turn[] = [];
    Reflect.set(globalThis, 'turns', turns);
    let answer: (text: string) => void = () => {};
    const serve = (name: string, handler: Parameters<typeof ipcMain.handle>[1]) => {
      ipcMain.removeHandler(`gezel-ai:${name}`);
      ipcMain.handle(`gezel-ai:${name}`, handler);
    };
    serve('status', () => status);
    serve('turn:tool-result', (_event, _turn, _call, result) => answer(result.text));
    serve('turn:start', ({ sender }, requestId: string, request: Turn) => {
      turns.push(request);
      const send = (event: unknown) => sender.send('gezel-ai:turn:event', { requestId, event });
      const call = { callId: 'c', name: 'find_entries', arguments: { kind: 'job' }, ordinal: 1 };
      const room = { budgetCharacters: 4_000, contextWindow: 8_000 };
      answer = (text) => {
        const isError = text.startsWith('Nothing was looked up');
        send({
          kind: 'tool-finished',
          callId: 'c',
          name: call.name,
          isError,
          durationMs: 1,
          truncated: false,
        });
        const said = isError ? 'I may not look.' : `I was told: ${text}`;
        send({ kind: 'delta', text: said });
        const append = [
          { role: 'user', content: request.input },
          { role: 'assistant', content: said },
        ];
        const completion = { text: said, model: 'm', finishReason: 'stop', usage: null };
        send({ kind: 'done', completion: { ...completion, append, complete: true } });
      };
      sender.send('gezel-ai:turn:tool-call', { requestId, call: { ...call, ...room } });
    });
    for (const contents of webContents.getAllWebContents()) {
      contents.send('gezel-ai:status:event', status);
    }
  }, local);
const turns = () =>
  gloren.app.evaluate(() =>
    (Reflect.get(globalThis, 'turns') as { input: string; history: readonly unknown[] }[]).map(
      ({ input, history }) => [input, history.length],
    ),
  );

test('asks for a yes where it is missing, and keeps a chat with it from a model elsewhere', async () => {
  await answerQuestions('no', 'yes', 'yes');
  await standIn(true);
  await gloren.ui.getByRole('button', { name: 'Toolbox', exact: true }).click();
  await expect(toolbox).toContainText('Dusk answers, on this computer.');
  const ask = async (text: string) => {
    const box = toolbox.getByRole('textbox', { name: 'Ask AI about this page…' });
    await box.fill(text);
    await box.press('Enter');
  };
  const allow = toolbox.getByRole('button', { name: 'Allow it and ask again…' });

  await ask('Which jobs?');
  await expect(toolbox).toContainText('I may not look.');
  await expect(toolbox).toContainText('AI may not look through your notebook and what you browsed');
  await allow.click();
  await expect.poll(asked).toEqual([BROWSED]);
  await expect(allow).toBeVisible();
  expect(await turns()).toEqual([['Which jobs?', 0]]);

  // The app knows no model that runs here, and does not take the word of the interface for it.
  await allow.click();
  await expect(toolbox).toContainText('It needs a yes of its own');
  await allow.click();
  await expect(toolbox).toContainText('I was told: 2 in all. These are all.');
  await expect(toolbox).toContainText('- Keeper');
  await expect(allow).toBeHidden();
  expect(await asked()).toEqual([BROWSED, BROWSED, CLOUD]);
  // The answers that could not be given are gone.
  expect((await turns()).at(-1)).toEqual(['Which jobs?', 0]);
  await ask('And now?');
  await expect.poll(turns).toContainEqual(['And now?', 2]);

  await standIn(false);
  await expect(toolbox).toContainText(
    'and so is what it looks up in your notebook and in what you browsed.',
  );
  await ask('And here?');
  await expect.poll(turns).toEqual([['And here?', 4]]);

  await gloren.ui.evaluate(() => Reflect.get(window, 'glorenHost').allowAi('cloud', false));
  await expect(toolbox).toContainText('Your next question begins a new chat.');
  await expect(toolbox).toContainText('I was told: 2 in all.');
  await ask('And without?');
  await expect.poll(turns).toEqual([
    ['And here?', 4],
    ['And without?', 0],
  ]);
  await expect(toolbox).toContainText('I may not look.');
  await expect(toolbox).not.toContainText('I was told');
  await expect(toolbox).not.toContainText('Your next question begins a new chat.');
});
