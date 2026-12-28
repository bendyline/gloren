import { type Locator, expect, test } from '@playwright/test';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';
import { type Site, startSite } from './site.ts';

// They share one window and build on each other, so after a failure the rest says nothing.
test.describe.configure({ mode: 'serial' });

let site: Site;
let folder: string;
let gloren: Gloren;

test.beforeAll(async () => {
  site = await startSite();
  folder = await newFolder();
  gloren = await launch(folder);
});
test.afterAll(async () => {
  await gloren?.close();
  site?.close();
  await removeFolder(folder);
});

const active = async () => {
  const { tabs, activeId } = await gloren.state();
  return tabs.find(({ id }) => id === activeId);
};
const button = (name: string | RegExp) => gloren.ui.getByRole('button', { name });

test('starts with a new tab, ready to type in', async () => {
  const address = gloren.ui.getByRole('combobox', { name: 'Address and search' });
  await expect(address).toBeFocused();
  await expect(address).toHaveValue('');
  await expect(gloren.ui.getByRole('tab')).toHaveText('New tab');
});

test('opens a page from the address bar, with its title and icon', async () => {
  await gloren.go(site.host);
  await gloren.page(`${site.url}/`);
  await expect(gloren.ui.getByRole('tab', { name: 'Home' })).toBeVisible();
  await expect(gloren.ui.getByRole('tab').locator('img')).toHaveAttribute(
    'src',
    /^data:image\/png/,
  );
  await expect.poll(active).toMatchObject({ load: 'idle', security: 'insecure', problem: null });
  await expect(button('Site information, not secure')).toBeVisible();
});

test('goes back and forward, as far as the new tab it started from', async () => {
  const page = await gloren.page(`${site.url}/`);
  await page.click('#next');
  await gloren.page(`${site.url}/next`);
  await button('Back').click();
  await expect.poll(async () => (await active())?.title).toBe('Home');
  await button('Back').click();
  await expect.poll(async () => (await active())?.internal).toBe('newtab');
  await expect(button('Back')).toBeDisabled();
  await button('Forward').click();
  await expect.poll(async () => (await active())?.title).toBe('Home');
  await button('Forward').click();
  await expect.poll(async () => (await active())?.title).toBe('Next');
  await expect(button('Forward')).toBeDisabled();
});

test('goes home by the logo, and back to the page from there', async () => {
  await button('Gloren home').click();
  await expect.poll(active).toMatchObject({ internal: 'newtab', canGoBack: true });
  await expect(gloren.ui.getByRole('combobox', { name: 'Address and search' })).toBeFocused();
  await expect(gloren.ui.getByRole('tab')).toHaveCount(1);
  await button('Back').click();
  await expect.poll(active).toMatchObject({ title: 'Next', internal: null });
});

test('shows how a load goes on, and stops it', async () => {
  await gloren.go(`${site.host}/slow`);
  const progress = gloren.ui.getByRole('progressbar', { name: 'Page load' });
  await expect(progress).toHaveAttribute('data-load', 'waiting');
  // The address shows at once, because the person typed it.
  expect(await active()).toMatchObject({ url: `${site.url}/slow` });
  await button('Stop loading').click();
  await expect.poll(active).toMatchObject({ load: 'idle', url: `${site.url}/next` });
  await gloren.go(`${site.host}/slow`);
  await expect.poll(active, { timeout: 8000 }).toMatchObject({ title: 'Slow', load: 'idle' });
});

test('finds text in the page', async () => {
  await gloren.go(`${site.host}/next`);
  await gloren.page(`${site.url}/next`);
  await gloren.app.evaluate(({ Menu }) => {
    const items = Menu.getApplicationMenu()?.items.flatMap(({ submenu }) => submenu?.items ?? []);
    items?.find(({ label }) => label === 'Find in page…')?.click();
  });
  const field = gloren.ui.getByRole('textbox', { name: 'Find in page' });
  await expect(field).toBeFocused();
  await field.fill('needle');
  const count = gloren.ui.locator('.gl-find-count');
  await expect(count).toHaveText('1 of 3');
  await field.press('Enter');
  await expect(count).toHaveText('2 of 3');
  await field.press('Shift+Enter');
  await expect(count).toHaveText('1 of 3');
  await field.fill('nowhere');
  await expect(count).toHaveText('Not found');
  await field.press('Escape');
  await expect(field).toBeHidden();
});

test('keeps bookmarks and history, and suggests from them', async () => {
  await button('Remember this page').click();
  await expect(button('In your notebook')).toBeVisible();
  await expect(gloren.ui.getByRole('region', { name: 'In your notebook' })).toBeVisible();

  const address = gloren.ui.getByRole('combobox', { name: 'Address and search' });
  await address.click();
  await address.fill('home');
  const choices = gloren.ui.getByRole('option');
  await expect(choices).toHaveText([/home.*Search with DuckDuckGo/, /Home.*127/]);
  await address.press('ArrowDown');
  await address.press('Enter');
  await expect.poll(async () => (await active())?.title).toBe('Home');

  await gloren.go('gloren://history');
  await expect(gloren.ui.getByRole('heading', { name: 'History' })).toBeVisible();
  const rows = gloren.ui.getByRole('listitem');
  await expect(rows.filter({ hasText: 'Slow' })).toHaveCount(1);
  await rows.filter({ hasText: 'Slow' }).getByRole('button', { name: 'Forget' }).click();
  await expect(rows.filter({ hasText: 'Slow' })).toHaveCount(0);
  await button('Back').click();
  await expect.poll(async () => (await active())?.title).toBe('Home');

  await gloren.go('gloren://bookmarks');
  await expect(rows.filter({ hasText: 'Next' })).toHaveCount(1);
});

test('says why a page does not load', async () => {
  await gloren.go('127.0.0.1:1');
  await expect(gloren.ui.getByRole('heading')).toHaveText(/did not load|refused/);
  await expect(
    gloren.ui.getByRole('button', { name: 'Site information', exact: true }),
  ).toBeVisible();
  await gloren.go('C:\\Users\\me\\private.txt');
  await expect(gloren.ui.getByRole('heading')).toHaveText(/does not open this kind/);
  await gloren.go(site.host);
  await expect.poll(active).toMatchObject({ title: 'Home', problem: null });
});

test('opens, moves, closes and reopens tabs', async () => {
  const titles = async () => (await gloren.state()).tabs.map(({ title }) => title);
  const page = await gloren.page(`${site.url}/`);
  await page.click('#blank');
  await expect.poll(titles).toEqual(['Home', 'Next']);
  expect(await active()).toMatchObject({ title: 'Next' });

  await gloren.ui.getByRole('button', { name: 'New tab', exact: true }).click();
  await gloren.go(`${site.host}/article`);
  await expect.poll(titles).toEqual(['Home', 'Next', 'Article']);
  const tabs = gloren.ui.getByRole('tab');
  await tabs.nth(2).dragTo(tabs.nth(0));
  await expect.poll(titles).toEqual(['Article', 'Home', 'Next']);

  await button('Close Article').click();
  await expect.poll(titles).toEqual(['Home', 'Next']);
  await gloren.press('T', ['shift']);
  await expect.poll(titles).toEqual(['Article', 'Home', 'Next']);
  await expect.poll(active).toMatchObject({ title: 'Article', load: 'idle', canGoBack: false });
});

test('has the tabs at the left, the address in the title bar, and the page in what is left', async () => {
  const box = async (locator: Locator) => {
    const found = await locator.boundingBox();
    if (!found) throw new Error('It is not there');
    return found;
  };
  /** Where main put the page that shows, next to where the interface left room for it. */
  const places = async () => ({
    page: await gloren.app.evaluate(({ BaseWindow }) => {
      const views = BaseWindow.getAllWindows()[0]?.contentView.children ?? [];
      const page = views.find(
        (view) => view.getVisible() && Reflect.get(view, 'webContents').getURL().startsWith('http'),
      );
      return page?.getBounds();
    }),
    stage: await box(gloren.ui.locator('.gl-stage')),
  });
  await expect(async () => {
    const { page, stage } = await places();
    expect(page).toEqual(stage);
  }).toPass();

  const [address, menu, pane, tabs] = await Promise.all([
    box(gloren.ui.getByRole('combobox', { name: 'Address and search' })),
    box(button('Menu')),
    box(gloren.ui.getByRole('navigation', { name: 'Tabs' })),
    gloren.ui
      .getByRole('tab')
      .all()
      .then((all) => Promise.all(all.map(box))),
  ]);
  const { stage } = await places();
  expect(address.y + address.height).toBeLessThanOrEqual(44);
  // The address stands above the page, and the steps through it above the tabs.
  expect((await box(gloren.ui.locator('.gl-address'))).x).toBe(stage.x);
  expect(pane).toMatchObject({ x: 0, y: 44 });
  // The stage stands free of all that is around it, and of the edges of the window.
  const size = await gloren.ui.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  expect(stage.x).toBe(pane.width + 8);
  expect(stage.y).toBeGreaterThan(44);
  expect(size.width - stage.x - stage.width).toBe(8);
  expect(size.height - stage.y - stage.height).toBe(8);
  expect(new Set(tabs.map(({ x }) => x)).size).toBe(1);
  expect(tabs.map(({ y }) => y)).toEqual(tabs.map(({ y }) => y).toSorted((a, b) => a - b));
  // Windows draws three buttons of 46 pixels at the end of the title bar.
  if (process.platform === 'win32') {
    const { width } = await box(gloren.ui.locator('.gl-titlebar'));
    expect(menu.x + menu.width).toBeLessThan(width - 138);
  }

  // The arrow keys go up and down.
  await gloren.ui.getByRole('tab', { name: 'Article' }).focus();
  await gloren.ui.keyboard.press('ArrowDown');
  await expect(gloren.ui.getByRole('tab', { name: 'Home' })).toBeFocused();
});

test('a narrow window shows only the icons of the tabs', async () => {
  const resize = (width: number) =>
    gloren.app.evaluate(
      ({ BaseWindow }, wanted) => BaseWindow.getAllWindows()[0]?.setSize(wanted, 860),
      width,
    );
  const title = gloren.ui.getByRole('tab', { name: 'Home' }).getByText('Home');
  await resize(620);
  await expect(title).toBeHidden();
  await expect(gloren.ui.getByRole('button', { name: 'New tab', exact: true })).toBeVisible();
  await resize(1280);
  await expect(title).toBeVisible();
});

test('the menu opens below its button, also at the edge of the screen', async () => {
  // The system draws the menu. Where it does not fit, it ends at the place where it was to start.
  await gloren.app.evaluate(({ Menu }) => {
    Menu.prototype.popup = (options) => void Reflect.set(globalThis, 'menuStart', options?.x);
  });
  for (const side of ['left', 'right'] as const) {
    await gloren.app.evaluate(({ BaseWindow, screen }, side) => {
      const { x, y, width } = screen.getPrimaryDisplay().workArea;
      const start = side === 'left' ? x : x + width - 640;
      BaseWindow.getAllWindows()[0]?.setBounds({ x: start, y, width: 640, height: 600 });
    }, side);
    await expect.poll(() => gloren.ui.evaluate(() => innerWidth)).toBeLessThanOrEqual(640);
    await button('Menu').click();
    const { x, width } = (await button('Menu').boundingBox()) ?? { x: 0, width: 0 };
    await expect
      .poll(() => gloren.app.evaluate(() => Reflect.get(globalThis, 'menuStart')))
      .toBe(Math.round(side === 'left' ? x : x + width));
  }
  await gloren.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.setSize(1280, 860));
});

test('opens the downloads once, however often it is asked', async () => {
  const open = gloren.ui.getByRole('button', { name: 'Downloads', exact: true });
  await open.click();
  await gloren.ui.getByRole('tab', { name: 'Home' }).click();
  await open.click();
  await expect(gloren.ui.getByRole('tab', { name: 'Downloads' })).toHaveCount(1);
  expect(await active()).toMatchObject({ internal: 'downloads' });
  await gloren.ui.getByRole('button', { name: 'Close Downloads' }).click();
  await gloren.ui.getByRole('tab', { name: 'Article' }).click();
});

test('zooms', async () => {
  const zoom = (label: string) =>
    gloren.app.evaluate(({ Menu }, wanted) => {
      const items = Menu.getApplicationMenu()?.items.flatMap(({ submenu }) => submenu?.items ?? []);
      items?.find((item) => item.label === wanted)?.click();
    }, label);
  await zoom('Zoom in');
  await expect(gloren.ui.locator('.gl-zoom')).toHaveText('110%');
  await expect(gloren.ui.locator('.gl-zoom')).toHaveAttribute('title', /(Ctrl|Cmd)\+0 resets it/);
  await zoom('Actual size');
  await expect(gloren.ui.locator('.gl-zoom')).toHaveCount(0);
});
