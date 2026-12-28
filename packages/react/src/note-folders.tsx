import {
  type CountedFolder,
  type GlorenHost,
  type NotebookFolder,
  addedFolderOf,
} from '@bendyline/gloren';
import { useState } from 'react';
import { useAiAccess } from './ai-access.tsx';
import { Icon } from './icons.tsx';
import { useNotebook } from './page-note.tsx';
import { countOf } from './text.ts';
import { TextButton } from './versions.tsx';

// Folders from elsewhere, which show like folders of the notebook, and what may go into drafts.

/** Each folder with those around it, as in `Blog / 2024`. They come in the order of a tree. */
export function labelsOf(
  folders: readonly CountedFolder[],
): readonly { readonly value: string; readonly name: string; readonly count: number }[] {
  const way: string[] = [];
  return folders.map(({ id, name, depth, count }) => {
    way.splice(depth, way.length, name);
    return { value: id, name: way.join(' / '), count };
  });
}

/** Lets the person choose one. The app shows what is in it before it takes it. */
export function AddFolder({
  host,
  onAdded,
}: {
  host: GlorenHost;
  onAdded?: (id: string) => void;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className="gl-button"
        onClick={() => {
          setFailure(null);
          host.addNoteFolder().then(
            (id) => id && onAdded?.(id),
            (error: Error) => setFailure(error.message),
          );
        }}
      >
        Add a folder…
      </button>
      {failure && (
        <p className="gl-failure" role="alert">
          {failure}
        </p>
      )}
    </>
  );
}

/** The added folder that this is, or is in, above what is in it. */
export function FolderCardOf({
  host,
  id,
  onGone,
}: {
  host: GlorenHost;
  /** As in `CountedFolder.id`. */
  id: string;
  onGone: () => void;
}) {
  const { folders } = useNotebook(host);
  const folder = folders.find((one) => one.id === addedFolderOf(id));
  return (
    folder && (
      <FolderCard key={folder.id} host={host} folder={folder} onGone={onGone}>
        {!folder.inDrafts && <p className="gl-quiet">{ABOUT_DRAFTS}</p>}
      </FolderCard>
    )
  );
}

const ABOUT_DRAFTS =
  'What fits a reply or a post then goes into its draft by itself. Others will read that, so leave this off where something is private.';

const TROUBLE = {
  missing:
    'This folder is not there now. You can find its notes, but not open them until it is back.',
  unreadable:
    'Some files in it cannot be read now. Another program may use them, or they are only in the cloud.',
} as const;

function FolderCard({
  host,
  folder: { id, name, path, notes, problem, inDrafts },
  onGone,
  saysPath = false,
  children,
}: {
  host: GlorenHost;
  folder: NotebookFolder;
  onGone?: () => void;
  /** Where there is room for it. */
  saysPath?: boolean;
  children?: React.ReactNode;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  const attempt = (work: Promise<unknown>) => {
    setFailure(null);
    return work.catch((error: Error) => setFailure(error.message));
  };
  return (
    <section className="gl-folder" aria-label={name}>
      <header title={path}>
        <Icon name="folder" />
        <h3>{name}</h3>
        <span className="gl-quiet">{countOf(notes, 'note')}</span>
      </header>
      {saysPath && <p className="gl-quiet gl-folder-path">{path}</p>}
      {problem && <p className="gl-warning">{TROUBLE[problem]}</p>}
      <DraftsCheck host={host} folder={id} checked={inDrafts} onFailure={setFailure}>
        Drafts may use what is in it
      </DraftsCheck>
      {children}
      {failure && (
        <p className="gl-failure" role="alert">
          {failure}
        </p>
      )}
      <footer className="gl-version-tools">
        <TextButton onClick={() => attempt(host.showNoteFolder(id))}>Show the folder</TextButton>
        <TextButton onClick={() => attempt(host.removeNoteFolder(id).then(() => onGone?.()))}>
          Take it out of the notebook
        </TextButton>
      </footer>
    </section>
  );
}

function DraftsCheck({
  host,
  folder,
  checked,
  onFailure,
  children,
}: {
  host: GlorenHost;
  /** Null for the person's own notes in the notebook itself. */
  folder: string | null;
  checked: boolean;
  onFailure: (failure: string) => void;
  children: string;
}) {
  const access = useAiAccess(host);
  return (
    <>
      <label className="gl-check">
        <input
          type="checkbox"
          checked={checked}
          onChange={({ currentTarget }) =>
            void host
              .useInDrafts(folder, currentTarget.checked)
              .catch((error: Error) => onFailure(error.message))
          }
        />
        {children}
      </label>
      {checked && access && !access.browsed && (
        <p className="gl-quiet">
          They do not yet, because AI may not look through your notebook.{' '}
          <TextButton onClick={() => host.allowAi('browsed', true).catch(() => {})}>
            Allow that…
          </TextButton>
        </p>
      )}
    </>
  );
}

/** What the settings say about folders and drafts. */
export function FolderSettings({ host }: { host: GlorenHost }) {
  const { folders, notesInDrafts } = useNotebook(host);
  const [failure, setFailure] = useState<string | null>(null);
  return (
    <>
      <section>
        <h2>Folders from elsewhere</h2>
        <p className="gl-quiet">
          Add a folder with notes or posts of yours, such as those of your blog. It stays where it
          is, and shows like a folder of the notebook: you can search it, and write in it. Where AI
          may look through your notebook, it looks there, too, and takes what it finds for your own
          words. Gloren reads Markdown and text files.
        </p>
        {folders.map((folder) => (
          <FolderCard key={folder.id} host={host} folder={folder} saysPath />
        ))}
        <AddFolder host={host} />
      </section>
      <section>
        <h2>What goes into drafts</h2>
        <p className="gl-quiet">
          {ABOUT_DRAFTS} You choose this for each folder above, and here for the notebook itself. A
          draft says which notes it had. What others wrote never goes in by itself.
        </p>
        <DraftsCheck host={host} folder={null} checked={notesInDrafts} onFailure={setFailure}>
          Drafts may use your own notes in the notebook
        </DraftsCheck>
        {failure && (
          <p className="gl-failure" role="alert">
            {failure}
          </p>
        )}
      </section>
    </>
  );
}
