import { type Locator, type Page, expect, test } from '@playwright/test';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';
import { type Site, startSite } from './site.ts';

// They share one window and build on each other, so after a failure the rest says nothing.
test.describe.configure({ mode: 'serial' });

let site: Site;
let folder: string;
let gloren: Gloren;
let page: Page;
let toolbox: Locator;

test.beforeAll(async () => {
  site = await startSite();
  folder = await newFolder();
  gloren = await launch(folder);
  toolbox = gloren.ui.getByRole('complementary', { name: 'Toolbox' });
  await gloren.go(`${site.host}/cookies`);
  await gloren.page(`${site.url}/cookies`);
  await gloren.go(`${site.host}/article`);
  page = await gloren.page(`${site.url}/article`);
});
test.afterAll(async () => {
  await gloren?.close();
  site?.close();
  await removeFolder(folder);
});

const section = (name: string) => toolbox.getByRole('region', { name });
const active = async () => {
  const { tabs, activeId } = await gloren.state();
  return tabs.find(({ id }) => id === activeId);
};

test('tells what there is to know about the page and its site', async () => {
  const before = await page.evaluate(() => innerWidth);
  await gloren.ui.getByRole('button', { name: 'Toolbox', exact: true }).click();
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(before - 340);

  const about = section('This page');
  await expect(about).toContainText('About those who keep the light.');
  await expect(about).toContainText('Mara Dusk');
  await expect(about).toContainText('2026');
  await expect(about).toContainText('2 min (421 words)');
  await expect(about).toContainText('Your first');
  await expect(about).toContainText(/Memory\s*[\d.]+ MB/);
  await expect(section('This site')).toContainText('Not encrypted');
  await expect(section('This site')).toContainText('1 cookie');
});

test('has the tools at hand', async () => {
  const about = section('This page');
  await about.getByRole('button', { name: 'Zoom in' }).click();
  await about.getByRole('button', { name: 'Zoom: 110%' }).click();
  await expect.poll(async () => (await active())?.zoom).toBe(1);

  await about.getByRole('button', { name: 'Remember' }).click();
  await expect(about.getByRole('button', { name: 'Remember', pressed: true })).toBeVisible();
  await expect(section('In your notebook')).toContainText('Remembered today');

  await about.getByRole('button', { name: 'Find in page' }).click();
  const find = gloren.ui.getByRole('textbox', { name: 'Find in page' });
  await expect(find).toBeFocused();
  await find.press('Escape');

  // Not the real clipboard, which belongs to whoever runs this.
  await gloren.app.evaluate(({ clipboard }) => {
    Object.assign(clipboard, {
      writeText: (text: string) => Object.assign(globalThis, { copied: text }),
    });
  });
  await about.getByRole('button', { name: 'Copy address' }).click();
  const copied = () => gloren.app.evaluate(() => Reflect.get(globalThis, 'copied'));
  await expect.poll(copied).toBe(`${site.url}/article`);

  await about.getByRole('button', { name: 'Load afresh' }).click();
  await expect.poll(active).toMatchObject({ load: 'idle', title: 'Article' });
});

test('has the tools for developers once the settings say so', async () => {
  const about = section('This page');
  const source = about.getByRole('button', { name: 'View source' });
  const inspect = about.getByRole('button', { name: 'Developer tools' });
  const wanted = gloren.ui.getByRole('checkbox', { name: /developer tools/ });
  await expect(about.getByRole('button', { name: 'Full screen' })).toBeVisible();
  await expect(source).toHaveCount(0);
  await expect(inspect).toHaveCount(0);

  await gloren.go('gloren://settings');
  await expect(wanted).not.toBeChecked();
  await wanted.click();
  await expect(wanted).toBeChecked();
  await gloren.go(`${site.host}/article`);
  await expect(source).toBeVisible();
  await expect(inspect).toBeVisible();

  // What is open already follows as well.
  await gloren.ui.evaluate(() =>
    Reflect.get(window, 'glorenHost').changeSettings({ developerTools: false }),
  );
  await expect(source).toHaveCount(0);
  await expect(inspect).toHaveCount(0);
  await expect.poll(active).toMatchObject({ load: 'idle', title: 'Article' });
  page = await gloren.page(`${site.url}/article`);
});

test('changes what the site may do, and deletes what it keeps', async () => {
  const about = section('This site');
  await about.getByText('What it may do').click();
  await about.getByRole('combobox', { name: 'Notifications' }).selectOption('Allow');
  await expect(about).toContainText('1 decided');
  await expect.poll(() => page.evaluate(() => Notification.permission)).toBe('granted');
  await about.getByRole('combobox', { name: 'Notifications' }).selectOption('Ask');
  await expect(about).toContainText('Asks first');

  await gloren.app.evaluate(({ dialog }) => {
    Object.assign(dialog, { showMessageBox: async () => ({ response: 0 }) });
  });
  await about.getByRole('button', { name: 'Delete its data…' }).click();
  await expect(about).toContainText('0 cookies');
});

test('has a textbox for AI, and nothing of it runs before the first question', async () => {
  const status = () => gloren.ui.evaluate(() => Reflect.get(window, 'glorenAi').status());
  expect(await status()).toEqual({ kind: 'unavailable', reason: 'opt-out' });
  await expect(toolbox).toContainText('AI is off until you ask something.');
  const question = toolbox.getByRole('textbox', { name: 'Ask AI about this page…' });
  await question.fill('Who keeps the light?');
  expect(await status()).toEqual({ kind: 'unavailable', reason: 'opt-out' });
  await question.press('Enter');

  // What was under the textbox makes room for the chat, where the question waits for a model.
  await expect(toolbox.getByRole('heading', { name: 'Chat' })).toBeVisible();
  await expect(section('This page')).toBeHidden();
  await expect(question).toHaveValue('');
  await expect(toolbox).toContainText('Who keeps the light?');
  await expect(toolbox).toContainText('Your question waits here');
  await expect(toolbox.getByRole('checkbox', { name: 'Use AI features' })).toBeChecked();
  await expect.poll(async () => (await status()).kind, { timeout: 40_000 }).toBe('ready');

  // The list of models closes by every way out that a person may try.
  const add = toolbox.getByRole('button', { name: 'Add model…' });
  const dialog = gloren.ui.getByRole('dialog', { name: 'Add a model' });
  const waysOut = [
    async () => {
      const { x = 0, y = 0 } = (await dialog.boundingBox()) ?? {};
      await gloren.ui.mouse.click(x - 20, y + 20);
    },
    () => gloren.ui.keyboard.press('Escape'),
    () => dialog.getByRole('button', { name: 'Close', exact: true }).click(),
    () => dialog.getByRole('button', { name: 'Done' }).click(),
  ];
  for (const leave of waysOut) {
    await add.click();
    await expect(dialog).toBeVisible();
    // A click in it is not a click beside it.
    await dialog.getByRole('heading', { name: 'Add a model' }).click();
    await expect(dialog).toBeVisible();
    await leave();
    await expect(dialog).toBeHidden();
  }
  // And then the page takes clicks again.
  await expect
    .poll(() =>
      gloren.app.evaluate(({ BaseWindow }) => {
        const top = BaseWindow.getAllWindows()[0]?.contentView.children.at(-1);
        return Reflect.get(top ?? {}, 'webContents')?.getURL();
      }),
    )
    .toBe(`${site.url}/article`);

  await toolbox.getByRole('button', { name: 'Back to the toolbox' }).click();
  await expect(section('This page')).toBeVisible();
  await expect(toolbox).not.toContainText('Who keeps the light?');
  await toolbox.getByRole('button', { name: 'Show chat' }).click();
  await expect(toolbox).toContainText('Who keeps the light?');
  await toolbox.getByRole('button', { name: 'New chat' }).click();
  await expect(toolbox).not.toContainText('Who keeps the light?');

  await toolbox.getByRole('button', { name: 'AI models and settings' }).click();
  await expect(toolbox.getByRole('heading', { name: 'AI', exact: true })).toBeVisible();
  await toolbox.getByRole('checkbox', { name: 'Use AI features' }).uncheck();
  await toolbox.getByRole('button', { name: 'Back to the toolbox' }).click();
  await expect(toolbox).toContainText('AI is off until you ask something.');
});

test('hands the AI the part of a page that is there to be read, piece by piece', async () => {
  const read = (offset: number, length: number) =>
    gloren.ui.evaluate(([from, size]) => Reflect.get(window, 'glorenHost').readPage(from, size), [
      offset,
      length,
    ] as const);
  const first = await read(0, 100);
  expect(first).toMatchObject({ title: 'Article', url: `${site.url}/article`, nextOffset: 100 });
  expect(first.text).toMatch(/^Lighthouses/);
  const whole = await read(0, 50_000);
  expect(whole.nextOffset).toBeNull();
  expect(whole.text).not.toContain('Menu of the site');

  await gloren.go('gloren://settings');
  await expect(read(0, 100)).rejects.toThrow('No web page is open');
  await expect(toolbox).toContainText('Open a page');
});

test('a private window has the tools, and neither AI nor a history', async () => {
  const known = new Set(gloren.app.windows());
  await section('Gloren').getByRole('button', { name: 'Private window' }).click();
  const isNew = (one: Page) => !known.has(one) && one.url().startsWith('app://gloren/index');
  await expect.poll(() => gloren.app.windows().some(isNew)).toBe(true);
  const hidden = gloren.app.windows().find(isNew) as Page;
  const address = hidden.getByRole('combobox', { name: 'Address and search' });
  await address.fill(`${site.host}/article`);
  await address.press('Enter');
  // It is open here as well, because it was in the last window.
  const tools = hidden.getByRole('complementary', { name: 'Toolbox' });
  await expect(tools).toContainText('Mara Dusk');
  await expect(tools).not.toContainText('Visits');
  await expect(tools.getByRole('textbox')).toHaveCount(0);
  await expect(tools.getByRole('button', { name: /AI/ })).toHaveCount(0);
  await expect(tools.getByRole('button', { name: 'History' })).toHaveCount(0);
  await expect(tools.getByRole('button', { name: 'Remember' })).toHaveCount(0);
  // Neither in the toolbox nor above it.
  await expect(hidden.getByRole('button', { name: 'Notebook' })).toHaveCount(0);
});
