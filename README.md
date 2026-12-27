# Gloren

A web browser with AI that runs on your own computer. *Gloren* is Dutch for the first light of the day.

**Status: prototype.** You can browse with it. Do not make it your main browser yet: a source build keeps cookies
unencrypted on disk, and nothing warns you about dangerous sites. [What works and what does not](docs/browser-capabilities.md)
has the full list.

## What it does

- **Browses** like Chrome or Edge, because it is built on the same engine: tabs down the left side with the pinned ones on
  top, an address bar that searches, back and forward, downloads, history, find, zoom, printing, private windows,
  pop-ups that sign you in, and permissions that ask first.
- **Has a notebook.** Click the star, and the page is saved as Markdown with its pictures. Like a post on X, and it is saved,
  too, after Gloren asked once. You can write about each, add tags and search them all. It is a folder of plain files in
  `~/.gloren`, which any program can read. Move it into OneDrive or iCloud, and your other computers have it.
- **Keeps everything else in one folder of its own**: cookies, cache and site data, and beside them a database with history
  and decisions. Nothing is shared with other browsers.
- **Remembers how pages changed**, if you want it to. It keeps the last 50 versions of each page you visit, shows what is new and
  what is gone, and opens a page as it was. It can also check a page by itself and tell you when it
  changes, as a stranger or, on sites where you allow it, with your sign-in.
- **Collects posts, jobs and links** from those pages, on the few sites it knows so far: X, job boards by Greenhouse and Hacker
  News. You can search them, see all by one author, and hear of "2 new jobs, 1 gone" instead of a page that changed somehow.
  It shows them as text, or as they looked on their page. On X and Hacker News, it also knows who answers whom and which
  account is yours, so it can show what you replied to somebody.
- **Has a toolbox** beside the page, with what there is to know about the page and its site, and every tool in one place.
- **Can use AI**, from a textbox at the top of the toolbox. It is off until you ask something. It runs through
  [Gezel](https://gezel.com), either inside Gloren or with the Gezel you already have. It can read the page you ask about.
  If you allow it, it can also look through your notebook and what you browsed before, for questions such as "where did I
  read about that lens", "which jobs are gone since Monday" or "what did I reply to electronjs". Models that do not run on
  your computer need a yes of their own for that. It cannot click, type or send anything.

## Try it

You need Node.js 24 or newer.

```bash
corepack enable
pnpm install
pnpm app
```

The first start downloads Electron. Models are only downloaded when you add one in the toolbox.

## More

- [Architecture](docs/architecture.md): the parts, and what keeps pages away from them
- [Browser capabilities](docs/browser-capabilities.md): what Electron gives a browser, and what it lacks
- [Roadmap](docs/roadmap.md): what comes next, and what has to be decided
- [Working on Gloren](AGENTS.md): commands and conventions

MIT licensed. The font is Hanken Grotesk, under the
[SIL Open Font License](packages/react/src/fonts/LICENSE-HankenGrotesk-OFL-1.1.txt).
