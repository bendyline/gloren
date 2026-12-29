# Roadmap

The prototype shows that Electron can carry a real browser. This is what I would do next, in order.

## 1. Safe enough to use every day

These come first, because the person's sign-ins are at stake.

- **Installers with Electron's fuses set.** `EnableCookieEncryption` is the one that matters most: without it, cookies are
  readable to every program of the same user. It only works in a packaged app, and turning it on later is one-way.
  They should leave out what `onnxruntime-node` brings for other systems, which is most of its 288 MB.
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

- **Rules that stay right.** Gloren knows the [posts, jobs, links and search results](architecture.md#entries) of eight sites. Sites
  change, so this needs a run of `pnpm rules` every day that says which rule broke, and saved pages to test a new one against. It
  cannot see Google and Reddit, which send strangers away, or LinkedIn as its members see it. The rules for these, and for what the AI
  of Bing says, come from what others wrote about these pages, and still have to be tried on them.
- **Site data that arrives without a new Gloren.** `packages/site-data` becomes a release of its own, and Gloren downloads it. It
  has to be signed, and always the whole set: asking for the data of one site would tell which sites somebody visits. A set
  that finds less than the one before should not replace it.
- **Fonts in old versions.** Chromium leaves them out when it saves a page. Gloren could add those that the page has loaded.
- **Search by meaning.** [The index of pages](architecture.md#the-index-of-pages) finds words. The notebook also compares
  [what notes mean](architecture.md#what-notes-mean), and pages could be read in the same way. There are far more of them: the text of
  4,000 pages would take the model hours. The index could also have a search page for people. Now only AI uses it.
- **More kinds and sites.** Prices, articles, videos. Many pages declare such things in `data.json`, which needs no rule for
  the site. For the others, a model could draft a rule, and a person check it.
- **A page for a person.** What somebody wrote lately, on all sites, with what you and they answered each other. Gloren has
  [all it takes](architecture.md#who-answers-whom) for one site. That two accounts are the same person, somebody has to say. The
  [notes about people](architecture.md#what-goes-in) in the notebook would be the place for that.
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
- **What people say about themselves**, taken from their own page when the person visits it. That needs a part in the data of a
  site that says where it is.
- **Old Likes**, taken from the person's own list on the site while they look at it. Upvotes on Hacker News.
- **[Meaning](architecture.md#what-notes-mean) in other languages.** The model knows English only. Gezel has another one for many
  languages, which it does not offer to apps yet.
- **More kinds of files in added folders**, such as Word and HTML. Gloren would read them, and not write in them.
- **An editor** that shows headings and lists while one writes. squisq's needs rights that the interface does not have.

**Helping with a site.** On X, LinkedIn and Reddit, Gloren [recommends](architecture.md#recommendations) which posts to like, repost or
answer, drafts replies, and leaves the pressing to the person. Next, in order:

- **More of LinkedIn and Reddit.** The comments below a post on LinkedIn, what somebody quotes there, and Reddit in its old design.
- **More sites.** Threads, Bluesky, Hacker News. Each needs rules that find its posts, and the address of its form for a
  reply. Where a site has no such address, the person copies the draft.
- **Learning from what the person does.** What they dismiss, and which drafts they change, says more than a text in the settings.
- **What they browsed as context.** Now it is only the notebook and their own posts. A page they read last week could be the reason
  for a reply, too.
- **The conversation around a post.** The model sees each post alone. On the page of a post, it could see what others answered.

**Acting on a page.** Clicking and typing for the person is where a hostile page becomes dangerous: it can write instructions
for the model. It needs a plan the person approves, limited to one site, with a question before anything is sent or bought.

## To decide

1. **Should Gloren send the page in front to cloud models without asking?** In the chat it warns. For all that was browsed before,
   it needs a yes, and for recommendations one for each site. The chat could ask for each site as well, or refuse.
2. **Where should Gezel run?** Now in the main process, as in DocBlocks. Linie has a process of its own for it, so a crash in
   the engine would not close the browser. I would move it there before the first release.
3. **Which search engine is the default?** DuckDuckGo for now.
