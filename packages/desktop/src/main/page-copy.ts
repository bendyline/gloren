import { readFile, rm } from 'node:fs/promises';
import type { WebContents } from 'electron';
import { filesOf } from './mhtml.ts';
import type { Copy, PageArchive } from './page-archive.ts';
import { newId } from './store.ts';

/** Larger pages keep only their text and picture. */
const LARGEST = 60_000_000;
const PICTURE_WIDTH = 1280;
const PICTURE_QUALITY = 70;

/**
 * Take a page as it is now. Chromium leaves out scripts and what the person
 * typed into fields, and takes everything from what the page has already
 * loaded, so nothing goes over the network.
 */
export async function takeCopy(
  contents: WebContents,
  archive: PageArchive,
  { picture: wanted } = { picture: true },
): Promise<Copy> {
  const picture = wanted ? await takePicture(contents).catch(() => null) : null;
  const path = archive.unfinishedPath(`${newId()}.mhtml`);
  try {
    await contents.savePage(path, 'MHTML');
    const saved = await readFile(path);
    return { picture, files: saved.length <= LARGEST ? filesOf(saved) : [] };
  } catch {
    return { picture, files: [] };
  } finally {
    await rm(path, { force: true });
  }
}

async function takePicture(contents: WebContents): Promise<Buffer | null> {
  let timer: NodeJS.Timeout | undefined;
  // A window that is out of sight may never draw.
  const late = new Promise<null>((done) => {
    timer = setTimeout(done, 3_000, null);
  });
  const image = await Promise.race([contents.capturePage(), late]);
  clearTimeout(timer);
  if (!image || image.isEmpty()) return null;
  const { width } = image.getSize();
  const small = width > PICTURE_WIDTH ? image.resize({ width: PICTURE_WIDTH }) : image;
  return small.toJPEG(PICTURE_QUALITY);
}
