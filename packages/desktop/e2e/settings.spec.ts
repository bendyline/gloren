import { join } from 'node:path';
import { type Locator, type Page, expect, test } from '@playwright/test';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';

test.describe.configure({ mode: 'parallel' });

let folder: string;
let gloren: Gloren;
let toolbox: Locator;

test.beforeEach(async () => {
  folder = await newFolder();
  const standIn = join(import.meta.dirname, 'stand-in-ai.mjs');
  gloren = await launch(folder, [], { GLOREN_AI: standIn });
  toolbox = gloren.ui.getByRole('complementary', { name: 'Toolbox' });
});
test.afterEach(async () => {
  await gloren.close();
  await removeFolder(folder);
});

const tabs = (ui: Page = gloren.ui) =>
  ui.getByRole('tablist', { name: 'Settings', exact: true }).getByRole('tab');
const tab = (name: string) => tabs().and(gloren.ui.getByRole('tab', { name, exact: true }));
const shown = () => gloren.ui.getByRole('tabpanel');

test('has a tab for each part, and stays on the one that was chosen', async () => {
  const { ui } = gloren;
  await gloren.go('gloren://settings');
  const names = ['General', 'AI', 'Prompts', 'Notebook', 'Versions', 'Privacy'];
  await expect(tabs()).toHaveText(names);
  await expect(tab('General')).toHaveAttribute('aria-selected', 'true');
  await expect(shown().getByRole('combobox', { name: 'Search with' })).toBeVisible();

  await tab('General').focus();
  await ui.keyboard.press('ArrowLeft');
  await expect(tab('Privacy')).toBeFocused();
  await expect(shown()).toContainText('Delete browsing data');
  await ui.keyboard.press('Home');
  await ui.keyboard.press('ArrowRight');
  await expect(tab('AI')).toBeFocused();
  await expect(shown()).toHaveAccessibleName('AI');

  await gloren.go('gloren://downloads');
  await expect(ui.getByRole('heading', { name: 'Downloads' })).toBeVisible();
  await gloren.go('gloren://settings');
  await expect(tab('AI')).toHaveAttribute('aria-selected', 'true');
});

/** The tools that came with each question. */
const offered = () =>
  gloren.app.evaluate(() =>
    (Reflect.get(globalThis, 'aiTurns') as { tools: { name: string }[] }[]).map(({ tools }) =>
      tools.map(({ name }) => name),
    ),
  );

test('changes the model and adds knowledge, and the next question has both', async () => {
  const { ui } = gloren;
  await ui.getByRole('button', { name: 'Toolbox', exact: true }).click();
  const ask = async (text: string) => {
    const box = toolbox.getByRole('textbox', { name: 'Ask AI…' });
    await box.fill(text);
    await box.press('Enter');
    await expect(toolbox.getByText('So it is.').last()).toBeVisible();
  };
  await ask('Is it dark?');
  await expect.poll(async () => (await offered()).length).toBe(1);
  expect((await offered())[0]).not.toContain('search_references');

  // The toolbox has the models at hand, and leads to the rest.
  await toolbox.getByRole('button', { name: 'AI models and settings' }).click();
  await toolbox.getByRole('button', { name: 'Knowledge and more in Settings' }).click();
  await expect(tab('AI')).toHaveAttribute('aria-selected', 'true');
  await toolbox.getByRole('button', { name: 'Back to the toolbox' }).click();

  const far = shown().getByRole('listitem').filter({ hasText: 'Far Cloud' });
  await far.getByRole('button', { name: 'Use Far Cloud' }).click();
  await expect(far).toContainText('In use');
  await expect(toolbox).toContainText('Far Cloud does not run on this computer.');

  await shown().getByRole('button', { name: 'Add catalog…' }).click();
  const dialog = ui.getByRole('dialog', { name: 'Add knowledge catalog' });
  await dialog.getByRole('button', { name: 'Download Lamps of the world' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
  await expect(shown()).toContainText(/Lamps of the world\s*In use/);

  await toolbox.getByRole('button', { name: 'Show chat' }).click();
  await ask('And now?');
  await expect.poll(async () => (await offered()).length).toBe(2);
  expect((await offered())[1]).toContain('search_references');
});

test('has nothing about AI in a private window', async () => {
  const known = new Set(gloren.app.windows());
  await gloren.ui.evaluate(() => Reflect.get(window, 'glorenHost').run('new-private-window'));
  const isNew = (one: Page) => !known.has(one) && one.url().startsWith('app://gloren/index');
  await expect.poll(() => gloren.app.windows().some(isNew)).toBe(true);
  const hidden = gloren.app.windows().find(isNew) as Page;
  const address = hidden.getByRole('combobox', { name: 'Address and search' });
  await address.fill('gloren://settings');
  await address.press('Enter');
  await expect(tabs(hidden)).toHaveText(['General', 'Notebook', 'Versions', 'Privacy']);
});
