# NexoOS

A desktop environment that runs entirely in the browser: real window management, workspaces, a
persistent virtual disk, and apps that share it. No virtual machine, no server and no account.

![Text Editor and Terminal side by side on the NexoOS desktop](docs/images/desktop.png)

NexoOS is a [Nexo Labs](https://github.com/fartingmaster9999) project, inspired by the GNOME desktop.
It is a desktop environment, not an operating system kernel. The terminal is a simulated shell, and says so.

## Run it

Needs Node 22.18 or newer.

```sh
npm ci
npm run dev        # http://127.0.0.1:5273
```

To try the production build, with offline support:

```sh
npm run build
npm run preview    # http://127.0.0.1:4273
```

## What works

**Desktop**

- Windows that move, resize, minimize, maximize, stack, tile to halves and quarters, and stay on top. Drag the line
  between two tiled windows to resize both, or rest the pointer on the maximize button to choose a layout
- Up to six workspaces, with windows you can send between them
- Activities overview with live windows, an app grid, and one search box that finds apps, files and the text inside
  them, does sums, and runs commands such as "tile all windows" or "turn on night light"
- Undo for file operations, settings, timers and window layouts, and earlier versions of files you save over
- Quick Look: press `Space` on a file to see inside it
- Routines that bring back a set of windows in their places
- Dock on the left or bottom, with pinning, running indicators, resizing and auto-hide
- Calendar, grouped notifications that survive a reload, timers, focus sessions, do not disturb, and quick settings
- Context menus, drag and drop, and a keyboard window switcher
- Open windows return after a reload
- Phones get full-screen windows and tap-to-open

**Apps**

| App | What it does |
| --- | --- |
| Files | Browse, search names and contents, rename, copy, move, trash and restore, with thumbnails and a details pane. Import from and download to your computer |
| Terminal | Simulated shell on the same files, with pipes, redirection, variables, globs, completion, and history you can search. `nexo` controls the desktop |
| Text Editor | Plain text and code with syntax colors, line numbers, find and replace, a Markdown preview, version history, and a warning when a file changes elsewhere |
| Notes | Autosaving notes, stored as ordinary text files |
| Calculator | Expressions with a real parser (never `eval`), history and keyboard entry |
| Browser | Opens sites that allow embedding, and HTML files from your disk, in a sandbox |
| System Monitor | Open apps and their size on the page, measured frame rate, memory and disk activity, and storage use |
| Clock | Timers that run without the window, focus sessions, stopwatch and world time |
| Sketch | Draw, mark up pictures, and save them as PNG files |
| Settings | Wallpaper, accent, dock, desktop, accessibility, storage, backup and restore |
| Arcade | A placeholder for the Nexo Labs arcade, with one playable game |
| Nexo AI | Turns a request such as "put Files and Notes side by side" into steps, shows them, and runs them when you agree. It follows rules on your device. No language model is connected, and the window says so |

![The Activities overview](docs/images/overview.png)

## Keyboard

| Keys | Action |
| --- | --- |
| `Ctrl+Space` | Activities and search |
| `Ctrl+Shift+Space` | All apps |
| `Ctrl+Alt+T` | Terminal |
| ``Alt+` `` | Switch windows |
| `Alt+Shift+←` `→` `↑` `↓` | Tile left, tile right, maximize, minimize |
| `Alt+Q` | Close window |
| `Ctrl+Alt+←` `→` | Previous or next workspace |
| `Ctrl+Alt+Shift+←` `→` | Take the window along |
| `Ctrl+Alt+D` | Show the desktop |
| `Alt+Shift+Enter` | Tile all windows |
| `Ctrl+Z` `Ctrl+Shift+Z` | Undo and redo, in Files and on the desktop |

Browsers keep `Super` and `Alt+Tab` for themselves. In full screen, browsers that support keyboard
lock let NexoOS use those too. The full list is in Settings > Keyboard.

## Your files

Files live in IndexedDB, in this browser, on this device. NexoOS has no backend and uploads nothing.

- Clearing the browser's site data deletes them. Use **Settings > Storage** to export a backup or ask
  the browser to protect them.
- The virtual disk holds 500 MB and one file can be up to 64 MB. The browser may allow less.
- Earlier versions of files count towards that, and make way first when it is full. They can be turned off or cleared there.
- In a private window, files last only until the window closes.

The Browser app loads the address you type directly from that site, which sees an ordinary visit.

## Development

| Command | Purpose |
| --- | --- |
| `npm run check` | Type check, lint, license notices, unit and integration tests |
| `npm run test:e2e` | Browser tests in Chromium, including CDN failure, upgrades and offline use |
| `npm run test:e2e:all` | The same in Chromium, Firefox and WebKit |
| `npm run perf` | Measure the build in `dist/` |
| `npm run build` | Self-hosted production build |
| `npm run build:cdn` | Build that loads its code from the pinned CDN release |
| `npm run verify:builds` | Make both builds twice, and check that they are complete and identical |
| `npm run headers:nginx` | Print nginx rules with the security headers for the build in `dist/` |
| `npm run release` | Tag a release locally. Publishes nothing |
| `npm run notices` | Refresh third-party notices after changing dependencies |

Browser tests need `npx playwright install` once. With `PW_CHANNEL=chrome`, the Chromium tests use installed Chrome.

- [Architecture](docs/ARCHITECTURE.md): how the layers fit, and how to add an app
- [Security review](docs/SECURITY-REVIEW.md): the 36 actions, what can start them, and what was fixed
- [Delivery](docs/DELIVERY.md): hosting, the CDN, offline support and releases

## Known limitations

- Tested in Chromium, Firefox and Playwright's WebKit, on Windows and Linux. Safari itself, on a Mac or an iPhone,
  has not been tested. That matters most for holding a finger to open a menu, the on-screen keyboard, and sound. The file dragging tests skip WebKit on Windows, which has no custom drag data.
- Many websites refuse to be embedded, so the Browser app cannot show them. It offers a real tab instead.
- The terminal runs a small set of built-in commands. It cannot run programs or reach a network.
- `grep` matches plain text, not regular expressions. `sh` runs a file of commands, without loops or conditions.
- Nexo AI understands a fixed set of requests, in English. It asks when it is unsure, and cannot hold a conversation.
- Timers ring only while NexoOS is open. Otherwise it says what was missed the next time.
- Safari may play no sound when a timer ends, and phones may pause the page, so a timer can be late there.
- Phones can close a page in the background without warning. Notes are saved first. Unsaved text in Text Editor is lost.
- Undo lasts until the page is closed or restarted, and each tab has its own.
- Version history stays, up to 20 versions of a file. A backup holds the home folder only: no versions, settings or routines.
- Two tabs share files, timers, routines and notifications, but not windows. The last tab to change its layout decides what is restored.
- There is no sync between devices.

## License

[MIT](LICENSE), copyright 2026 Nexo Labs. Bundled third-party software and fonts keep their own licenses,
listed in [third-party-notices.txt](public/third-party-notices.txt).
