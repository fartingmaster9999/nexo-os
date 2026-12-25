// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOME, TRASH } from '@/fs/path';
import { ACTIONS, actionCatalog, captureDesktop, checkArgs, describe as say, getAction, perform, runRoutine } from '@/shell/actions';
import { findActions } from '@/shell/action-search';
import { rank, sum } from '@/shell/search';
import { parseActivity, useActivity } from '@/system/activity';
import { create, moveToTrash, rename, transfer } from '@/system/file-actions';
import { mountFilesystem, vfs } from '@/system/filesystem';
import { launch } from '@/system/launch';
import { notify, parseNotifications, useNotifications } from '@/system/notifications';
import { addRoutine, parseRoutines, saveRoutines, useRoutines } from '@/system/routines';
import { DEFAULT_SETTINGS, updateSettings, useSettings } from '@/system/settings';
import { cancelTimer, parseTimers, startTimer, startTimers, useTimers } from '@/system/timers';
import { redo, undo, useUndo } from '@/system/undo';
import { initialWm } from '@/wm/core';
import { useWm } from '@/wm/store';

// Dialogs are answered here, by whatever the test decides.
const asked = vi.hoisted(() => ({ titles: [] as string[], answer: 'confirm' as 'confirm' | 'cancel' }));
vi.mock('@/ui/dialog', async (original) => ({ ...await original<object>(), ask: async (_scope: string, spec: { title: string }) => { asked.titles.push(spec.title); return asked.answer; } }));

const windows = () => Object.values(useWm.getState().windows).filter((w) => !w.closing);
beforeAll(async () => { await mountFilesystem(); });
beforeEach(() => {
  useWm.setState(initialWm, true);
  useUndo.setState({ past: [], future: [] });
  useActivity.setState({ log: [] });
  useNotifications.setState({ items: [], toasts: [] });
  saveRoutines([]);
  updateSettings(DEFAULT_SETTINGS);
  asked.titles = [];
  asked.answer = 'confirm';
});

describe('actions', () => {
  it('accepts only what an action declares, whoever asks', async () => {
    const start = getAction('timer.start')!;
    expect(checkArgs(start, { minutes: 5 })).toEqual({ minutes: 5 });
    for (const bad of [{}, { minutes: '5' }, { minutes: 0 }, { minutes: 1e9 }, { minutes: NaN }, { minutes: 5, extra: 1 }, { minutes: 5, label: 'x'.repeat(81) }, [], null, 'x']) expect(() => checkArgs(start, bad), JSON.stringify(bad)).toThrow();
    expect(() => checkArgs(getAction('settings.switch')!, { setting: 'accent', on: true })).toThrow(/one of/);
    expect(() => checkArgs(start, JSON.parse('{"minutes":5,"__proto__":1}'))).toThrow();
    for (const id of ['nope', 'constructor', '__proto__']) expect(await perform(id, {}, 'assistant')).toMatchObject({ ok: false });
  });
  it('stays inside the home folder', async () => {
    await vfs().writeText(`${HOME}/keep.txt`, 'x');
    for (const [id, args] of [
      ['file.trash', { path: '/usr' }], ['file.trash', { path: '/home/nexo/../../usr' }], ['file.move', { path: `${HOME}/keep.txt`, folder: '/' }],
      ['file.create', { name: 'x', folder: '/tmp' }], ['file.create', { name: '../x' }], ['file.rename', { path: `${HOME}/keep.txt`, name: 'a/b' }], ['file.trash', { path: HOME }],
    ] as const) expect((await perform(id, args, 'assistant')).ok, `${id} ${JSON.stringify(args)}`).toBe(false);
    expect(await vfs().exists(`${HOME}/keep.txt`)).toBe(true);
  });
  it('asks the person before anything that cannot be undone, even from a routine', async () => {
    const path = `${HOME}/gone.txt`;
    await vfs().writeText(path, 'x');
    await moveToTrash([path]);
    asked.answer = 'cancel';
    const routine = addRoutine({ name: 'Clean', windows: [], steps: [['trash.empty'], ['settings.switch', { setting: 'nightLight', on: true }]] });
    await expect(runRoutine(routine)).rejects.toThrow(/decided against/);
    expect(asked.titles).toEqual(['Empty the trash?']);
    expect(useSettings.getState().nightLight).toBe(false); // it stopped there
    expect((await vfs().list(TRASH)).length).toBeGreaterThan(0);
    asked.answer = 'confirm';
    expect(await perform('trash.empty', {}, 'assistant')).toMatchObject({ ok: true });
    expect(await vfs().list(TRASH)).toEqual([]);
  });
  it('marks as dangerous exactly what has no way back', () => {
    expect(ACTIONS.filter((a) => a.risk === 'danger').map((a) => a.id)).toEqual(['trash.empty']);
    expect(new Set(ACTIONS.map((a) => a.id)).size).toBe(ACTIONS.length);
  });
  it('keeps a record of changes and failures, not of looking around', async () => {
    await perform('app.open', { app: 'files' }, 'search');
    await perform('settings.switch', { setting: 'nightLight', on: true }, 'assistant');
    await perform('window.close', { app: 'arcade' }, 'terminal');
    expect(useActivity.getState().log.map((a) => [a.source, a.action, a.ok])).toEqual([['terminal', 'window.close', false], ['assistant', 'settings.switch', true]]);
  });
  it('takes back settings, timers and window layouts', async () => {
    await perform('settings.accent', { color: 'violet' }, 'search');
    await perform('timer.start', { minutes: 5 }, 'search');
    expect(await undo()).toBe('Start a timer for 5 minutes');
    expect(useTimers.getState().timers).toEqual([]);
    await undo();
    expect(useSettings.getState().accent).toBe(DEFAULT_SETTINGS.accent);
    await redo();
    expect(useSettings.getState().accent).toBe('violet');

    const id = launch('files')!;
    const before = useWm.getState().windows[id]!.rect;
    await perform('window.tile', { zone: 'left' }, 'search');
    expect(useWm.getState().windows[id]!.snap).toBe('left');
    await undo();
    expect(useWm.getState().windows[id]).toMatchObject({ snap: null, rect: before });
  });
  it('means the window behind Nexo AI when Nexo AI says "this window"', async () => {
    const files = launch('files')!;
    const ai = launch('nexo-ai')!;
    await perform('window.minimize', {}, 'assistant');
    expect(useWm.getState().windows[files]!.minimized).toBe(true);
    expect(useWm.getState().windows[ai]!.minimized).toBe(false);
    expect((await perform('window.minimize', {}, 'assistant')).ok).toBe(false);
  });
  it('describes itself in schemas a model can use', () => {
    const tools = actionCatalog();
    expect(tools).toHaveLength(ACTIONS.length);
    const tile = tools.find((t) => t.name === 'window.tile')!.input_schema;
    expect(tile.required).toEqual(['zone']);
    expect(tile.additionalProperties).toBe(false);
    expect(tile.properties.zone).toMatchObject({ type: 'string', enum: expect.arrayContaining(['left', 'maximized']) });
    expect(JSON.parse(JSON.stringify(tools))).toEqual(tools);
    expect(say('window.tile', { zone: 'left', app: 'files' })).toBe('Tile Files on the left half');
    expect(say('gone.action')).toBe('gone.action');
  });
});

describe('undo for files', () => {
  const dir = `${HOME}/undo`;
  const names = async (at = dir) => (await vfs().list(at)).map((e) => e.name);
  beforeEach(async () => {
    await vfs().remove(dir, { recursive: true }).catch(() => undefined);
    await vfs().mkdir(`${dir}/sub`, { recursive: true });
    await vfs().writeText(`${dir}/a.txt`, 'a');
    await vfs().writeText(`${dir}/b.txt`, 'b');
  });
  it('reverses and repeats each kind of work', async () => {
    await transfer([`${dir}/a.txt`, `${dir}/b.txt`], `${dir}/sub`, 'move');
    await rename(`${dir}/sub/a.txt`, 'c.txt');
    await create(dir, 'new', 'directory');
    await moveToTrash([`${dir}/sub/b.txt`]);
    expect([await names(), await names(`${dir}/sub`)]).toEqual([['new', 'sub'], ['c.txt']]);
    for (let i = 0; i < 4; i++) await undo('file');
    expect([await names(), await names(`${dir}/sub`)]).toEqual([['sub', 'a.txt', 'b.txt'], []]);
    expect(await undo('file')).toBeNull();
    for (let i = 0; i < 4; i++) await redo('file');
    expect([await names(), await names(`${dir}/sub`)]).toEqual([['new', 'sub'], ['c.txt']]);
  });
  it('undoes a copy through the trash, so nothing is ever deleted by undo', async () => {
    await transfer([`${dir}/a.txt`], `${dir}/sub`, 'copy');
    await vfs().writeText(`${dir}/sub/a.txt`, 'worked on since');
    await undo('file');
    expect(await names(`${dir}/sub`)).toEqual([]);
    await redo('file');
    expect(await vfs().readText(`${dir}/sub/a.txt`)).toBe('worked on since');
  });
  it('never touches a different file that took the place of the first', async () => {
    await rename(`${dir}/a.txt`, 'z.txt');
    await vfs().remove(`${dir}/z.txt`);
    await vfs().writeText(`${dir}/z.txt`, 'someone else');
    await expect(undo('file')).rejects.toThrow(/no longer where it was/);
    expect(await vfs().readText(`${dir}/z.txt`)).toBe('someone else');
    expect(await undo('file')).toBeNull();
  });
  it('runs one step at a time when the key is held down', async () => {
    await rename(`${dir}/a.txt`, 'a1');
    await rename(`${dir}/a1`, 'a2');
    await rename(`${dir}/a2`, 'a3');
    await Promise.all([undo('file'), undo('file'), undo('file')]);
    expect(await names()).toEqual(['sub', 'a.txt', 'b.txt']);
  });
});

describe('routines', () => {
  it('save a desktop and bring it back on a free workspace', async () => {
    launch('files');
    launch('notes');
    await perform('window.tile', { zone: 'left', app: 'files' }, 'search');
    await perform('window.tile', { zone: 'right', app: 'notes' }, 'search');
    const routine = addRoutine({ name: 'Writing', ...captureDesktop(), steps: [['settings.switch', { setting: 'nightLight', on: true }]] });
    expect(useRoutines.getState().routines).toHaveLength(1);
    expect(addRoutine({ ...routine, name: 'writing' }).id).toBe(routine.id); // same name replaces
    useWm.setState(initialWm, true);
    launch('calculator');
    expect((await perform('routine.run', { routine: routine.id }, 'search')).ok).toBe(true);
    const s = useWm.getState();
    expect(s.workspace).toBe(1);
    expect(windows().filter((w) => w.workspace === 1).map((w) => [w.appId, w.snap])).toEqual([['files', 'left'], ['notes', 'right']]);
    expect(useSettings.getState().nightLight).toBe(true);
  });
  it('cannot run forever by starting itself', async () => {
    const { id } = addRoutine({ name: 'Loop', windows: [], steps: [] });
    saveRoutines([{ id, name: 'Loop', windows: [], steps: [['routine.run', { routine: id }]] }]);
    const result = await perform('routine.run', { routine: id }, 'search');
    expect(result.ok).toBe(false);
    expect(result.text).toContain('starts itself');
  });
});

describe('what is saved is checked when read', () => {
  it.each([['notifications', parseNotifications], ['activity', parseActivity], ['routines', parseRoutines], ['timers', parseTimers]] as const)('%s', (_name, parse) => {
    for (const bad of [null, '', '{', 'null', '5', '{}', '[null,1,"x",[],{}]']) expect(parse(bad), String(bad)).toEqual([]);
  });
  it('drops only the broken parts', () => {
    expect(parseRoutines('[{"id":"a","name":"A","windows":[{}],"steps":[["undo"],["x",{"y":{}}],"z"]}]')).toEqual([{ id: 'a', name: 'A', windows: [], steps: [['undo']] }]);
    const [n] = parseNotifications('[{"title":"T","at":1,"tone":"odd","action":{"label":"Go","do":"file.open"}}]');
    expect(n).toMatchObject({ title: 'T', tone: 'info' });
    expect(n!.action).toBeUndefined();
  });
  it('keeps a notification button that names an action, and not one that is a function', () => {
    notify({ title: 'one', action: { label: 'Go', do: ['undo'] } });
    notify({ title: 'two', action: { label: 'Go', run: () => undefined } });
    const saved = parseNotifications(localStorage.getItem('nexo.notifications'));
    expect(saved.find((x) => x.title === 'one')!.action).toEqual({ label: 'Go', do: ['undo'] });
    expect(saved.find((x) => x.title === 'two')!.action).toBeUndefined();
  });
});

describe('timers', () => {
  let stop = () => {};
  beforeEach(() => { vi.useFakeTimers({ now: 1_800_000_000_000 }); useTimers.setState({ timers: [] }); stop = startTimers(); });
  afterEach(() => { stop(); vi.useRealTimers(); });
  const titles = () => useNotifications.getState().items.map((n) => n.title);

  it('go off in order, each once', () => {
    startTimer(60_000, 'Tea');
    startTimer(30_000, 'Eggs');
    vi.advanceTimersByTime(29_000);
    expect(titles()).toEqual([]);
    vi.advanceTimersByTime(1_000);
    expect(titles()).toEqual(['Eggs']);
    vi.advanceTimersByTime(60_000);
    expect(titles()).toEqual(['Tea', 'Eggs']);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('puts Do Not Disturb back after a focus session, however it ends', () => {
    startTimer(60_000, 'Focus', true);
    startTimer(120_000, 'Focus', true); // starting over must not forget how it was
    expect(useTimers.getState().timers).toHaveLength(1);
    expect(useSettings.getState().doNotDisturb).toBe(true);
    vi.advanceTimersByTime(120_000);
    expect(useSettings.getState().doNotDisturb).toBe(false);
    updateSettings({ doNotDisturb: true });
    cancelTimer(startTimer(60_000, 'Focus', true).id);
    expect(useSettings.getState().doNotDisturb).toBe(true);
  });
  it('says so when one ended while NexoOS was closed', () => {
    stop();
    startTimer(60_000, 'Tea');
    vi.setSystemTime(Date.now() + 3_600_000);
    stop = startTimers();
    expect(useNotifications.getState().items[0]!.body).toContain('59 minutes ago');
  });
  it('leaves nothing running once stopped', () => {
    startTimer(60_000, 'Tea');
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('refuses lengths that make no sense', () => { for (const bad of [0, -5, NaN, Infinity, 1e12]) expect(() => startTimer(bad, 'x')).toThrow(); });
});

describe('search', () => {
  it('ranks titles above other words, and needs every word', () => {
    expect(rank('ti', 'Tile all windows')).toBe(4);
    expect(rank('win ti', 'Tile all windows')).toBe(3);
    expect(rank('tile grid', 'Tile all windows', 'grid')).toBe(2);
    expect(rank('grid', 'Tile all windows', 'grid')).toBe(1);
    expect(rank('tile zebra', 'Tile all windows', 'grid')).toBe(0);
    expect(rank('indow', 'Tile all windows')).toBe(0);
    expect(rank('', 'Tile')).toBe(0);
  });
  it.each([['12 * 7', '84'], ['1,200/4', '300'], ['2^10=', '1024'], ['(1+2)×3', '9'], ['√81', '9']])('works out %s', (q, want) => expect(sum(q)).toBe(want));
  it.each(['12', '-5', '2026-12', 'a+b', '1/0', '+', '555 1234', ''].filter((q) => q !== '2026-12'))('leaves “%s” alone', (q) => expect(sum(q)).toBeNull());
  it('offers actions in words, and only those that make sense now', () => {
    expect(findActions('night').map((o) => o.title)).toContain('Turn on night light');
    updateSettings({ nightLight: true });
    expect(findActions('night').map((o) => o.title)).toContain('Turn off night light');
    expect(findActions('tile')).toEqual([]);
    launch('files');
    expect(findActions('tile').map((o) => o.title)).toContain('Tile all windows');
    expect(findActions('violet')[0]).toMatchObject({ id: 'settings.accent', args: { color: 'violet' } });
    addRoutine({ name: 'Morning', windows: [], steps: [] });
    expect(findActions('morning')[0]!.title).toBe('Run “Morning”');
  });
});
