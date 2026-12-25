# Security review of the actions

Written for whoever reviews NexoOS independently. It covers the 36 actions in `src/shell/actions.ts`, everything that can
start them, and what was wrong before this review. `tests/integration/security.test.ts` checks the claims for every action
in the list, and fails if one is added that is not in the table below.

This was a review by the author of the code. It is not a substitute for an outside one.

## What could go wrong

NexoOS has no backend, no accounts and no real shell, so an action cannot reach beyond this browser's copy of NexoOS. What
there is to protect is the user's own files and work. Input that is not to be trusted comes from file names and contents,
backups, web pages in the Browser app, whatever is in `localStorage`, text pasted into the terminal or Nexo AI, and one day
from a language model.

## The one way in

Search, routines, the terminal's `nexo` command, buttons in saved notifications and Nexo AI all call `perform`. It

1. refuses a name that is not in the list;
2. refuses values that are not declared, of the wrong type, out of range or not among the choices (`checkArgs`);
3. asks the person at the screen before a `danger` action, whoever started it, every time. No argument can answer for them;
4. runs the action, records how to undo it, and writes it to the activity log.

File actions also pass `own()`, which accepts only paths inside the home folder. Paths have to be in their normal form already, so
`..` is refused rather than resolved. Names cannot contain `/`. The filesystem itself protects the folders the desktop depends on.

A dangerous question starts on **Cancel**, and ignores a key that was still held down when it appeared.

## Every action

`view` only looks or arranges. `change` can be taken back. `danger` cannot. Nexo AI runs a plan without a click only if every
step is `view`.

| Action | Risk | Accepts | Taking it back |
| --- | --- | --- | --- |
| `app.open` | view | App from a list | Close the window |
| `window.tile` | view | Zone and app from lists | Yes |
| `window.tileAll` | view | None | Yes |
| `window.maximize` | view | App from a list | Yes |
| `window.minimize` | view | App from a list | Yes |
| `window.close` | view | App from a list | Reopen closed window. Unsaved work asks first |
| `window.closeAll` | view | App from a list | Reopen closed window. Unsaved work asks first |
| `window.reopen` | view | None | Close the window |
| `desktop.show` | view | None | Yes |
| `workspace.go` | view | Whole number, 1 to 6 | Go back |
| `window.send` | view | Whole number, 1 to 6, app from a list | Yes |
| `file.open` | view | Full path. May be outside the home folder, and only opens a window | Close the window |
| `file.folder` | change | Name, folder inside home | Yes, through the trash |
| `file.create` | change | Name, folder inside home, text up to 100,000 characters | Yes, through the trash |
| `file.move` | change | Path and folder inside home | Yes |
| `file.copy` | change | Path and folder inside home | Yes, through the trash |
| `file.rename` | change | Path inside home, name | Yes |
| `file.trash` | change | Path inside home | Yes |
| `trash.empty` | danger | None | **No. Always asks** |
| `note.create` | change | Text up to 100,000 characters | Yes, through the trash |
| `settings.open` | view | Page from a list | Close the window |
| `settings.switch` | change | One of 8 switches, true or false | Yes |
| `settings.accent` | change | Color from a list | Yes |
| `settings.wallpaper` | change | Wallpaper from a list | Yes |
| `settings.dock` | change | Side from a list | Yes |
| `timer.start` | change | 0.05 to 1440 minutes, label | Yes, until it goes off |
| `focus.start` | change | 1 to 480 minutes | Yes, until it ends. A session it replaced comes back |
| `focus.stop` | change | None | Yes, until it would have ended |
| `routine.run` | change | Saved routine from a list | Each step on its own |
| `routine.save` | change | Name | Yes. A routine it replaced comes back |
| `undo` | change | None | Redo |
| `redo` | change | None | Undo |
| `system.fullscreen` | view | None | Again |
| `system.suspend` | view | None | Any key |
| `system.restart` | change | None | No, and it ends the undo history. Unsaved work asks first |
| `system.guide` | view | None | Close the window |

## Who can start what

| From | How it is limited |
| --- | --- |
| Search | Only what the person picks. While parts are still loading, results that rank below actions wait, so Enter cannot run something other than what will be on top |
| Terminal | `nexo name key=value` builds plain values for `perform`. An empty value is an error, so an unset variable cannot become the current folder. Pasted lines wait for Enter. `rm` is a command of its own, deletes for good, says so in its help, and cannot be reached from any action |
| Routines | Read from `localStorage` with every field checked, at most 50 of 20 steps. Each step goes through `perform`. A routine cannot start itself, and one run ends after 100 steps in all |
| Notification buttons | Saved ones hold an action name and values, and go through `perform` |
| Nexo AI | A plan is data. It is checked against the list, shown with full paths, and run through `perform` after a click |
| Other tabs | Share the disk, settings and lists, never actions |

## Found and fixed

Confirmed with 28 tests that fail on `7c684c4`, the version reviewed, and pass now. Two were found by reading instead: the
dialog that finished late, and restarting without a click.

**Safety of files and questions**

- Holding Enter in search could answer the question about emptying the trash. The delete button had the focus.
- `nexo file.trash path=$UNSET` moved the current folder to the trash.
- `cp` and `mv` over an existing file destroyed it together with all its earlier versions.
- Something moved into the trash by the terminal could not be restored.
- Another tab could swap a file between the check and the change, so that undo or trash took the wrong one.
- A file name with characters that reverse text could show another name in a question.
- A dialog that finished late could close the one that had replaced it.

**Limits and checks**

- Workspace numbers such as 1.5 were accepted and lost the window.
- Routines that run routines could multiply to thousands of steps.
- Saved windows with impossible places or values were accepted from `localStorage`.
- Words such as "constructor" were looked up as if they were folders by Nexo AI, and `$&` in a file name garbled a request.
- Restarting counted as harmless, so Nexo AI did it without a click, although it ends the undo history.

**Undo**

- Undoing a window layout moved windows the action had not touched.
- Saving a routine under a used name replaced the old one for good.
- Focus sessions could not be undone.
- A change made while an undo was running left a redo that no longer fitted.
- A brief storage fault threw the undo step away. A partly failed undo said nothing.

**Honest results**

- Closing, restarting and opening reported success when an app had refused or the file was missing. File actions lost the reason.

## What a reviewer should look at first

- `perform` and `checkArgs` in `src/shell/actions.ts`, and `own()` there
- `needs` and `src/lib/parts.ts`: code that loads later is verified by the same loader as apps
- `VirtualFileSystem.move`, `copy`, `replace` and `thin` in `src/fs/vfs.ts`, which keep a replaced file's history
- `src/system/tabs.ts`: lists shared by tabs are merged, but `localStorage` has no transactions. Two tabs changing the same list
  within the same few milliseconds can still lose one of the changes. Files are not affected: they are in IndexedDB
- Everything on the same origin can read and change NexoOS's storage. Give NexoOS an origin of its own
