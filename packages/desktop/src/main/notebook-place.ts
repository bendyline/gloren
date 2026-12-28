import { basename, join } from 'node:path';
import { dialog } from 'electron';
import type { NotebookHost } from './notebook-host.ts';
import type { GlorenWindow } from './window.ts';

// Where the notebook is, when the person wants it elsewhere, or when it is gone.

/** What the system calls it. */
export const BIN = process.platform === 'darwin' ? 'Trash' : 'recycle bin';
/** For a folder that has other things in it, too. */
const OWN_FOLDER = 'Gloren notebook';

async function choose(window: GlorenWindow, title: string, button: string): Promise<string | null> {
  const { filePaths } = await dialog.showOpenDialog(window.window, {
    title,
    message: title,
    buttonLabel: button,
    properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'],
  });
  return filePaths[0] ?? null;
}

/** Let the person choose where the notebook should be, and move it there. */
export async function moveNotebook(window: GlorenWindow, notebook: NotebookHost): Promise<void> {
  if (notebook.state.problem === 'missing') return findNotebook(window, notebook);
  const chosen = await choose(window, 'Where should the notebook be?', 'Choose');
  if (!chosen) return;
  let folder = chosen;
  let there = await notebook.inspect(folder);
  if (there === 'other') {
    folder = join(chosen, OWN_FOLDER);
    there = await notebook.inspect(folder);
  }
  if (there === 'other') throw new Error(`There is something else in ${folder}.`);
  if (there === 'same') throw new Error('The notebook is already there.');
  if (there === 'overlapping') {
    throw new Error(
      'This folder is in the present one or in one that you added, or around it. Choose another one.',
    );
  }
  const isSure = await window.confirm(
    there === 'notebook' ? 'Join the two notebooks?' : 'Move the notebook?',
    `${there === 'notebook' ? 'There is a notebook already, and yours is added to it' : 'It goes to'}:\n${folder}\n\nThe present folder then goes to the ${BIN}. If a service such as OneDrive or iCloud syncs the new one, it gets your notes, too.`,
    there === 'notebook' ? 'Join' : 'Move',
  );
  if (!isSure) return;
  const { left } = await notebook.move(folder);
  if (!left) return;
  await dialog.showMessageBox(window.window, {
    type: 'info',
    message: 'The notebook has moved.',
    detail: `The folder where it was could not go to the ${BIN}, and is still there:\n${left}`,
    buttons: ['OK'],
  });
}

/** Let the person choose a folder from elsewhere. Returns its id, or null when they changed their mind. */
export async function addFolder(
  window: GlorenWindow,
  notebook: NotebookHost,
): Promise<string | null> {
  const chosen = await choose(window, 'Which folder should be in the notebook, too?', 'Choose');
  if (!chosen) return null;
  const count = await notebook.inspectToAdd(chosen);
  const has =
    count === 0
      ? 'It has no notes yet: no Markdown and no text files.'
      : `It has ${count === 1 ? '1 note' : `${count.toLocaleString()} notes`}: Markdown and text files.`;
  const isSure = await window.confirm(
    `Add “${basename(chosen) || chosen}” to the notebook?`,
    `${chosen}\n\n${has} They stay where they are, and change only when you change them. Where you allowed AI to look through your notebook, it finds them there, too, and takes them for your own words.`,
    'Add',
  );
  return isSure ? notebook.addFolder(chosen) : null;
}

/** The folder is not where it was. Perhaps the person renamed it, or its drive is not connected. */
async function findNotebook(window: GlorenWindow, notebook: NotebookHost): Promise<void> {
  const { response } = await dialog.showMessageBox(window.window, {
    type: 'question',
    message: 'The notebook is not where it was',
    detail: `Gloren looks for it here:\n${notebook.state.folder}\n\nIf it is on a drive or in an account that is not connected, connect that first. If you moved the folder yourself, choose where it is now.`,
    buttons: ['Choose its folder…', 'Begin an empty notebook', 'Cancel'],
    defaultId: 0,
    cancelId: 2,
  });
  if (response === 1) return notebook.use(null);
  if (response !== 0) return;
  const chosen = await choose(window, 'Where is the notebook now?', 'Choose');
  if (!chosen) return;
  const there = await notebook.inspect(chosen);
  if (there === 'same') return notebook.look();
  if (there !== 'notebook') throw new Error(`There is no notebook in ${chosen}.`);
  await notebook.use(chosen);
}
