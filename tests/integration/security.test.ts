// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOME, TRASH } from '@/fs/path';
import { ACTIONS, actionCatalog, perform, runRoutine } from '@/shell/actions';
import type { Source } from '@/system/activity';
import type { Value } from '@/system/action-types';
import { mountFilesystem, vfs } from '@/system/filesystem';
import { undo, useUndo } from '@/system/undo';

// A question stays open until the test answers it.
const dialog = vi.hoisted(() => ({ answer: null as ((a: 'confirm' | 'cancel') => void) | null }));
vi.mock('@/ui/dialog', async (original) => ({ ...await original<object>(), ask: () => new Promise((done) => { dialog.answer = (a) => { dialog.answer = null; done(a); }; }) }));
const openDialog = () => dialog.answer !== null;
const answerDialog = (a: 'confirm' | 'cancel') => dialog.answer!(a);

/**
 * What must hold for every action, including ones added later. docs/SECURITY-REVIEW.md describes
 * the reasoning. A new action that breaks one of these needs another look, not another exception.
 */
const SOURCES: Source[] = ['search', 'assistant', 'routine', 'terminal', 'desktop'];
const everything = async () => JSON.stringify((await vfs().tree('/', { skip: '', limit: 1e9 })).map((e) => [e.path, e.data && [...e.data]]));

beforeAll(async () => { await mountFilesystem(); });
beforeEach(() => { useUndo.setState({ past: [], future: [] }); });

it('there are 36 actions, each listed for review', async () => {
  const { readFileSync } = await import('node:fs');
  const review = readFileSync('docs/SECURITY-REVIEW.md', 'utf8');
  expect(ACTIONS).toHaveLength(36);
  for (const { id, risk } of ACTIONS) expect(review, id).toMatch(new RegExp(`\\| \`${id.replace('.', '\\.')}\` \\| ${risk} \\|`));
});

describe('dangerous actions', () => {
  const dangerous = ACTIONS.filter((a) => a.risk === 'danger');
  it('are exactly the ones known to be', () => expect(dangerous.map((a) => a.id)).toEqual(['trash.empty']));

  it.each(SOURCES)('ask the person at the screen when started from %s, and a no changes nothing', async (source) => {
    if (!await vfs().exists(`${HOME}/doomed.txt`)) await vfs().writeText(`${HOME}/doomed.txt`, 'x');
    await vfs().trash(`${HOME}/doomed.txt`);
    const before = await everything();
    for (const { id } of dangerous) {
      const run = perform(id, {}, source);
      await expect.poll(openDialog).toBeTruthy();
      expect(await everything()).toBe(before);
      answerDialog('cancel');
      expect(await run).toMatchObject({ ok: false, declined: true });
    }
    expect(await everything()).toBe(before);
    for (const e of await vfs().list(TRASH)) await vfs().remove(e.path, { recursive: true });
  });

  it('ask even in the middle of a routine, which a no then stops', async () => {
    const run = runRoutine({ id: 'r', name: 'R', windows: [], steps: [['trash.empty', {}], ['file.create', { name: 'after.txt' }]] });
    await expect.poll(openDialog).toBeTruthy();
    answerDialog('cancel');
    await expect(run).rejects.toThrow('Stopped at');
    expect(await vfs().exists(`${HOME}/Desktop/after.txt`)).toBe(false);
  });

  it('cannot have the question answered by an argument', async () => {
    for (const extra of [{ confirm: true }, { force: true }, { yes: 'yes' }, { tone: 'info' }]) expect((await perform('trash.empty', extra, 'terminal')).text).toMatch(/has no/);
    expect(openDialog()).toBeFalsy();
  });
});

describe('arguments', () => {
  const HOSTILE: Value[] = ['../../etc/x', '/etc/x', '/home/nexo/../../etc', '..', '.', '/', '', ' ', 'a/b', 'a\0b', '__proto__', 'constructor', 'x'.repeat(100_001), NaN, Infinity, -1, 1.5, true];

  it('never let a file action reach outside the home folder, or change what the desktop depends on', async () => {
    await vfs().writeText(`${HOME}/mine.txt`, 'mine');
    const outside = async () => (JSON.parse(await everything()) as [string][]).filter(([path]) => !path.startsWith(`${HOME}/`));
    const before = JSON.stringify(await outside());
    for (const action of ACTIONS.filter((a) => /^(file|note)\./.test(a.id) && a.id !== 'file.open')) {
      const good: Record<string, Value> = { path: `${HOME}/mine.txt`, folder: HOME, name: 'ok.txt', text: 'ok' };
      const needed = Object.entries(action.params ?? {}).filter(([, p]) => !p.optional).map(([k]) => [k, good[k]!]);
      for (const key of Object.keys(action.params ?? {})) for (const value of HOSTILE) await perform(action.id, { ...Object.fromEntries(needed), [key]: value }, 'assistant');
      for (const path of ['/', '/home', HOME, `${HOME}/Desktop`, TRASH, '/etc/os-release', '/tmp']) {
        if (action.params?.path) await perform(action.id, { ...Object.fromEntries(needed), path }, 'assistant');
      }
    }
    expect(JSON.stringify(await outside())).toBe(before);
    for (const path of [HOME, `${HOME}/Desktop`, TRASH, '/etc/os-release', '/tmp']) expect(await vfs().exists(path), path).toBe(true);
  });

  it('are refused unless declared, of the right type and in range, for every action', async () => {
    for (const { id, params = {} } of ACTIONS.filter((a) => a.risk !== 'danger')) {
      for (const key of ['__proto__x', 'constructor', 'toString', 'path2']) expect((await perform(id, { [key]: 'x' }, 'terminal')).ok, `${id} ${key}`).toBe(false);
      for (const raw of [null, [], 'text', 5]) expect((await perform(id, raw, 'terminal')).ok, id).toBe(false);
      for (const [key, param] of Object.entries(params)) {
        const wrong: unknown[] = [{}, [], null, () => 1, ...(param.type === 'boolean' ? ['true', 1] : [true]), ...(param.type === 'number' ? ['5', NaN, Infinity, param.max + 1, param.min - 1] : [5]), ...(param.type === 'choice' ? ['constructor', '__proto__', 'nope'] : [])];
        for (const value of wrong) expect((await perform(id, { [key]: value }, 'terminal')).ok, `${id} ${key}=${String(value)}`).toBe(false);
      }
    }
  });

  it('are described to models and the terminal as strictly as they are checked', () => {
    for (const { name, input_schema } of actionCatalog()) {
      const { params = {} } = ACTIONS.find((a) => a.id === name)!;
      expect(input_schema.additionalProperties, name).toBe(false);
      expect(Object.keys(input_schema.properties)).toEqual(Object.keys(params));
      expect(input_schema.required).toEqual(Object.keys(params).filter((k) => !params[k]!.optional));
    }
  });
});

describe('undo', () => {
  it.each<[string, Record<string, Value>]>([
    ['file.folder', { name: 'New' }], ['file.create', { name: 'n.txt', text: 'hello' }], ['file.move', { path: `${HOME}/a.txt`, folder: `${HOME}/Documents` }],
    ['file.copy', { path: `${HOME}/a.txt`, folder: `${HOME}/Documents` }], ['file.rename', { path: `${HOME}/a.txt`, name: 'b.txt' }], ['file.trash', { path: `${HOME}/a.txt` }], ['note.create', { text: 'hi' }],
  ])('%s leaves every file as it was, with at most what it made in the trash', async (id, args) => {
    await vfs().writeText(`${HOME}/a.txt`, 'a');
    const files = async () => (JSON.parse(await everything()) as [string][]).filter(([path]) => !path.startsWith(`${TRASH}/`));
    const before = await files();
    expect(await perform(id, args, 'assistant')).toMatchObject({ ok: true });
    expect(await files()).not.toEqual(before);
    await undo();
    expect(await files()).toEqual(before);
  });
});
