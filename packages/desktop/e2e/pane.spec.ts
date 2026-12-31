import { type Locator, type Page, expect, test } from '@playwright/test';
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
  await gloren.go(`${site.host}/article`);
  await gloren.page(`${site.url}/article`);
});
test.afterAll(async () => {
  await gloren?.close();
  site?.close();
  await removeFolder(folder);
});

const box = async (locator: Locator) => {
  const found = await locator.boundingBox();
  if (!found) throw new Error('It is not there');
  return found;
};
const edge = () => gloren.ui.getByRole('separator', { name: 'Width of the tabs' });
const paneWidth = async () =>
  (await box(gloren.ui.getByRole('navigation', { name: 'Tabs' }))).width;
/** Where the page starts, as main has placed it. */
const pageStart = () =>
  gloren.app.evaluate(({ BaseWindow }, url) => {
    const views = BaseWindow.getAllWindows()[0]?.contentView.children ?? [];
    const isPage = (view: Electron.View) =>
      Reflect.get(view, 'webContents').getURL().startsWith(url);
    return views.find(isPage)?.getBounds().x;
  }, site.url);
const isRaised = () =>
  gloren.app.evaluate(({ BaseWindow }) => {
    const top = BaseWindow.getAllWindows()[0]?.contentView.children.at(-1);
    return Reflect.get(top ?? {}, 'webContents')
      ?.getURL()
      .startsWith('app://gloren/index');
  });
const title = () => gloren.ui.getByRole('tab').getByText('Article');

async function drag(to: number, whileDragged = async () => {}) {
  const { x, y, width } = await box(edge());
  const { mouse } = gloren.ui;
  await mouse.move(x + width / 2, y + 200);
  await mouse.down();
  await mouse.move(to, y + 220, { steps: 6 });
  await whileDragged();
  await mouse.up();
}

test('has its icons right below the logo, also as a toolbar', async () => {
  test.skip(process.platform === 'darwin', 'A Mac has its window buttons there');
  const middle = async (selector: string) => {
    const { x, width } = await box(gloren.ui.locator(selector).first());
    return x + width / 2;
  };
  const areBelowLogo = async () => {
    const logo = await middle('.gl-steps .gl-icon');
    expect(await middle('.gl-tab-main > :first-child')).toBe(logo);
    expect(await middle('.gl-new-tab .gl-icon')).toBe(logo);
  };
  await areBelowLogo();
  await edge().dblclick();
  await expect.poll(paneWidth).toBe(52);
  await areBelowLogo();
  await edge().dblclick();
  await expect.poll(paneWidth).toBe(232);
});

test('gets wider and narrower by its edge, and the page follows', async () => {
  expect(await paneWidth()).toBe(232);
  await drag(334, async () => {
    // The page would take the mouse away otherwise.
    await expect.poll(isRaised).toBe(true);
  });
  await expect.poll(paneWidth).toBe(330);
  await expect.poll(pageStart).toBe(338);
  await expect.poll(isRaised).toBe(false);

  await drag(1200);
  await expect.poll(paneWidth).toBeLessThanOrEqual(480);
  await drag(264);
  await expect.poll(paneWidth).toBe(260);
});

test('becomes a toolbar when it is dragged too narrow, and comes back', async () => {
  await drag(60);
  await expect.poll(paneWidth).toBe(52);
  await expect.poll(pageStart).toBe(60);
  await expect(title()).toBeHidden();
  // What it could do before, it can still do.
  await expect(gloren.ui.getByRole('tab', { name: 'Article' })).toBeVisible();
  await gloren.ui.getByRole('button', { name: 'New tab', exact: true }).click();
  await expect(gloren.ui.getByRole('tab')).toHaveCount(2);

  // As wide as before it was collapsed.
  await edge().dblclick();
  await expect.poll(paneWidth).toBe(260);
  await expect(title()).toBeVisible();

  await edge().press('Enter');
  await expect.poll(paneWidth).toBe(52);
  await drag(200);
  await expect.poll(paneWidth).toBe(196);
});

test('the toolbox gets wider and narrower, too, and the page follows', async () => {
  const toolbox = gloren.ui.getByRole('complementary', { name: 'Toolbox' });
  const grip = gloren.ui.getByRole('separator', { name: 'Width of the toolbox' });
  await expect(grip).toHaveCount(0);
  const button = gloren.ui.getByRole('button', { name: 'Toolbox', exact: true });
  const before = await box(button);
  await button.click();
  const width = async () => (await box(toolbox)).width;
  expect(await width()).toBe(340);
  const stage = async () => box(gloren.ui.locator('.gl-stage'));
  const window = await gloren.ui.evaluate(() => innerWidth);
  expect((await stage()).x + (await stage()).width).toBe(window - 340 - 8);
  // The address is as wide as the page. The button stays where it was, to press it again.
  const address = async () => {
    const { x, width } = await box(gloren.ui.locator('.gl-address'));
    return { x, width };
  };
  const page = async () => {
    const { x, width } = await stage();
    return { x, width };
  };
  expect(await address()).toEqual(await page());
  expect(await box(button)).toEqual(before);

  const pull = async (by: number) => {
    const { x, y, width } = await box(grip);
    await gloren.ui.mouse.move(x + width / 2, y + 200);
    await gloren.ui.mouse.down();
    await gloren.ui.mouse.move(x + width / 2 + by, y + 200, { steps: 5 });
    await gloren.ui.mouse.up();
  };
  // Not wider, for it takes at most 40% of the window, and some screens have only 1024 pixels.
  await pull(-60);
  await expect.poll(width).toBe(400);
  expect((await stage()).x + (await stage()).width).toBe(window - 400 - 8);
  expect(await address()).toEqual(await page());
  // It stops where its tools still fit, and the buttons above it.
  await pull(400);
  await expect.poll(width).toBe(312);
  expect(await address()).toEqual(await page());
  await pull(-40);
  await expect.poll(width).toBe(352);

  // The notebook takes its place, as wide as it was. Its button opens and closes it.
  const notebook = gloren.ui.getByRole('complementary', { name: 'Notebook' });
  const other = gloren.ui.getByRole('button', { name: 'Notebook', exact: true }).first();
  await other.click();
  await expect(toolbox).toBeHidden();
  expect((await box(notebook)).width).toBe(352);
  expect(await address()).toEqual(await page());
  await expect(gloren.ui.getByRole('separator', { name: 'Width of the notebook' })).toBeVisible();
  await button.click();
  await expect(notebook).toHaveCount(0);
  await expect(toolbox).toBeVisible();

  // As a toolbar, the tabs are narrower than the steps above them. The address still ends in time.
  await edge().dblclick();
  await expect.poll(paneWidth).toBe(52);
  const [{ x, width: long }, below] = [await address(), await page()];
  expect(x + long).toBeLessThanOrEqual(below.x + below.width);
});

test('stays as it was left', async () => {
  await drag(20);
  await expect.poll(paneWidth).toBe(52);
  await gloren.close();
  gloren = await launch(folder);
  expect(await paneWidth()).toBe(52);
  const toolbox = () => gloren.ui.getByRole('complementary', { name: 'Toolbox' });
  expect((await box(toolbox())).width).toBe(352);
  await edge().dblclick();
  await expect.poll(paneWidth).toBe(196);

  // A pop-up has no toolbox, also while the other windows open with one.
  await gloren.go(`${site.host}/opener`);
  await (await gloren.page(`${site.url}/opener`)).click('button');
  const isPopup = (one: Page) => one.url().startsWith('app://gloren/index') && one !== gloren.ui;
  await expect.poll(() => gloren.app.windows().some(isPopup)).toBe(true);
  const popup = gloren.app.windows().find(isPopup) as Page;
  await expect(popup.getByRole('button', { name: /127\.0\.0\.1/ })).toBeVisible();
  await expect(popup.getByRole('complementary')).toHaveCount(0);

  await toolbox().getByRole('button', { name: 'Close toolbox' }).click();
  await expect(toolbox()).toBeHidden();
  await gloren.close();
  gloren = await launch(folder);
  await expect(toolbox()).toBeHidden();

  const notebook = () => gloren.ui.getByRole('complementary', { name: 'Notebook' });
  await gloren.ui.getByRole('button', { name: 'Notebook', exact: true }).click();
  await expect(notebook()).toBeVisible();
  await gloren.close();
  gloren = await launch(folder);
  await expect(notebook()).toBeVisible();
});
