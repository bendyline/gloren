# Roadmap

The prototype shows that Electron can carry a real browser. This is what I would do next, in order.

## 1. Safe enough to use every day

These come first, because the person's sign-ins are at stake.

- **Installers with Electron's fuses set.** `EnableCookieEncryption` is the one that matters most: without it, cookies are
  readable to every program of the same user. It only works in a packaged app, and turning it on later is one-way.
- **Updates within days** of a Chromium release.
- **A list of dangerous sites.** Electron has no Safe Browsing.
- **The missing permission state** (see [browser capabilities](browser-capabilities.md)). Many sites never ask for
  notifications, because they are told that the answer is already no.
- **Sign-in with the big providers**, tested with real accounts.

## 2. What people will miss

Passwords (a store of our own, or filling from a password manager), screen sharing, choosing USB and Bluetooth devices,
importing from Chrome or Edge, several profiles, dragging a tab into another window, being the system's default browser.

DRM (Netflix, Spotify, videos on CNN) needs the Electron build of castLabs, and apps signed by their service. Extensions work only in part, and catching up with
Chrome is not realistic.

## 3. What Gloren is for

**Remembering pages.** Gloren keeps [versions of pages](architecture.md#versions-of-pages) and can check pages by itself. Next, in
order:

- **Rules that stay right.** Gloren knows the [posts, jobs and links](architecture.md#entries) of three sites. Sites change, so
  this needs a run of `pnpm rules` every day that says which rule broke, and saved pages to test a new one against.
- **Site data that arrives without a new Gloren.** `packages/site-data` becomes a release of its own, and Gloren downloads it. It
  has to be signed, and always the whole set: asking for the data of one site would tell which sites somebody visits. A set
  that finds less than the one before should not replace it.
- **Fonts in old versions.** Chromium leaves them out when it saves a page. Gloren could add those that the page has loaded.
- **Search by meaning.** [The index of pages](architecture.md#the-index-of-pages) finds words. `@bendyline/gezel-retrieval` can
  also compare meanings, which needs a small model of its own for that, on this computer. The index could also have a
  search page for people. Now only AI uses it.
- **More kinds and sites.** Prices, articles, videos. Many pages declare such things in `data.json`, which needs no rule for
  the site. For the others, a model could draft a rule, and a person check it.
- **A page for a person.** What somebody wrote lately, on all sites, with what you and they answered each other. Gloren has
  [all it takes](architecture.md#who-answers-whom) for one site. That two accounts are the same person, somebody has to say.
- **A rule for bank and health sites.** Many ask browsers not to store their pages, and Gloren follows that. Not all do.
- **Less noise** on sites without a rule. A page that shows a counter changes at every check. The person could choose the part
  that matters.

**The notebook.** Gloren keeps [what the person likes and remembers](architecture.md#the-notebook), and they can write about it.
Next, in order:

- **Highlights.** Mark a sentence in a saved page, or on the page itself, with a remark. In the file, they are quotes in the
  person's part. This waits for the squisq release after 2.15.2: `readQuotes` and `addQuote` for the file, `selectedQuote` and
  `useQuoteHighlights` for the page of the notebook.
- **AI that sorts.** It would suggest tags, links between notes and short summaries. "AI reads and does not act" is a
  [rule that never bends](../AGENTS.md), so nothing is written before a yes. Notes that it adds by itself need another rule first.
- **Old Likes**, taken from the person's own list on the site while they look at it. Upvotes on Hacker News.
- **Search by meaning**, as for pages. The notebook is small enough to begin with it there.
- **An editor** that shows headings and lists while one writes. squisq's needs rights that the interface does not have.

**Helping with a site.** On X, for example, suggesting replies that fit the conversation and how the person writes. The rules
find the posts, and which of them are the person's; the text box needs a rule, too. Gloren should fill in a draft and leave
the sending to the person. That is also safer with the terms of many sites, which forbid automation.

**Acting on a page.** Clicking and typing for the person is where a hostile page becomes dangerous: it can write instructions
for the model. It needs a plan the person approves, limited to one site, with a question before anything is sent or bought.

## To decide

1. **Should Gloren send the page in front to cloud models without asking?** Now it warns. For all that was browsed before, it
   needs a yes. It could also ask for each site, or refuse.
2. **Where should Gezel run?** Now in the main process, as in DocBlocks. Linie has a process of its own for it, so a crash in
   the engine would not close the browser. I would move it there before the first release.
3. **Which search engine is the default?** DuckDuckGo for now.
