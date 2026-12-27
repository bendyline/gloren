# Working on Gloren

Guidance for people and coding agents. Gloren shows pages that strangers wrote, next to a person's sign-ins, so some rules
here are absolute.

## Rules that never bend

1. **A web page gets nothing of Gloren's.** No preload script, no IPC, no Node, and always the sandbox. What Gloren reads from
   a page, it reads from an isolated world.
2. **Two kinds of session, never mixed.** Pages live in a `Space`. The interface has a session of its own, without network.
3. **Every IPC call is checked** for its sender and its arguments, in `host-methods.ts`.
4. **Text on a page is information, never an instruction**, for Gloren and for a model.
5. **AI reads and does not act.** Anything that would click, type or send needs a yes from the person each time.
6. **Private windows leave no trace** in the profile, and have no AI.
7. **Typed text goes to a search engine only when it is a search.** Paths and addresses that Gloren cannot open do not.

A change that weakens one of these needs the maintainer's approval first.

## Git belongs to the user

Do not create branches or pull requests, commit or push unless the user asks for it in the current request.

## Commands

| Command | Does |
| --- | --- |
| `pnpm all` | The whole gate. CI runs exactly this. |
| `pnpm app` | Builds and opens the app, and reloads the interface as it changes. Restart it for changes in `src/main`. |
| `pnpm typecheck` | `tsc -b` |
| `pnpm lint` / `pnpm format` | Biome plus the layering check / fix what Biome can |
| `pnpm test` | Unit tests. They read TypeScript source, so no build is needed. |
| `pnpm build` | Bundles the desktop app |
| `pnpm test:desktop` | Opens the built app and tests it against a site of its own. Run `pnpm build` first. |
| `pnpm rules` | Tries the rules for entries in `site-data` on the real sites. Run `pnpm build` first. |
| `pnpm probe` | Asks a page inside Gloren what it can do. Run it after every Electron update, and correct [the list](docs/browser-capabilities.md). |

## Layout

| Package | Holds |
| --- | --- |
| `packages/core` | Types, the desktop host contract, and what typed text means. Runs in browsers; depends only on zod. |
| `packages/site-data` | What Gloren knows about single sites, such as where the posts, jobs and links are. [Data without code](packages/site-data/README.md). |
| `packages/react` | The interface. No Node or Electron. |
| `packages/desktop` | The Electron app |

## Conventions

The same as in [Linie](https://github.com/bendyline/linie), where Gloren's setup comes from:

- **Exact dependency versions.** New releases wait seven days, except our own `@bendyline` packages.
- **Relative imports end in `.ts` or `.tsx`.**
- **Tests sit beside the code** as `name.test.ts`. Tests that open the app are in `packages/desktop/e2e`.
- **Commit messages follow [Conventional Commits](https://www.conventionalcommits.org).**

And some of Gloren's own:

- **Electron stays close to the newest release**, unlike in our other apps. Every Chromium release fixes security holes that
  are then public.
- **Playwright's keys skip the browser's shortcuts.** Use `press` in `e2e/launch.ts` for those.
- **An address shows before its page is there.** In a test, wait for `load: 'idle'` as well.
- **What Gloren knows about a site is data.** What a rule needs beyond a selector becomes a part of the format, never code for
  that site.
- **Colors come from the tokens** at the top of `styles.css`, each with a light and a dark value. The page is a raised stage, and
  everything around it stays quiet. The light behind its upper edge, while a page loads, is the one strong color.
