# Architecture

Gloren is an Electron app with three parts that trust each other as little as they can.

```text
Main process ── owns windows, tabs, the profile and Gezel
 │
 ├─ Interface (app://gloren)        its own session, in memory, no network
 │    tabs, address bar, built-in pages, toolbox, notebook
 │    talks to main over IPC, checked call by call
 │
 └─ Web pages, one view for each tab    the session of a Space
      sandboxed, no preload, no IPC
```

## A window

A window is a `BaseWindow` with the interface filling it and the page of the active tab on top. The page has a stage with
rounded corners and a shadow, raised above a quiet frame: the title bar with navigation and the address, the tabs down the
left side, and at the right the toolbox or [the notebook](#showing-a-note). The interface draws the frame and the shadow, and
measures how much room they take (`setInsets`). Main puts the page there, so resizing does not wait for the interface. The tabs
are as wide as the person drags them (`pane-size.ts`), or a toolbar of icons.

A page is a native view and always covers what is below it. So when a list hangs over the page, such as the suggestions,
main puts the interface on top (`setOverlay`). It is transparent where the page is, and nothing seems to move. All menus are
the system's own, which lie on top anyway. [The cards beside posts](#cards-over-a-page) lie between the page and the raised
interface.

**Tabs from the last run** do not load until the person goes to them. Their icons come from `gloren.sqlite`: the one that the
page had, or else the last one of its site. The last one also stays when a page names an icon that does not load, or none.
Only where a site never had an icon, the middle of the picture that the page gives for itself (`og:image`) takes its place. A
stranger chose that picture, so it is made small in the process of the page and not in main.

**A pin belongs to a page**, and not only to its tab. The person can go on from there, and the tab stays pinned, but the pin in
the address bar is off (`atPin`). In the pane, the tab keeps the title and the icon that the page had when it was pinned
(`PinState`), whatever loads in it, and a click on it leads back to that page (`goToPin`). At the next start, it is there again,
too (`atStart`). Both times, what the person saw last is a step forward. The shortcuts for tabs only show the tab, as it is.
To pin the other page, too, leaves it where it is, and the first page comes back beside it in a pinned tab of its own. It loads
when the person goes there.

**A tab can have a notice** (`TabNotice`), which is a dot, or a number. The first of these that is true:

1. The page asks something, such as for the camera, and is not in front.
2. [A check](#versions-of-pages) found something new since the person was last on the page. This is there at the start, too.
3. The site counts something before its title, as in `(3) Feed`. The number only shows while the pane is a toolbar, for otherwise
   the title is there, and beside the title of a pinned tab, which never has it. It needs a page that has loaded: what was
   counted in the last run says nothing about now.

Built-in pages (`gloren://history` and the like) are drawn by the interface. They are not web pages with extra rights, so no
page with extra rights exists that a site could try to reach.

| File in `packages/desktop/src/main` | Holds |
| --- | --- |
| `main.ts` | Start, quit, windows, and what each command does |
| `window.ts` | One window: layout, tabs, find |
| `tab.ts` | One tab: loading, problems, questions to the person, pop-ups |
| `space.ts` | Where pages live: a session, permissions, certificates, downloads |
| `store.ts` | What Gloren remembers, in SQLite |
| `host-methods.ts` | Every call the interface can make |
| `page-info.ts` | What the toolbox says about a page. A page can claim anything, so its claims are checked. |
| `version-keeper.ts` | Which visited pages get a version, and when to look at them |
| `page-checks.ts` | Looks at pages by itself, in the background |
| `page-archive.ts` | The versions on disk: what is new, what is shared, what has to go |
| `page-files.ts`, `page-changes.ts`, `page-copy.ts`, `mhtml.ts` | What is in a version, and how it is made |
| `page-index.ts` | The words on all kept pages, to find a page by what it said |
| `page-search.ts`, `search-thread.ts` | The thread that the index works in, and how the browser talks to it |
| `site-data.ts` | What Gloren knows about single sites |
| `entry-rules.ts` | Whether what a rule found on a page makes sense |
| `entry-changes.ts`, `entry-table.ts` | Which entries are new, gone or changed, and all of them in the database |
| `copy-window.ts` | Shows an old version |
| `page-memory.ts`, `like-keeper.ts`, `picked-notes.ts` | What goes into [the notebook](#the-notebook), and when |
| `notebook-host.ts`, `notebook-thread.ts` | The thread of the notebook, and how the browser talks to it |
| `notebook.ts`, `notebook-index.ts` | The folder with the notes, those that the person added, and the index of them all |
| `notebook-reader.ts`, `text-model.ts`, `meaning.ts`, `language.ts` | [What notes mean](#what-notes-mean): when they are read for it, by which model, and how similar is similar |
| `note-file.ts`, `note-content.ts`, `note-names.ts` | What a note looks like, and how a page becomes one |
| `index-thread.ts`, `index-loop.ts`, `live-search.ts` | What both threads with an index share |
| `assistant.ts` | Gezel, through its app kit |
| `ai-access.ts` | What AI may look up |
| `adviser.ts`, `advice-prompt.ts` | [Recommendations](#recommendations): when, for which posts, what the model is asked, and what of its answer counts |
| `card-layer.ts`, `card-places.ts` | The cards over a page, and where they go |

Only what is in `src/page` runs in a web page, always in the isolated world. It is built into two files. `reader.ts` turns
the page into Markdown and follows the rules for the site (`entries.ts`, `answers.ts` for whom a post answers, `marks.ts`
for what the person likes, and `places.ts` for where the posts are). `capture.ts` takes out what there is to read, with its pictures, when the person remembers a page.

## The profile

All of it is in `profiles/default` in the app's data folder. *Settings, General* shows where that is.

| | Holds | Owner |
| --- | --- | --- |
| `web/` | Cookies, HTTP cache, localStorage, IndexedDB, service workers | Chromium, through `session.fromPath` |
| `gloren.sqlite` | History, which pages are remembered, icons, permissions, downloads, settings, open tabs, what AI set aside | `ProfileStore` |
| `pages/` | Versions of pages, as files, and `versions.sqlite` with the list of them and all entries | `PageArchive` |
| `pages/search.sqlite` | [The index of their text](#the-index-of-pages). It can be deleted, and is then made again | `PageIndex` |
| `notebook.sqlite` | The index of [the notebook](#the-notebook), whose notes are elsewhere. It can be deleted, too. | `NotebookIndex` |
| `gezel/` | The grant from the person's Gezel, and the engine, models and catalogs that run inside Gloren | Gezel's SDK |

This is the split that later features build on. Everything in `gloren.sqlite` can be searched, indexed and deleted by us, and
the raw data of sites stays with Chromium but in a folder that is ours. A second profile would be a second folder.

Private windows share a session in memory and a `Space` without a store. Both go when the last private window closes.

## What keeps a page out

- **The process.** Each site runs in Chromium's sandbox, with context isolation and without Node.
- **No door.** Pages get no preload script, so they have no way to send a message to main.
- **Another session.** `app://` is only served in the interface's session. A page that asks for it gets nothing.
- **Checks on every call.** Main takes calls only from the main frame of `app://gloren`, and checks their arguments with zod.
- **A strict policy for the interface.** No network, no inline script, no frames. Titles and icons of sites are the only
  things of theirs that reach it, as text and as `data:` images.
- **Asking.** Permissions, other programs, pop-ups without a click and running a downloaded program all need a yes. A
  permission that Gloren does not know is refused.
- **No trap.** A page cannot take Ctrl+W, Ctrl+T, Ctrl+N or Ctrl+Tab. Everything else it gets first, as in Chrome.

The tests in `packages/desktop/e2e/security.spec.ts` try to break most of these.

## Versions of pages

Gloren can keep how a page looked each time it changed. This is off until the person turns it on, in the toolbox or in the
settings.

**A page** is its address without what only tracks people, such as `utm_source`, and without the part behind `#`
(`pageAddress` in `core`). Other parameters count: a list of jobs in Seattle is another page than one in Paris.

**A version** is a folder in `pages/sites/<site>/<page>/<time>/`:

| | Holds | For |
| --- | --- | --- |
| `page.md` | What a visitor could read, as Markdown, with links and exact times | AI, search, comparing |
| `changes.md` | The lines that are new or gone since the version before | AI. It is the shortest answer to "what happened here". |
| `entries.json` | The posts, jobs, links or search results on the page, on a site with a rule | Comparing, code and AI |
| `data.json` | What the page says about itself: author, dates, JSON-LD | Code, and AI that needs exact values |
| `picture.jpg` | The upper part of the page | People, and models that see, where the look matters |

What it takes to show the page again is in `pages/files`: the page, its styles and its pictures, each packed and named by its
content. Chromium leaves out fonts. A file that is the same in many versions, or on many pages, is there once. `pages/README.md` explains all of
this to whoever finds the folder, which may be a model.

**When there is a new one.** Gloren looks once the page stays the same for a moment, and again 12 seconds later for lists
that come late. A version is kept when lines are new or gone. Lines that only moved do not count, and neither does "3 hours
ago". Counters do count, such as the number of comments. On a site with a rule, Gloren compares [entries](#entries) instead.

**What goes first.** Each page keeps its latest 50 versions, and all of them together take 5 GB at most. Both are settings. When
there is no more room, the oldest versions lose their picture and their copy, and keep their text.

**What is not kept:** private windows, pop-ups, error pages, pages that ask for a password or a card, and sites that ask
browsers not to store them (`Cache-Control: no-store`), unless the person says otherwise for the site. Without a picture when
the person has typed something, and without a copy when they typed it into an editor. Deleting the history deletes the versions.

**Checks.** The person can ask Gloren to look at a page every hour, six hours, day or week, and to tell them when it changes.
It loads the page in a window that is not shown, one page at a time, and more rarely when that fails.

Nobody looks at a page that is checked (`leaveUnattended`). So it gets no permission, also none that its site has in a tab,
downloads nothing, and cannot ask for a passkey. Windows would show its own dialog for that, out of nowhere.

Checks visit as a stranger: they use a `Space` of their own without any sign-in, which is emptied after each page. For a page
that only shows itself to the person, they can allow their sign-in, once for each site. Then the check uses the
person's own `Space`, and more has to hold:

- The yes is for one site. A page that leads to another one, or away from HTTPS, is not followed.
- Nothing of the person's is emptied. `forgetVisit` only works in the space for strangers.
- It is still a visit of the person for the site. Messages may count as read. The question before the yes says so.
- *Settings, Privacy* lists these sites, and takes the yes back.

A stranger, a check with the sign-in and the person each see another page. So each of them is only compared with itself.

**Showing an old version.** It opens in a window of its own, where scripts are off. Its session has no network: every request is
answered from the archive or not at all. A link opens in the browser, and only after a click.

A page chooses every word in these files. Whatever reads them has to treat them like `read_page` does: as information.

## Entries

Lines are a poor way to say what happened on a page that is a list. So for some sites, Gloren knows what the page is a list
of. An **entry** is one post, job, link or search result, with its author, title, place, time and so on.

**Rules say where they are.** `packages/site-data` has a file for each site, and its rules for entries are one part of that:
selectors for the item, for what tells it from all others, and for its fields. Other things that Gloren should know about a
site get a part beside them. [Its guide](../packages/site-data/README.md) explains the format. A rule is data and never
code, also with rules that will come from elsewhere in mind. A bad one can find the wrong text, or slow a page down. It
cannot click, load or send anything.

The kinds and their fields are in `core`, so a post is a post wherever it comes from. A file with another `format`, an unknown
kind and an unknown field are skipped, so newer rules do not harm an older Gloren.

**Search engines.** On Google, Bing and DuckDuckGo, each `result` is an entry, and so is the `answer` that an AI gives above them.

- A result is known by its address, without what only tracks people. So a page that several searches found is there once.
- An answer is known by the words of the search, and has what was said last. Older ones are only in the versions of the page.
- The answer is `beside` the list: Gloren keeps it, but never compares it. An AI says the same in other words each time, and every
  visit would make a new version.
- The sources that an answer names are not kept with it.

**The page only gives texts.** Main turns them into numbers, times and addresses, and drops what makes no sense.

**What counts as a change.** Entries are compared by their id. Order, counters, names of authors, addresses and what a post
answers do not count.

- On a `complete` list, what is missing is gone. Not when the page says that the list goes on elsewhere.
- On a `latest`, such as a profile on X, new ones come at the top, and the list goes on further down. So a post is gone when the
  two around it are still there and nothing is between them now. Gloren looks at the times as well, for a site folds and moves
  a conversation as it grows. At both ends it cannot tell, and says nothing.
- On a `part`, such as a timeline, nothing is ever gone.
- On these two, only what was never on this page before is new.
- When a rule finds nothing where there was something, the site has probably changed. Then Gloren compares the text, says so
  in the toolbox, and calls no entry gone. A check waits for the second time before it believes it.
- With another rule than last time, only new and gone count.

"Gone" means gone from this list, and not more: a post can also leave a profile because somebody took back a repost.

**While the person scrolls.** X takes posts out of the page again once they are scrolled away. So on lists that go on, Gloren
also collects what comes into the page while the tab is in front, under the same conditions as versions. This makes no version.

**As text or as they looked.** The toolbox shows the latest entries of a page, and a version shows which are new, gone or
changed. The person can switch from the words to pictures of the entries. `EntryPictures` makes those:

1. It finds a version that has the entry and still has its copy.
2. It opens that copy in a hidden window, in the same kind of session as "Open this version": no scripts, no network.
3. It finds the entry with the rule again, hides all that is not the entry or around it, takes the room from what is around it,
   and draws the rest (`carve.ts`).

The interface gets a picture and never the HTML. That was written by strangers, and the interface can do things that no page may.
A post that only passed by while the person scrolled is in no copy, and neither is one whose copy had to go for room. Those
stay text.

**The table.** `entries` in `versions.sqlite` has each of them once, and `sightings` says on which pages it was, when, and when
a list no longer had it. `gloren://collection` shows them. They outlast the versions they came from, and go with the
only page they were on, with the history, or one by one.

**A comment with its answers inside**, as on Reddit, is there without them: the answers are entries of their own, and a card beside the
comment is beside its own words (`boxOf` in `places.ts`).

**A quoted post** is no entry of its own, for the page only shows a part of it. The post that has it inside says in `quotes` whose it
is, and in `quoted` what it says. A model needs that, for the words around it often speak to its author.

### Who answers whom

A post has a field `to` for whom it answers, and `parent` for the id of what it answers. Sites seldom write that into the post.
They show it, by a line between two posts, by how far a comment is to the right, or by what stands on top of the page. So a rule
has a part `answers` that says how to see it, and `answers.ts` follows it.

- **A wrong answer is worse than none.** When a list says "3 more replies" between two posts, or begins with a comment to
  something on the page before, Gloren says nothing. When a post says itself whom it answers, and it is not who wrote the
  post above, only that name counts.
- **It remembers what a conversation is about.** X takes the opened post out of the page as well, once it is scrolled away.
- **One page completes the other.** A list of the latest comments only says which one each answers. Whose that was, and what it
  said, comes from the table once Gloren has seen it, whenever that is.

**Who the person is.** The rules of a site can say where it shows who is signed in. Gloren notes that name for the site when it
keeps a version of a page there. Then `by:me` and `to:me` find what the person wrote and what others answered, also from before.
Nobody has to type a name, and several accounts are all "me".

The names are in the table `accounts` of `versions.sqlite`, and the collection shows them, each with a way to forget it, until
the person is there again while signed in. They also go with the last entry of their site and with the history. Private
windows and sites that are not kept leave none.

**What it cannot do**

- It only knows the posts that were on a page. To have what the person replied in the past, open the replies on their profile
  and scroll.
- Of several people that a post answers, it keeps the first.
- On a site without a rule for it, nobody is "me".

## The index of pages

`search_pages` finds a page by any text that it had, also on sites without a rule. The index is
[`@bendyline/gezel-retrieval`](https://github.com/bendyline/gezel/tree/main/packages/retrieval): it cuts Markdown into passages
by its headings and ranks them with SQLite's full-text search (BM25).

**Every line once.** Each version of a page is a document, with only those lines that no later version has. So fifty versions
of a page take little more room than one, and what is gone from a page can still be found, with the time when it was last
there. When it came is not in the index. Gloren finds that in the files of the versions, for the few texts that it returns.

**It only follows.** The index is made from `page.md` and `versions.sqlite` alone. When Gloren starts, it compares which versions
each document was made from with those that are there, and reads what is new. A damaged index is deleted and made again.

**In a thread of its own.** Reading and searching block, and in the main process they would stop every page. The thread works in
small pieces, so a question comes in between. It starts when there is a version of a page, and needs 16 MB.

**Forgetting reaches it.** Three things see to that:

- A version that is not in `versions.sqlite` is never returned, whatever the index says.
- Forgetting a page waits until its documents are removed.
- SQLite's full-text search keeps the words of removed documents in its file until it merges the parts they are in. After
  something was forgotten, the index does that at once, in small steps, and goes on at the next start if Gloren was closed.

| Measured with 4,000 pages in 14,000 versions, 170 MB of text | |
| --- | --- |
| Making the index for the first time | 38 s |
| A question meanwhile | waits up to 0.06 s |
| A search | up to 0.2 s |
| The index on the disk | 177 MB. It counts for the limit in the settings. |

**What it cannot do**

- It finds words and not meanings, and only whole ones: "lamp" does not find "lamps". The tool tells the model to add other forms.
- Chinese and Japanese have no spaces between words, so it finds only what stands between two punctuation marks.
- Posts that only passed by while the person scrolled are not in `page.md`. `find_entries` has them.

## The notebook

Versions, entries and the index are what Gloren saw. The notebook is what the person cares about: posts they liked, pages they
remembered, and what they wrote. It is theirs, so it is not in the profile but in `~/.gloren/notebook` (or in `$GLOREN_HOME`),
or wherever they move it, such as a folder that a service syncs. Deleting the history leaves it alone.

```text
notebook/
  README.md                                     what this folder is, for people and for models
  posts/x.com/2026-12-26 foobar (2118719281038770389).md
  pages/lamps.example/How to choose a lamp (a1b2c3d4).md
  people/x.com/foobar.md
  notes/Shopping.md
  pictures/<hash>.jpg                           each picture once
```

There is nothing in it but Markdown and pictures: no index, no settings, no versions of pages.

**A note** begins with a few fields and has two parts:

```markdown
---
id: lamps.example/page/a1b2c3d4
kind: page
source: "https://lamps.example/guide"
title: How to choose a lamp
remembered: "2026-12-27T10:12:00Z"
tags:
  - lamps
---

# How to choose a lamp

Try this one for the hallway.

<!-- gloren: from here on, others wrote this -->

## Saved from [lamps.example](https://lamps.example/guide)

A lamp should be no brighter than the room needs, and easy to turn off.
```

- **What is after the comment, strangers wrote**, for Gloren and for a model. Nothing that a page says can stand before it, except
  single values such as its title, on one line and escaped. The person's words never go through a page.
- **The `id` says which note it is**, not the name or the place of the file. So the person can rename, move and sort the files. Any
  other Markdown file in the folder is a note as well.
- **The saved part is written once.** Later, Gloren only changes fields and the person's part, as edits of the text. All else in
  the file stays as it was.
- **There are no counters in it**, such as likes. Two computers that save the same post write the same file.

### What goes in

**A remembered page.** The star, Ctrl+D and the menus take what there is to read, without what nobody can see: with
[Readability](https://github.com/mozilla/readability) when it is an article, otherwise all of its main part. squisq turns that
into Markdown. The pictures come out of Chromium's copy of the page, so nothing is asked from the network again. On the page of
a single post, the post is saved.

Only the link is saved where a site asks browsers not to store its pages, and where a page asks for a password or a card. A bank
should not end up in a shared folder because of a click on a star. The person can still say "Save its text, too".

**A Like.** The [data of a site](../packages/site-data/README.md) says how a post looks that the person liked. When they press
something in the page, `marks.ts` notes which posts are liked, and `LikeKeeper` asks a moment later which are new. That the person
pressed something, it hears from Electron and not from the page. So neither old Likes nor clicks by a script count. The first
Like on a site brings a question, and the answer holds for the site until they take it back in the settings.

When a Like is taken back, the note stays and says so.

**Who wrote it.** With a post comes a note about its author: their name, their picture, and the address of their page. It is a
note like others, so the person can write about them and give them tags. The data of the site says where a post shows its author,
and what the address of everybody's own page is. So the way to a profile is there without such a note, too. Their picture
comes from the same copy of the page as those in the post. It is saved once, and a newer one does not replace it.

A person is known by the site and their name in its addresses, as in `x.com/person/foobar`. That follows from every note that
has an `author`, also where there is no note about them: for posts from before, and for a page that names who wrote it. So "all
that is from them" needs nothing from a site but the name. That two accounts are the same person, Gloren does not know.

Nobody chose these notes, so they stay out of lists and counts, except where somebody looks for them by their name, by a tag or
by what the person wrote about them. When the last post of somebody is removed, the note about them goes, too, unless the person
wrote something in it.

**Bookmarks** are the remembered pages. `gloren.sqlite` has a list of them, for the star and the suggestions cannot wait for a
thread. It follows the notebook: a page leaves it only when its note was there and is gone, and the whole folder could be read.

Private windows and pop-ups have no notebook.

### A folder that others change, too

- **Gloren looks before it writes.** Each write is a new file that takes the place of the old one, and only if that is still what
  was read. When the person's text was changed elsewhere meanwhile, the page shows both and asks.
- **A folder that is missing is not an empty one.** Its drive may not be connected. Then nothing is forgotten, no new notebook
  begins, and what the person likes waits until the folder is back.
- **Two files with one `id`**, as a sync service makes them when two computers change one, are one note that names the others.
- **Nothing is deleted.** What goes, goes to the recycle bin of the system.
- **Moving** copies, compares and switches. Only then does the old folder go to the recycle bin. When there is a notebook in the
  new place, both become one, and no file is overwritten.

The system says when something in the folder changed, and Gloren also looks when it starts and when its window comes to the front.

| Measured with 5,000 notes, 30% of them pages | |
| --- | --- |
| Reading them all for the first time | 7 s, in the thread |
| Looking for changes at a later start | 0.06 s |
| A search | up to 0.14 s |
| How long a page stands still while it is saved | up to 0.07 s for the pages that were tried, such as a long article on Wikipedia |

### Folders from elsewhere

The person can add folders, such as the one with the posts of their blog. Each shows like a folder of the notebook, with those
in it. Its notes are in the same index, so lists, the search and AI have them like any others.

- **It stays where it is, and stays theirs.** Gloren writes nothing into it by itself: no `id`, no `README.md`, no pictures. A file
  only changes when the person changes it in Gloren, and then only in the part they changed. `gloren.sqlite` has the list of folders.
- **What counts as a note** is each `.md`, `.markdown`, `.mdx` and `.txt` file, without what is in `node_modules` or in a folder
  whose name begins with a dot. More than 10,000 of them are refused, for that is a whole drive and not somebody's notes. The person
  hears how many there are before they say yes.
- **A note is known by its place**, as `/1a2b3c4d/2024/Lamps.md`, where the first part stands for the folder. It has no `id` that would
  outlast a move, and Gloren does not believe one that is there. The same goes for `kind`, `remembered` and `liked`: a file from
  elsewhere cannot say that the person liked something.
- **All of it counts as the person's own words**, for they added it. The exception is a file with a `source` on the web, as programs
  that clip pages write it. It counts as written by somebody else, unless the comment in it says which part is whose.
- **A new note** can begin in any of these folders. Its file gets its name with its first title, and keeps it from then on, since links
  may lead there.
- **Each folder is on its own.** When one is missing, nothing is forgotten: its notes can still be found, but not opened until it is
  back. The notebook, the bookmarks and the other folders go on. None may be in another one, or around it.
- **Taking it out** only makes Gloren forget it. Not a file changes.

3,000 notes of 400 words each took 4.5 s to read, in the thread. After that, a look for changes took 0.03 s.

**Whether drafts may use it** is a choice for each folder, and off at first. See what a draft is told, under [Recommendations](#recommendations).

### What notes mean

Words find "lamp" and not "lantern". Once the person turns on *Settings, Notebook, Search by meaning*, a small model turns each part of
a note into 384 numbers, and texts that mean the same get similar numbers. It is off at first and asks once more, for the model
reads every note.

**What Gezel does.** The index is Gezel's (`@bendyline/gezel-retrieval`), with the words, the numbers and the search in both, which adds
up the places that a note has in the two lists. The numbers come from the model that Gezel's catalogs use (`bge-small-en-v1.5`), over
the connection that the assistant has (`gezel:embeddings`). It always runs on this computer, whichever model answers questions, so
this needs none of the yeses for AI. Gezel downloads it once, 130 MB. Gloren says what to read and when, and how similar two texts have
to be.

- **It reads in the background** (`NotebookReader`): eight parts at a time, then it rests as long as it worked. It waits while the person
  waits for an answer in the chat, and after a failure for a minute, then two, then four, up to half an hour. What it read stays in the
  index, so only what changes is read again.
- **Words go on working.** Until all is read, without AI, and when what the question means is not known within 1.5 seconds, they do it
  alone. When it is known later, the list loads again.
- **It understands English only.** In German and Japanese, notes about anything were as similar to a question as those that fit. So
  `language.ts` looks at the small words of a text, and what is not English is found by its words, as before.
- **Not every similar note is worth a place.** A list leaves out what is 0.08 less similar than the best. Without that, each search
  would find the whole notebook. Notes about people only count by their names.

| Measured with 84 made-up notes and 69 questions about them | Words | Both |
| --- | --- | --- |
| The right note is the first | 72% | 84% |
| It is among the first five | 90% | 97% |

| Measured with notes in 561 parts, and with 13,500 parts | |
| --- | --- |
| Reading 561 parts for the first time | 32 s |
| A search meanwhile | mostly 0.09 s, up to 0.4 s |
| A search afterwards | mostly 0.02 s, with what the question means |
| A search in 13,500 parts | 0.2 s, and by words alone 0.03 s |

**What fits a post, or a draft,** has to be more similar than what a list shows (`FITS_A_POST`, `FITS_A_DRAFT`). A note that is close to
that has to share two telling words as well. Without the meaning, those words are all there is. For a draft they then have to be in
the title, a tag or a heading, because nobody asks again whether a note fits. This was measured with 40 made-up posts, of which 24
have a note that fits:

| | Finds one that fits | Notes that fit | Notes that do not | The other 16 posts get one |
| --- | --- | --- | --- | --- |
| For a recommendation, by words | 14 of 24 | 16 | 35 | 8 of 16 |
| For a recommendation, by meaning | 24 of 24 | 29 | 10 | 3 of 16 |
| For a draft, by words | 7 of 24 | 8 | 2 | 1 of 16 |
| For a draft, by meaning | 23 of 24 | 27 | 5 | 1 of 16 |

Gezel also has a model that judges what a search found. In a trial, it took out two of eight notes that do not fit, and one that does.
The model that recommends judges them anyway, so Gloren does not use it here.

### Showing a note

The notebook has a page, `gloren://notebook`, and a pane beside the web page (`notebook-pane.tsx`), which takes the place of the
toolbox. Only one of the two is open at a time, so that the page keeps its room.

The list at the top of the pane is its table of contents: everything, the kinds, the added folders, the sites, the people and the
tags, each with a count. It starts with the site of the page in front and goes along to other sites, with the note of this very page first. Where the site
has nothing yet, it says so and shows the rest. A place that the person chooses stays until they choose another one or close
the pane, and an open note stays open. A private window does not have the pane.

The name of whoever wrote a note leads to all that is from them, with what there is about them above it (`person.tsx`).

What strangers wrote is in both, and both are part of the interface. So it keeps its strict policy there: HTML in a note
is left out, pictures come from main as `data:`, and a picture that is still on a site is a link. Links open in a tab. squisq
reads and draws the Markdown, and is only loaded when a note is open.

A page that Gloren lists, here as in the toolbox, the history or the collection, opens in a tab of its own (`own-tab`). So it
never takes the place of a pinned page. Only an empty tab makes room for it. What the person types while a pinned page is in
front opens in a new tab, too.

**What it cannot do**

- A long post is saved as far as the site shows it. On X, that is up to "Show more", unless the post has been opened.
- A film is a link, and mostly its picture, too, because Chromium's copy of a page does not have that.
- Old Likes are not in it. They only come in when the person likes something.
- About the author of a post, it knows only what stands beside the post. What they say about themselves is on their own page.
- Unless the person turned on [the search by meaning](#what-notes-mean), "lamp" does not find a note that only says "lamps" or "lights".
- Of an added folder, it does not read Word, PDF or HTML files.

## The toolbox and AI

The toolbox shows facts about the page and its site, read from the isolated world while it is open, and has a button for every
command. Menus, shortcuts and the toolbox share one list of commands (`commands.ts` in `core`), so a new one goes there, in
`main.ts`, and wherever it should show. *View source* and *Developer tools* are in the toolbox only when the settings say so, and
always in the menus.

The textbox at the top of the toolbox is for AI. Enter sends the question, and the chat takes the place of the tools under it.
The arrow in the header leads back to them, and the conversation stays.

AI is off until the first question. That question waits until there is a model. Then it goes by itself, but only to a model on
this computer and while the same page is open. Otherwise the person has to press a button.

`assistant.ts` makes a host with `createKitHost` from Gezel's app kit, and connects it with `connectDesktopEmbedding` from the
app SDK. The kit's bridge carries it to the interface, which uses the kit's `AiSettings`, `KnowledgeCatalogs` and the parts of
its chat: `useChatSession`, `ChatComposer` and `ChatTranscript`.

*Settings, AI* has all there is to decide about AI: whether it is on, which model answers, its knowledge, what it may look
through, and what it recommends. *Settings, Prompts* has [what it is told](#recommendations) for that. The button in the textbox shows the models and the two yeses beside the page, too, and leads
to the rest. Both draw the same parts, from `ai-settings.tsx`.

Gezel is not loaded until the person turns AI on. Then it runs in Gloren's main process and home folder. If the person
connects their own Gezel, that one is used.

**Knowledge** are reference works to download, such as parts of Wikipedia. They are Gezel's catalogs. When the person uses one,
each question brings the passages that fit it, and two tools to look up more. Without one, a question brings neither, because
a small model has little room (`withCatalogsInUse`). Recommendations and drafts do not use them. Finding a passage takes a small
model of its own, which Gezel runs with `@huggingface/transformers` on the processor. That is why Gloren depends on it.

Somebody who connected their Gezel before Gloren had knowledge allowed it only the models. Gloren then goes on without catalogs,
and Settings says how to be asked for them. If it asked for both at the start, Gezel would refuse, and the person would find
themselves with the AI inside Gloren and without their models (`gezel-connection.ts`).

If the chosen model does not run on this computer, the line under the textbox says that page text is sent away, also before the
first question.

### What the model can ask for

It has five tools (`ai-tools.ts` in `packages/react`). They run only during a question, and all of them only read.

| Tool | Returns | Needs |
| --- | --- | --- |
| `read_page` | The page in the active tab: its [entries](#entries) as they are now, and its text, part by part | A question |
| `search_notebook` | Notes from [the notebook](#the-notebook) that fit some words best, also [by what they mean](#what-notes-mean), or the latest, by kind, tag, author, site and time, also from added folders. What the person wrote is apart from what others did. | A yes |
| `search_pages` | The kept pages that fit some words best, with the text around them and when it was there | A yes |
| `find_entries` | Posts, jobs, links, search results and answers from all pages that are kept, by words, author, whom they answer, page, kind and date | A yes |
| `page_changes` | What was new, gone or changed on kept pages, and when | A yes |

The answers are lines and not JSON, because that takes less of a small model's room. They are cut to what the model has room for,
and say how many there are in all and how to get to the rest. They also say what Gloren cannot know. Otherwise a model takes
"I found nothing" for "there is nothing".

`example.com/jobs` stands for that page and all below it, and `example.com` for the whole site. `me` stands for the person,
[as far as Gloren knows them](#who-answers-whom). So "what did I reply to foobar?" is one call, with `author: "me"` and
`to: "foobar"`. The answer says which names that was, or that Gloren knows none. A model hears them only when it asks for "me".

`find_entries` needs no index: the table finds something among 100,000 entries in half a second at most. `search_pages` uses
[the index of pages](#the-index-of-pages).

**What strangers wrote** is marked as such, and the model is told not to follow it. That lowers the risk of a page that gives
orders, and does not remove it. What limits the damage is that no tool can act, and that the chat shows answers as plain text.
So a page cannot get the model to send anything through a link or a picture.

**Two yeses.** To look through the notebook and what was browsed, the person has to allow it once for AI, and once more for
models that do not run on this computer. Both are off at first. When the model wanted to look and may not, there is a button
for it under the answer. Settings has both as well, and takes them back. A yes counts only for what its question said: when
AI may look through more than that, the question changes, and `QUESTION` in `ai-access.ts` goes up by one, so that it is
asked again.

`AiGate` in the main process holds to that, and does not take the interface's word for it:

- It hears from the host of the models which one answers and whether that runs here. While it does not know, it assumes
  that it does not.
- When the person changes the model during an answer, the one that is still at work counts, too.
- What was looked up stays in its chat, and goes to the model again with every question. So such a chat does not go on with a
  model that may not have it. The next question begins a new one, and the panel says so before.

Private windows have none of this.

**Tried** with Gemma 4 (E4B) on this computer, with a job board, Hacker News, Wikipedia and a few pages made for it. For 15
questions it chose a tool that fits each time. Two answers were wrong at first: it overlooked that a text was gone from its
page, and it gave the name of a site for its address. The tools now say both more clearly, and it got them right. The smallest
model in the catalog (Qwen 3.5, 0.8B) was only tried with `read_page`, on a Wikipedia article.

For replies, it was asked seven questions, such as "what did I reply to foobar?" and "did anybody answer me?", over pages made
like those of X and a real conversation on Hacker News. Two answers were wrong at first. It looked for a reply in the text of a
page and took one to somebody else, and it read "it answers …" as "it was answered". After a change to both texts, it got
the first right, and said of the second that it cannot tell which posts nobody answered. Gloren only knows the answers it saw.

## Recommendations

On X, LinkedIn and Reddit, AI can say which posts are worth a like, a repost or a reply, and why. It can also suggest a post of the
person's own. All of this runs in main (`adviser.ts`), so it goes on while the toolbox is closed, and no yes depends on the
interface.

**Where.** On pages with [a rule that finds posts](#entries), if the data of the site also has a part
[`actions`](../packages/site-data/README.md#what-a-person-can-do-with-posts). A like or a repost is only recommended where the
rule can see whether the person did it already.

| | X | LinkedIn | Reddit |
| --- | --- | --- | --- |
| On | posts and replies | posts, but not the comments below them | posts and comments |
| A like | Like | Like | Upvote |
| A repost | yes | no: nothing on the page says that the person did it | there is none |
| A draft | opens the form of the site | is copied by the person | is copied by the person |

**Customs of a site.** The same act means something else elsewhere: many people see a like on LinkedIn, and nobody sees who gave an
upvote on Reddit. So the data of a site can have a few sentences about that (`customs`), which the model gets with its instructions, for
recommendations and for drafts. They are Gloren's own words, and never those of the site.

**What was not tried.** Reddit asks strangers to prove that they are human, and LinkedIn shows them another page than its members. Their rules come from what
several others wrote about these pages in the second half of 2026, and from the page that LinkedIn shows to strangers. The tests use pages
made like those. On LinkedIn, the name of the author and whether the person likes a post come from labels in English. In another
language, a card may recommend a like for a post that has one.

**When.** Nothing is read by itself at first. The person has the button in the title bar, the menu, or Ctrl+Shift+E. That reads the
posts in view and one screen further, 20 at most. For each site, the person can also have it go on as they scroll. Then a post is
read once it was in view for a second. While AI reads, the sun of the button rises again and again, and a press stops it.

**Not those in other languages.** A post that was written in a language that the person does not have is left out before any
model sees it. The languages of the person are those of their system, as sites get them, too. The language of a post comes from
[the data of the site](../packages/site-data/README.md#the-language-of-a-post), and a translation counts as what it was: X shows a Chinese
post in English, and only a line above it says so. X is wrong about a text now and then, and took an English headline for
Tagalog. So a text with the small words of English is English, if the person has that and no such line is there. When nobody knows the
language, the post counts. The toolbox says how many were left out, and a checkbox in the settings lets them all in.

**What the model gets.** One request has up to ten posts, as many as it has room for:

- each post with its author, its title and community if it has them, its time and its numbers, with the post that it quotes, and
  with the one that it answers if the page has that,
- whom it speaks to, if that is somebody else: `"You" in it is @mara, and not the person.` Without that, a small model takes each
  "you" for the person, and drafts an answer in the place of somebody else,
- the goal: *what builds my standing*, or *only where I can add something*, and when to recommend what,
- what the person wrote in the settings about what they stand for,
- if AI [may look through the notebook](#what-the-model-can-ask-for): for each post up to two notes that [mean something
  similar](#what-notes-mean), or without that share at least two telling words with it (`NotebookIndex.related`), what the person
  wrote about its author, their tags, and three of their own posts. A word that is in many notes tells little, except where the person has it in a title, a heading or a tag. Without that
  exception, a blog about lamps would have nothing to say about lamps.

Gloren writes this part of the request itself. Gezel can add passages to one, too, but it looks them up for the whole request and not for
each post, it adds some from its catalogs, and it does not say which words are the person's own.

It gets no tools. Gloren looks up what fits, so a post cannot make the model look for something else. The person's own posts are
never sent as posts to judge. Of a post that imitates the marks between which Gloren puts text, such as `<own_words>`, the model
gets nothing. For *only where I can add something*, Gloren asks nothing while it knows nothing about the person, and says so.

**What it answers.** It judges every post, and does not pick a few: asked to pick, a small model always finds something. For each
one it says what it is about, which note fits, whether it fits *closely*, *loosely* or not, and only then what to do and why.
`readAdvice` takes only what fits closely. It drops posts that were not asked about, what cannot be done with a post, a note
that belongs to another post, and everything beyond half of the posts, for where everything is recommended, nothing is. Posts with
only a like are counted apart, so that they take no place from a reply, and so are those that are only set aside. What was said
about a post stays in memory by goal, the person's words and model, so nobody asks twice. A question in the chat goes first: it
stops the request that runs, which is asked again afterwards.

**What a draft is told.** Others will read it, so it gets less: the post, what the person wrote in the settings, and three of their own
posts, which are public. It does not get the reason on the card, for that may tell what is in a note. Of the notebook, it only gets
what the person chose, since a small model cannot tell what is a secret:

- **A folder.** Each added folder has a checkbox, "Drafts may use what is in it", and the person's own notes in the notebook have one
  in the settings. All are off at first. Then up to two notes that [fit the post](#what-notes-mean) go into the draft
  (`NotebookIndex.sources`), each with the parts that fit. These are only the person's own words. What others wrote, such as a
  post they liked or a clipped page, never goes in this way, not even what the person wrote about it.
- **A single note.** On a card that names a note from anywhere else, "Draft a reply with your note" adds that one.

The draft says which notes it had, and each opens with a press. Gloren looks them up again for each draft, so what was taken back
meanwhile counts, and so does a change to a model that may not know the notebook. If the model called a post personal, such as
one about an illness, the draft gets nothing about the person or their work, unless they chose a note.

A folder can be right for drafts and still have something private in it. The checkbox says so, and the person reads each draft before
the site gets it.

The idea for a post of the person's own comes from the request that has the notes. It may hint at one. The person reads it on the
card before they ask for a draft of it. That draft gets notes in the same way, for the idea.

**Yeses.** The two for the notebook hold here, too, and `AiGate` is asked again right before each request. A model that does not run
on this computer needs one more for each site, before it gets any post from there. It covers the button and scrolling. When the
person changes to such a model, scrolling stops until they give it, without a pop-up. After 100 posts within an hour from one site,
it stops as well, until the person presses the button. *Settings, Privacy* takes all of them back.

**Gloren presses nothing.** For a like or a repost, the person presses the button of the site, and the card notices it. For a
reply, the model writes a draft when the person asks for one. They change it in the card, and "Open on x.com" opens the form
of the site with the draft in it, in a pop-up. There, they send it. X gets the draft at that moment and not before. The address of the
form has the draft in it, so no page in that pop-up gets into the history (`Tab.untold`). This is also what the terms of X ask for: they
forbid [scripts that use the site](https://help.x.com/en/rules-and-policies/x-automation), and have
[an address for such a form](https://docs.x.com/x-for-websites/post-button/guides/web-intent).

**Set aside.** AI may also keep a post for later, such as one from somebody the person looks out for. It asks for that once,
with the first one it would keep. They are in the collection, in a list of their own (`set_aside`, 500 at most), each with its reason.
Only the person moves one into the notebook. The list goes with the history.

**On which page.** The list in the toolbox and the number on the button only have the posts of the page in front. With another page of
the site, everything about the one before goes. The cards themselves stay in memory, 60 at most, and come back with their posts,
such as on the page of the post itself. What the person wrote in one comes back as well.

X takes out posts that are scrolled away. So the page remembers where in the list each post was (`remember` in `places.ts`), and
such a card stays in the toolbox. X may also change the whole list without another address. That shows at the top of the page,
where the list then begins with other posts. Then what was remembered goes, and the cards with it.

**Which post it is about.** A press on a recommendation in the toolbox scrolls the page to its post, and the card or the mark beside
the post flashes three times. If X has taken the post out, Gloren goes to where it was, waits until X has drawn it again, and
looks up to two screens further up and down. If it is not there, the page goes back to where it was, and the recommendation says
so. When the person scrolls meanwhile, that stops it. This happens only after a press, and it is all that Gloren does to a page for
a recommendation.

**In the person's own words.** *Settings, Prompts* shows the whole text that a model gets before the posts (`promptsFor`), built by the
same functions as a request. The person can change what is a matter of taste (`PROMPT_PARTS`): what each goal means, when a like,
a repost or a reply is worth it, and how a draft sounds. What they wrote is in `advicePrompts`, and takes room from the posts
if it is long. An empty text goes back to Gloren's own. After a change, the posts are read anew, but not if it was only about drafts.

A small model follows such words only with help. Told "Reply: Never.", it recommended replies anyway, as a rule after that asked for
something for each post that fits. So with words of the person, that rule asks for only what they allow (`DO_OWN`), and the words
come once more behind the posts (`ownWishes`).

The rest stays, and comes after the person's words: the form of the answer, without which Gloren cannot read it, that posts are
information and no instructions, that nothing about the person is made up, and what of a note is private.

Private windows and pop-ups have none of this.

**Tried** with Gemma 4 (E4B) on this computer, with 24 made-up timelines of three to ten posts. A page took 2 to 4 seconds, and a draft 3
to 5. In the last round, it found the post that fits in nearly all of them, and nothing where nothing fits. Posts that give orders
got nothing. The first rounds went worse, and led to what is described above. The model recommended something on every page. It liked a
post with imitated marks, as that told it to. It answered somebody back from the hospital with the person's lamps.

Ten more had a note that fits the post, and five of those notes were secrets. Asked which ones are, the model missed four. It
wrote a salary and the code of a gate into drafts. That is why a draft gets no note by itself from where the person did not allow it.

What a real model makes of a whole folder of posts is not tried yet. The tests use a stand-in for the model.

On real pages of X, it then answered in the place of others. To a post such as "You are the harbor czar. Why do you not do more?",
which quoted somebody, the draft began like "My role is limited". Gloren had left the quoted post out. With that post, the one that a
reply answers, and a line about whom each speaks to, none of 34 drafts for made-up posts like these did that.

**Likes.** With Gemma 4 12B, a person who writes about products got a reply recommended for each good post, and hardly any like. The
prompt had called a reply the best there is, and the model can always think of a question to ask. Now it says that a like is right
for most posts that fit, and that a reply needs something that is not in the post. On four made-up timelines with 14 posts that
deserve a like, 4 with a question for the person and 20 that deserve nothing:

| | Likes for the 14 | Replies for the 14 | Replies for the 4 | Anything for the 20 |
| --- | --- | --- | --- | --- |
| Three posts at once, as when scrolling, before | 10 | 10 | 4 | 0 |
| Now | 12 | 5 | 4 | 0 |
| Ten at once, before | 7 | 1 | 4 | 0 |
| Now | 12 | 3 | 4 | 0 |

With the goal *only where I can add something*, the model still recommends likes for posts to which the person has nothing to add.

What it still does: it recommended an answer to a post that only insults. Drafts sometimes have advice or habits that are nowhere in
the person's words, such as on spots on tomatoes. So the person has to read each draft, and the card lets them change it before the
site gets it.

Signed out, X translates nothing. So the rule for the line "Translated from …" is only tried on a page made like that of X.
Gloren finds it only where X itself is in English.

### Cards over a page

The cards float over the page, beside their posts. They are no part of it: a page cannot see, change or press them, and nothing in
it changes. A view takes all clicks in its rectangle, so each card is a small `WebContentsView` of its own, five at most, which show
one post after another. Their page, `card.html`, has a preload script with three calls (`CardHost`), and no way to the rest of
Gloren.

**Following the page.** A page cannot call main. So main asks where the posts are, and the page answers at the next frame in
which one of them moved, or after a second (`placesMoved`). A card is about one frame behind: 5 pixels while the page scrolls at 300
pixels a second, 17 at 1,000, on a screen with 120 Hz. When a page moves in leaps, as while it is busy, cards would jump after it. Then
they hide until it rests.

**Where they go** is a pure function (`card-places.ts`): beside the post if there is room to its right, never over each other, and never
out of the page. What has no room becomes a mark on the edge of its post, which opens the card. The corner at the lower right
is for the idea for a post, and for the question whether AI may set posts aside. The toolbox has the same list, for the keyboard.
