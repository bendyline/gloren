# Architecture

Gloren is an Electron app with three parts that trust each other as little as they can.

```text
Main process ── owns windows, tabs, the profile and Gezel
 │
 ├─ Interface (app://gloren)        its own session, in memory, no network
 │    tabs, address bar, built-in pages, toolbox
 │    talks to main over IPC, checked call by call
 │
 └─ Web pages, one view for each tab    the session of a Space
      sandboxed, no preload, no IPC
```

## A window

A window is a `BaseWindow` with the interface filling it and the page of the active tab on top. The page has a stage with
rounded corners and a shadow, raised above a quiet frame: the title bar with navigation and the address, the tabs down the
left side, and the toolbox at the right. The interface draws the frame and the shadow, and measures how much room they take
(`setInsets`). Main puts the page there, so resizing does not wait for the interface. The tabs are as wide as the person drags them
(`pane-size.ts`), or a toolbar of icons.

A page is a native view and always covers what is below it. So when a list hangs over the page, such as the suggestions,
main puts the interface on top (`setOverlay`). It is transparent where the page is, and nothing seems to move. All menus are
the system's own, which lie on top anyway.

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
| `notebook.ts`, `notebook-index.ts` | The folder with the notes, and the index of them |
| `note-file.ts`, `note-content.ts`, `note-names.ts` | What a note looks like, and how a page becomes one |
| `index-thread.ts`, `index-loop.ts`, `live-search.ts` | What both threads with an index share |
| `assistant.ts` | Gezel, through its app kit |

Only what is in `src/page` runs in a web page, always in the isolated world. It is built into two files. `reader.ts` turns
the page into Markdown and follows the rules for the site (`entries.ts`, `answers.ts` for whom a post answers, and `marks.ts`
for what the person likes). `capture.ts` takes out what there is to read, with its pictures, when the person remembers a page.

## The profile

All of it is in `profiles/default` in the app's data folder. *Settings, About* shows where that is.

| | Holds | Owner |
| --- | --- | --- |
| `web/` | Cookies, HTTP cache, localStorage, IndexedDB, service workers | Chromium, through `session.fromPath` |
| `gloren.sqlite` | History, which pages are remembered, icons, permissions, downloads, settings, open tabs | `ProfileStore` |
| `pages/` | Versions of pages, as files, and `versions.sqlite` with the list of them and all entries | `PageArchive` |
| `pages/search.sqlite` | [The index of their text](#the-index-of-pages). It can be deleted, and is then made again | `PageIndex` |
| `notebook.sqlite` | The index of [the notebook](#the-notebook), whose notes are elsewhere. It can be deleted, too. | `NotebookIndex` |
| `gezel/` | The grant from the person's Gezel, and the engine and models that run inside Gloren | Gezel's SDK |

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
| `entries.json` | The posts, jobs or links on the page, on a site with a rule | Comparing, code and AI |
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
- *Settings, What you decided about sites* lists these sites, and takes the yes back.

A stranger, a check with the sign-in and the person each see another page. So each of them is only compared with itself.

**Showing an old version.** It opens in a window of its own, where scripts are off. Its session has no network: every request is
answered from the archive or not at all. A link opens in the browser, and only after a click.

A page chooses every word in these files. Whatever reads them has to treat them like `read_page` does: as information.

## Entries

Lines are a poor way to say what happened on a page that is a list. So for some sites, Gloren knows what the page is a list
of. An **entry** is one post, job or link, with its author, title, place, time and so on.

**Rules say where they are.** `packages/site-data` has a file for each site, and its rules for entries are one part of that:
selectors for the item, for what tells it from all others, and for its fields. Other things that Gloren should know about a
site get a part beside them. [Its guide](../packages/site-data/README.md) explains the format. A rule is data and never
code, also with rules that will come from elsewhere in mind. A bad one can find the wrong text, or slow a page down. It
cannot click, load or send anything.

The kinds and their fields are in `core`, so a post is a post wherever it comes from. A file with another `format`, an unknown
kind and an unknown field are skipped, so newer rules do not harm an older Gloren.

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

### Showing a note

`gloren://notebook` is a page of the interface, and what strangers wrote is in it. So the interface keeps its strict policy
there: HTML in a note is left out, pictures come from main as `data:`, and a picture that is still on a site is a link. Links
open in a tab. squisq reads and draws the Markdown, and is only loaded when a note is open.

**What it cannot do**

- A long post is saved as far as the site shows it. On X, that is up to "Show more", unless the post has been opened.
- A film is a link, and mostly its picture, too, because Chromium's copy of a page does not have that.
- Old Likes are not in it. They only come in when the person likes something.

## The toolbox and AI

The toolbox shows facts about the page and its site, read from the isolated world while it is open, and has a button for every
command. Menus, shortcuts and the toolbox share one list of commands (`commands.ts` in `core`), so a new one goes there, in
`main.ts`, and wherever it should show.

The textbox at the top of the toolbox is for AI. Enter sends the question, and the chat takes the place of the tools under it.
The arrow in the header leads back to them, and the conversation stays.

AI is off until the first question. That question waits until there is a model. Then it goes by itself, but only to a model on
this computer and while the same page is open. Otherwise the person has to press a button.

`assistant.ts` makes a host with `createKitHost` from Gezel's app kit, and connects it with `connectDesktopEmbedding` from the
app SDK. The kit's bridge carries it to the interface, which uses the kit's `AiSettings` and the parts of its
chat: `useChatSession`, `ChatComposer` and `ChatTranscript`.

Gezel is not loaded until the person turns AI on. Then it runs in Gloren's main process and home folder. If the person
connects their own Gezel, that one is used.

If the chosen model does not run on this computer, the line under the textbox says that page text is sent away, also before the
first question.

### What the model can ask for

It has five tools (`ai-tools.ts` in `packages/react`). They run only during a question, and all of them only read.

| Tool | Returns | Needs |
| --- | --- | --- |
| `read_page` | The page in the active tab: its [entries](#entries) as they are now, and its text, part by part | A question |
| `search_notebook` | Notes from [the notebook](#the-notebook) that fit some words best, or the latest, by kind, tag, site and time. What the person wrote is apart from what others did. | A yes |
| `search_pages` | The kept pages that fit some words best, with the text around them and when it was there | A yes |
| `find_entries` | Posts, jobs and links from all pages that are kept, by words, author, whom they answer, page, kind and date | A yes |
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