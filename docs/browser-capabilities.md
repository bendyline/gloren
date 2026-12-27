# Browser capabilities

What Electron gives a browser, and what it lacks. Measured on 26 December 2026 with Electron 45.8.2 (Chromium 156) on Windows
11, with `pnpm probe` and the tests in `packages/desktop/e2e`. macOS and Linux have not been tried.

## The three that matter most

1. **Cookies are not encrypted on disk.** Chrome encrypts them with a key from the system. Electron does so only in a packaged
   app with the `EnableCookieEncryption` fuse. In a build from source, any program of the same user can read them and use the
   person's sign-ins.
2. **Nothing warns about dangerous sites or downloads.** Safe Browsing is a service of Google's that is part of Chrome, not of
   Chromium in Electron. Windows does mark downloaded files as coming from the web, so SmartScreen still checks programs.
3. **Electron is behind on security fixes.** It follows Chromium's stable releases, and Gloren then has to follow Electron.
   A browser that is a few weeks old has publicly known holes.

## Works

| | |
| --- | --- |
| Pages, tabs, history | Back and forward lists survive a restart. Tabs load when first shown. |
| Cookies, localStorage, IndexedDB, Cache, service workers | All survive a restart, in Gloren's own folder |
| Private windows | A session in memory. Tested to share nothing, and to forget. |
| Pop-ups that sign in | `window.opener`, `postMessage` and `window.close` work, in a window that shows whose it is |
| Real sites | Wikipedia, GitHub, YouTube, X, Cloudflare and Google's sign-in page load without complaint. Nobody signed in. |
| Full screen | A page can fill the screen, and gives it back |
| Downloads | Pause, resume, cancel |
| Video and audio | H.264, AAC, HEVC and AV1 |
| PDF | Chromium's own viewer |
| Passkeys and security keys | The browser says it can use Windows Hello and phones. Not tried with a real account. |
| Server sign-in, certificates that are not valid, crashed pages | Each has a screen or a bar |
| WebGL2, WebGPU, WebRTC, file pickers | Present |

## Works, with something to know

| | |
| --- | --- |
| How a site sees Gloren | As Chrome, with `Gloren/0.1` at the end, as Edge adds `Edg/`. Electron leaves out the `Sec-CH-UA` headers that go with it, so Gloren adds them. |
| Languages | The header is as in Chrome (`en-US,en;q=0.9`). In the page, `navigator.languages` has only `en-US`. |
| Passkeys offered as a page loads | Chrome lists them quietly in the name field. Electron says it can, and has no such list, so Windows opens its dialog instead, as for x.com when signed out. Pages that Gloren checks by itself cannot ask at all. |
| Load progress | Electron tells the step (waiting, receiving, rendering) and no percentage. The bar creeps in between. |
| Pop-ups without a click | Electron lets them all through. Gloren blocks them, by when the person last clicked or typed. |
| Session cookies | Gone after a restart, as the standard says. Chrome keeps them when it restores tabs, so some sites will ask to sign in again. |
| Certificates | A person can go past a bad certificate. Chrome refuses that for sites with HSTS, but Electron does not tell which those are. |
| Spelling | Chromium downloads the dictionaries from a Google server, except on a Mac |

## Does not work

| | Why |
| --- | --- |
| Permission state "not asked yet" | Electron knows only yes and no. Before any question, a page sees `denied` for notifications and location. A page that asks anyway gets the question, but many look first and then stay silent. |
| Protected video and music (DRM), as on Netflix, Spotify and in the player of CNN | Electron has no Widevine. castLabs makes a version that has it. |
| Push messages | `push service not available`. Notifications of an open page work. |
| `window.prompt()` | Electron does not have it. It throws. |
| Sharing the screen | Refused, until Gloren has a list to choose from |
| USB, serial, HID, Bluetooth | Refused, for the same reason |
| Saved passwords, filling in forms | Part of Chrome, not of Chromium |
| Extensions | Electron loads some that are unpacked, without the Chrome Web Store. Gloren does not use this. |
| Chromium's built-in AI (`LanguageModel`) | Says `unavailable` |
| Files on this computer (`file:`) | Refused on purpose for now |

## Not known yet

- **Signing in to Google.** Google refuses some browsers that are built into other apps, and may take Gloren for one. Its page
  loads, but the check comes after the email address, so this needs a real account.
- **Sites that keep bots out**, such as those behind Cloudflare. A normal start shows `navigator.webdriver` as `false` and the
  headers now fit the user agent, but only real use will tell.
- **Location** may need a key for Google's service.
