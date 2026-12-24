# Architecture

```
src/apps/      Applications, each in its own lazily loaded bundle
src/shell/     What you see: panel, dock, desktop, windows, overview
src/system/    Services: settings, launching, sessions, notifications, file actions
src/wm/        Window manager            src/fs/   Virtual filesystem
src/ui/        Menus, dialogs, icons     src/theme/ Colors, type, wallpapers
delivery/      Build plugin, CDN loader and service worker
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

- `IdbDriver` stores data in IndexedDB.
- `MemoryDriver` is used in tests, and when the browser blocks storage. The user is then warned.

Every change is one transaction, so a failed copy leaves nothing behind. Changes are announced to other
tabs over a `BroadcastChannel`.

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
- Imported backups are treated as untrusted and go through the same path checks as everything else.
- There is no backend, no telemetry and no secret in this repository.

Everything on one origin shares storage. Host NexoOS on an origin of its own, so that other pages there
cannot read a user's files.

## Tests

| Where | Covers |
| --- | --- |
| `tests/unit` | Window logic, filesystem, shell, calculator, CDN rules |
| `tests/integration` | Sessions, launching and backup across layers |
| `tests/e2e` | The production build in a browser: windows, files, settings, phone layout, axe accessibility checks, and CDN outage, tampering and offline use |
