import { expect, test } from '@playwright/test';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';
import { type Site, startSite } from './site.ts';

// They share one window and build on each other, so after a failure the rest says nothing.
test.describe.configure({ mode: 'serial' });

let site: Site;
let folder: string;
let gloren: Gloren;

const button = (name: string) => gloren.ui.getByRole('button', { name, exact: true });
const tab = (name: string) => gloren.ui.getByRole('tab', { name, exact: true });
/** What the pane shows above and below the line. */
const lists = async () => {
  const titles = (name: string) =>
    gloren.ui
      .getByRole('tablist', { name, exact: true })
      .getByRole('tab')
      .evaluateAll((all) => all.map((one) => one.textContent));
  return [await titles('Pinned tabs'), await titles('Tabs')];
};
/** Pick from the menu of a tab. The system draws it, where Playwright cannot click. */
async function pick(title: string, label: string) {
  await gloren.app.evaluate(({ Menu }) => {
    Menu.prototype.popup = function () {
      Reflect.set(globalThis, 'shownMenu', this);
    };
  });
  await tab(title).click({ button: 'right' });
  await expect
    .poll(() =>
      gloren.app.evaluate((_electron, wanted) => {
        const menu: Electron.Menu | undefined = Reflect.get(globalThis, 'shownMenu');
        const item = menu?.items.find((one) => one.label === wanted);
        item?.click();
        Reflect.deleteProperty(globalThis, 'shownMenu');
        return item !== undefined;
      }, label),
    )
    .toBe(true);
}

test.beforeAll(async () => {
  site = await startSite();
  for (const name of ['A', 'B', 'C', 'D']) {
    site.set(`/${name}`, `<title>${name}</title><a href="/next" target="_blank">Next</a>`);
  }
  folder = await newFolder();
  gloren = await launch(folder);
  for (const name of ['A', 'B', 'C', 'D']) {
    if (name !== 'A') await button('New tab').click();
    await gloren.go(`${site.host}/${name}`);
    await expect(tab(name)).toBeVisible();
  }
});
test.afterAll(async () => {
  await gloren?.close();
  site?.close();
  await removeFolder(folder);
});

test('pins the page from the address bar, and lists it above the others', async () => {
  expect(await lists()).toEqual([[], ['A', 'B', 'C', 'D']]);
  await tab('C').click();
  await expect(button('Remember this page')).toBeVisible();
  await button('Pin this page').click();
  await expect.poll(lists).toEqual([['C'], ['A', 'B', 'D']]);
  await expect(button('Unpin this page')).toHaveAttribute('aria-pressed', 'true');
  await expect(tab('C')).toHaveAttribute('aria-selected', 'true');

  // The next one comes below it.
  await tab('A').click();
  await button('Pin this page').click();
  await expect.poll(lists).toEqual([
    ['C', 'A'],
    ['B', 'D'],
  ]);
  // A new tab has no page yet.
  await button('New tab').click();
  await expect(button('Menu')).toBeVisible();
  await expect(button('Pin this page')).toHaveCount(0);
  await button('Close New tab').click();
});

test('tabs are dragged to another place in their own list, and not into the other', async () => {
  await tab('A').dragTo(tab('C'));
  await expect.poll(lists).toEqual([
    ['A', 'C'],
    ['B', 'D'],
  ]);
  await tab('B').dragTo(tab('D'));
  await expect.poll(lists).toEqual([
    ['A', 'C'],
    ['D', 'B'],
  ]);

  await tab('B').dragTo(tab('A'));
  await tab('A').dragTo(tab('D'));
  // Had one of them moved, this would come out otherwise.
  await tab('C').dragTo(tab('A'));
  await expect.poll(lists).toEqual([
    ['C', 'A'],
    ['D', 'B'],
  ]);
  await expect(gloren.ui.locator('[data-landing]')).toHaveCount(0);
});

test('the arrow keys go from one list to the other', async () => {
  await tab('A').focus();
  await gloren.ui.keyboard.press('ArrowDown');
  await expect(tab('D')).toBeFocused();
  await gloren.ui.keyboard.press('ArrowUp');
  await expect(tab('A')).toBeFocused();
});

test('a link from a pinned page opens below, and closing others spares the pinned', async () => {
  await tab('C').click();
  await (await gloren.page(`${site.url}/C`)).click('a');
  await expect.poll(lists).toEqual([
    ['C', 'A'],
    ['Next', 'D', 'B'],
  ]);
  await pick('D', 'Close others');
  await expect.poll(lists).toEqual([['C', 'A'], ['D']]);
  await pick('C', 'Close those below');
  await expect.poll(lists).toEqual([['C', 'A'], []]);
});

test('a pinned tab comes back pinned, reopened or in the next run', async () => {
  await button('Close C').click();
  await expect.poll(lists).toEqual([['A'], []]);
  await gloren.press('T', ['shift']);
  await expect.poll(lists).toEqual([['C', 'A'], []]);
  await button('New tab').click();
  await gloren.go(`${site.host}/B`);
  await expect.poll(lists).toEqual([['C', 'A'], ['B']]);

  await gloren.close();
  gloren = await launch(folder);
  await expect.poll(lists).toEqual([['C', 'A'], ['B']]);
  await pick('C', 'Unpin');
  await expect.poll(lists).toEqual([['A'], ['C', 'B']]);
});

test('a pinned page stays when another address is typed over its own', async () => {
  await tab('A').click();
  const page = await gloren.page(`${site.url}/A`);
  await gloren.go(`${site.host}/D`);
  await expect.poll(lists).toEqual([['A'], ['C', 'B', 'D']]);
  await expect(tab('D')).toHaveAttribute('aria-selected', 'true');
  expect(page.url()).toBe(`${site.url}/A`);

  // Its own address loads it again, where it is.
  await tab('A').click();
  const loaded = page.waitForEvent('load');
  await gloren.go(`${site.url}/A`);
  await loaded;
  await expect(tab('A')).toHaveAttribute('aria-selected', 'true');
  expect(await lists()).toEqual([['A'], ['C', 'B', 'D']]);

  // The way home is another page, too.
  await button('Gloren home').click();
  await expect.poll(lists).toEqual([['A'], ['C', 'B', 'D', 'New tab']]);
  await expect(tab('New tab')).toHaveAttribute('aria-selected', 'true');
  await button('Close New tab').click();
  await tab('A').click();
});

test('the pin is off on another page, which can be pinned, too', async () => {
  const pin = () => button('Pin this page');
  const unpin = () => button('Unpin this page');
  const others = ['C', 'B', 'D'];
  const page = await gloren.page(`${site.url}/A`);
  // Another place on the same page changes nothing.
  await page.evaluate(() => location.assign('#further'));
  await expect.poll(async () => (await gloren.state()).tabs[0]?.url).toBe(`${site.url}/A#further`);
  await expect(unpin()).toHaveAttribute('aria-pressed', 'true');

  await page.evaluate(() => location.assign('/next'));
  await expect(tab('Next')).toBeVisible();
  await expect(pin()).toHaveAttribute('aria-pressed', 'false');
  expect(await lists()).toEqual([['Next'], others]);
  await button('Back').click();
  await expect(unpin()).toBeVisible();
  await button('Forward').click();
  await expect(pin()).toBeVisible();

  // After a restart it is at its own page again. Where the person was is a step forward.
  await gloren.close();
  gloren = await launch(folder);
  await expect(tab('A')).toHaveAttribute('aria-selected', 'true');
  expect(await lists()).toEqual([['A'], others]);
  await expect(unpin()).toBeVisible();
  await button('Forward').click();
  await expect(tab('Next')).toHaveAttribute('aria-selected', 'true');
  await expect(pin()).toBeVisible();
  await pin().click();
  await expect.poll(lists).toEqual([['A', 'Next'], others]);
  await expect(tab('Next')).toHaveAttribute('aria-selected', 'true');
  await expect(unpin()).toBeVisible();
  await tab('A').click();
  await gloren.page(`${site.url}/A`);
  await expect(unpin()).toBeVisible();

  await unpin().click();
  await expect.poll(lists).toEqual([['Next'], ['A', ...others]]);
});
