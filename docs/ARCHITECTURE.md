# Architecture

```
src/apps/      Applications, each in its own lazily loaded bundle
src/shell/     What you see: panel, dock, desktop, windows, overview
src/parts/     Pieces of the shell that load after it has started
src/system/    Services: settings, launching, sessions, notifications, files, undo, timers, routines
src/wm/        Window manager            src/fs/   Virtual filesystem
src/ui/        Menus, dialogs, icons     src/theme/ Colors, type, wallpapers
delivery/      Build plugin, CDN loader, service worker and security headers
scripts/       Building, checking and releasing
```

Dependencies point downward. `wm/core.ts`, `wm/geometry.ts` and all of `fs/` know nothing about React
or the DOM, so they are tested directly.

## What loads when

The **core** is what the desktop needs to appear and to be used at once. It is kept below 132 kB compressed by a test in
`tests/integration/release.test.ts`. Everything else comes later:

- **Apps** load when they are opened.
- **Parts** (`src/parts`) are the code of the actions, the panel menus and other popups, Quick Look with Markdown, and
  backups. `loadPartsWhenIdle` fetches them one by one once the desktop is up, unless the browser is saving data. Whatever
  is used before that loads on the spot.

Reach a part through `src/lib/parts.ts`: `loadPart` in functions, `usePart` or `<Part>` in components, and `part` in an app that
lists it under `needs`. Importing its modules directly would move them back into the core. To run an action from the core, use
`shell/perform.ts`. Typing into search works from the start, because the search field, apps and files are core.

## Actions

`shell/actions.ts` lists what NexoOS can be asked to do: 36 actions such as `window.tile`, `file.rename` and
`timer.start`. Each has a name, typed parameters, and a function. Search, routines, the terminal's `nexo` command,
saved notification buttons and Nexo AI can start these and nothing else, and all of them go through `perform`, which

1. refuses names that do not exist and values outside what the action declares, so stored or generated input is safe;
2. asks the person at the screen before anything with the risk `danger`, whoever started it;
3. records how to undo it, if it can be undone, and writes changes and failures to the activity log.

File actions stay inside the home folder. To add an action, add an entry to the list. Search, the terminal and routines
then have it at once. [Security review](SECURITY-REVIEW.md) lists them all, with what each accepts.

**Undo** (`system/undo.ts`) is a list of steps. Running a step does the work and returns the step that reverses it, so redo
needs no code of its own. A step checks that the item is still the same one, by `id`, and undoing something that made a file
moves it to the trash. Undo never deletes anything. Undoing a layout touches only the windows and lines it had moved. A step
that can no longer work is dropped, and one that met a storage fault stays. Steps are functions, so they end with the page.

**Nexo AI** separates deciding from doing. A `Planner` gets a sentence and a small read-only view of the desktop, and returns
a list of actions. The app checks that list like any other input, shows it, and runs it only after a click, unless it only
opens or arranges things. The one planner today, `localPlanner`, uses rules. A model could take its place by implementing
`Planner`, with `actionCatalog()` as its tools: the same list with JSON schemas. That needs a backend that holds the key,
and a change to the security policy, which allows no connections to other sites.

## Window manager

`wm/core.ts` holds state and pure functions such as `open`, `focus`, `snap` and `sendToWorkspace`.
`wm/store.ts` wraps it in a small zustand store and adds what is not pure, such as asking an editor
about unsaved work before closing.

- A window keeps its floating rectangle while snapped. The visible rectangle is derived by
  `effectiveRect`, so restoring is exact and shrinking the browser cannot lose a window.
- Each `WindowFrame` subscribes to its own window. Moving one does not render the others, and it moves
  with a compositor transform.
- Windows stay mounted across workspaces and in the overview, which shows them live by scaling them.
  Hidden windows are `inert`.
- Pointer moves are applied at most once per frame, however often the mouse reports.
- Tiled windows on a workspace share one `split`, so the line between them cannot leave a gap.
- Keyboard focus follows window focus and returns to where it was. Dragging, resizing and the window
  buttons do not take it.

## Virtual filesystem

`VirtualFileSystem` offers paths, listings, reads, writes, moves, copies and trash. It checks every name
and path, and reports failures as an `FsError` with a code such as `ENOENT` or `ENOSPC`.

Beneath it is an `FsDriver`, which only has to run atomic transactions over records:

- `IndexedDbDriver` stores data in IndexedDB.
- `MemoryDriver` is used in tests, and when the browser blocks storage. The user is then warned.

Browsers may drop the connection to IndexedDB, as Safari does to a page that slept. The driver then connects again. Every change
is one transaction, so a failed copy leaves nothing behind. Exporting a backup reads everything in one. Restoring a backup is one too
(`plant`): the whole file is checked first, and then everything is written or nothing is.

**History.** Writing over a file keeps what it held as a version: a node whose parent is the file itself, so no path leads to it
and older releases can still use the disk. There is at most one a minute, unless most of the file is about to go, and
at most 20 per file, thinned so that recent ones stay close together. A file that `cp` or `mv` replaces keeps its history too. Versions count as used space. On a full disk
the oldest are removed to make room, so they never cause a write to fail.

Changes are announced to other tabs over a `BroadcastChannel`. Messages are only hints to look again: anything
that is not a list of valid paths is dropped, and what a tab shows always comes from the disk.

**Erasing** cannot rely on other tabs cooperating. The disk has an epoch, a random value that every write checks
inside its own transaction. Erasing empties the stores and changes the epoch in one transaction, so a tab from
before gets `ESTALE` for any later write and restarts. Settings and the session in `localStorage` are guarded by
a copy of the same value. This empties the database rather than deleting it, because any open tab can block a
deletion.

Nodes have an `id` that survives renames and a `rev` that rises with every change. A future sync engine
can compare those without guessing from paths. No sync exists today.

IndexedDB was chosen over OPFS because it gives atomic transactions across metadata and content, and
works on the main thread in every current browser. An OPFS driver could be added behind `FsDriver`.

## Several tabs

| Shared | How |
| --- | --- |
| Files, versions | IndexedDB transactions. A change that means one particular file names it by `id`, checked in the same transaction |
| Settings | The last change wins, setting by setting as each tab hears of it |
| Timers, routines, notifications, activity | `sharedValue` in `system/tabs.ts`: read, change and write what is stored now, not what this tab last saw |
| Windows, session | Not shared. The last tab to change its layout decides what is restored |
| Undo, terminal contents, toasts | Each tab has its own, until it closes |

A timer goes off in one tab, a visible one if there is one. The tabs settle that with a Web Lock (`inOneTab`).

## Applications

An app is a folder plus one entry in `src/apps/registry.ts`:

```ts
{
  id: 'hello', name: 'Hello', description: 'Says hello', keywords: [],
  icon: HelloIcon, size: { width: 480, height: 320 }, minSize: { width: 300, height: 200 },
  load: () => import('./hello/HelloApp'),
}
```

The component receives `args` and uses `system/window-api.tsx`:

- `useWindow()` sets the title, closes the window and reports focus.
- `useCloseGuard()` can stop the window closing.
- `HeaderBar` places content in the title bar.

Give the folder the same name as the `id`. Each app or part is built as one file that imports nothing but the core, and the
build stops if that is not so, because the CDN fallback depends on it. See [Delivery](DELIVERY.md).

The dock, launcher, search, "Open with" and `open` in the terminal all read the registry. A crash or
failed download is contained in that window, which offers a retry.

## Terminal

`TerminalApp` draws, `LineEditor` handles keys, and a `ShellBackend` runs commands. The only backend is
`SimulatedShell`: a parser and built-in commands that call the virtual filesystem.

`ShellBackend` is the place to connect real compute later. That must be an isolated sandbox per user.
Never forward commands to a shared Nexo backend.

## Security

- The production page carries a Content-Security-Policy with no inline scripts and no `eval`.
- File contents are shown as text or images. HTML files open in an `iframe` with an empty `sandbox`:
  no scripts and no access to the desktop.
- Web pages are sandboxed without `allow-same-origin`, so they cannot reach NexoOS or its storage.
- Imported backups are treated as untrusted. Every entry is checked before the first one is written.
- Markdown is turned into React elements, never into HTML, so a document cannot bring markup or scripts of its own.
- Files dragged inside NexoOS are identified by a random, single-use ticket. The paths stay in the page, so
  another site can neither read them nor invent them.
- Browsers enforce most of this through headers, which [Delivery](DELIVERY.md) lists.
- There is no backend, no telemetry and no secret in this repository.

Everything on one origin shares storage. Host NexoOS on an origin of its own, so that other pages there
cannot read a user's files.

## Tests

| Where | Covers |
| --- | --- |
| `tests/unit` | Window logic, filesystem and history, shell, calculator, editor, Markdown, the Nexo AI planner, CDN and header rules, and the service worker under faults |
| `tests/integration` | Actions and their security rules, undo, routines, timers, tabs, sessions, launching, backup, erasing and dragging across layers, and the release script in scratch repositories |
| `tests/e2e` | The production build in a browser: windows, files, settings, search, every app, phone layout, parts that are slow or missing, axe accessibility checks, and CDN outage, tampering, upgrades and offline use |
