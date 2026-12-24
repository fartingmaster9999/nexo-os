# Architecture

```
src/apps/      Applications, each in its own lazily loaded bundle
src/shell/     What you see: panel, dock, desktop, windows, overview
src/system/    Services: settings, launching, sessions, notifications, file actions
src/wm/        Window manager            src/fs/   Virtual filesystem
src/ui/        Menus, dialogs, icons     src/theme/ Colors, type, wallpapers
delivery/      Build plugin, CDN loader, service worker and security headers
scripts/       Building, checking and releasing
```

Dependencies point downward. `wm/core.ts`, `wm/geometry.ts` and all of `fs/` know nothing about React
or the DOM, so they are tested directly.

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
- Keyboard focus follows window focus and returns to where it was. Dragging, resizing and the window
  buttons do not take it.

## Virtual filesystem

`VirtualFileSystem` offers paths, listings, reads, writes, moves, copies and trash. It checks every name
and path, and reports failures as an `FsError` with a code such as `ENOENT` or `ENOSPC`.

Beneath it is an `FsDriver`, which only has to run atomic transactions over records:

- `IndexedDbDriver` stores data in IndexedDB.
- `MemoryDriver` is used in tests, and when the browser blocks storage. The user is then warned.

Every change is one transaction, so a failed copy leaves nothing behind. Restoring a backup is one too
(`plant`): the whole file is checked first, and then everything is written or nothing is.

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

Give the folder the same name as the `id`. Each app is built as one file that imports nothing but the core, and the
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
- Files dragged inside NexoOS are identified by a random, single-use ticket. The paths stay in the page, so
  another site can neither read them nor invent them.
- Browsers enforce most of this through headers, which [Delivery](DELIVERY.md) lists.
- There is no backend, no telemetry and no secret in this repository.

Everything on one origin shares storage. Host NexoOS on an origin of its own, so that other pages there
cannot read a user's files.

## Tests

| Where | Covers |
| --- | --- |
| `tests/unit` | Window logic, filesystem, shell, calculator, CDN and header rules, and the service worker under faults |
| `tests/integration` | Sessions, launching, backup, erasing and dragging across layers, and the release script in scratch repositories |
| `tests/e2e` | The production build in a browser: windows, files, settings, phone layout, axe accessibility checks, and CDN outage, tampering, upgrades and offline use |
