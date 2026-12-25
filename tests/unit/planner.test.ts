import { describe, expect, it } from 'vitest';
import { localPlanner, type Item, type World } from '@/apps/nexo-ai/planner';

const file = (path: string, kind: Item['kind'] = 'file'): Item => ({ path, name: path.split('/').at(-1)!, kind });
const H = '/home/nexo';
const DISK = [file(`${H}/Documents/budget.xlsx`), file(`${H}/Desktop/Welcome.md`), file(`${H}/Documents/plan.md`), file(`${H}/Downloads/plan.md`), file(`${H}/Documents/Work`, 'directory'), file(`${H}/Desktop/salt and pepper.txt`)];
const world: World = {
  now: new Date(2026, 0, 5, 9, 0),
  apps: [['files', 'Files', 'folder'], ['terminal', 'Terminal', 'shell'], ['editor', 'Text Editor', 'write'], ['notes', 'Notes', 'memo'], ['browser', 'Browser', 'web'], ['calculator', 'Calculator', 'math'], ['settings', 'Settings', 'preferences'], ['clock', 'Clock', 'time']].map(([id, name, k]) => ({ id: id!, name: name!, keywords: [k!] })),
  routines: [{ id: 'r1', name: 'Morning' }],
  find: async (name) => DISK.filter((i) => i.name.toLowerCase().includes(name.toLowerCase())),
  usage: async () => 'Plenty.',
};
const plan = async (text: string) => {
  const reply = await localPlanner.plan(text, world);
  return reply.kind === 'plan' ? reply.steps : reply;
};

describe('the on-device planner', () => {
  it.each<[string, unknown[]]>([
    ['open terminal', [['app.open', { app: 'terminal' }]]],
    ['Hey Nexo, could you please open the text editor for me?', [['app.open', { app: 'editor' }]]],
    ['open files and notes', [['app.open', { app: 'files' }], ['app.open', { app: 'notes' }]]],
    ['open files, notes and terminal', [['app.open', { app: 'files' }], ['app.open', { app: 'notes' }], ['app.open', { app: 'terminal' }]]],
    ['put files and terminal side by side', [['app.open', { app: 'files' }], ['app.open', { app: 'terminal' }], ['window.tile', { app: 'files', zone: 'left' }], ['window.tile', { app: 'terminal', zone: 'right' }]]],
    ['open notes, then set a 10 minute timer and turn on night light', [['app.open', { app: 'notes' }], ['timer.start', { minutes: 10 }], ['settings.switch', { setting: 'nightLight', on: true }]]],
    ['set a timer for half an hour', [['timer.start', { minutes: 30 }]]],
    ['remind me in 20 minutes to call Sam and Alex', [['timer.start', { minutes: 20, label: 'call Sam and Alex' }]]],
    ['remind me to stretch at 9:30', [['timer.start', { minutes: 30, label: 'stretch' }]]],
    ['remind me to stretch at 5pm', [['timer.start', { minutes: 480, label: 'stretch' }]]],
    ['focus for 1 hour', [['focus.start', { minutes: 60 }]]],
    ['start a focus session', [['focus.start']]],
    ['switch off notifications', [['settings.switch', { setting: 'doNotDisturb', on: true }]]],
    ['make everything purple', [['settings.accent', { color: 'violet' }]]],
    ['change the wallpaper to aurora', [['settings.wallpaper', { wallpaper: 'aurora' }]]],
    ['make a folder called Taxes in documents', [['file.folder', { name: 'Taxes', folder: `${H}/Documents` }]]],
    ['create a file named list with milk and eggs', [['file.create', { name: 'list.txt', folder: `${H}/Desktop`, text: 'milk and eggs' }]]],
    ['make a note: buy bread, milk and butter', [['note.create', { text: 'buy bread, milk and butter' }]]],
    ['move budget.xlsx to Work', [['file.move', { path: `${H}/Documents/budget.xlsx`, folder: `${H}/Documents/Work` }]]],
    ['rename budget to money', [['file.rename', { path: `${H}/Documents/budget.xlsx`, name: 'money.xlsx' }]]],
    ['delete "salt and pepper.txt"', [['file.trash', { path: `${H}/Desktop/salt and pepper.txt` }]]],
    ['delete welcome.md and empty the trash', [['file.trash', { path: `${H}/Desktop/Welcome.md` }], ['trash.empty']]],
    ['close everything except notes', [['window.closeAll', { except: 'notes' }]]],
    ['tile all windows', [['window.tileAll']]],
    ['snap terminal to the left', [['app.open', { app: 'terminal' }], ['window.tile', { zone: 'left', app: 'terminal' }]]],
    ['open the downloads folder', [['file.open', { path: `${H}/Downloads` }]]],
    ['open keyboard settings', [['settings.open', { pane: 'keyboard' }]]],
    ['run morning', [['routine.run', { routine: 'r1' }]]],
    ['save this desktop as Writing', [['routine.save', { name: 'Writing' }]]],
    ['undo that', [['undo']]],
  ])('%s', async (text, steps) => expect(await plan(text)).toEqual(steps));

  it.each<[string, string]>([
    ['what is 12 * (3 + 4)?', '84'], ['15% of 80', '12'], ['what time is it?', '9:00'], ['what day is it today', '2026'], ['how much space is left', 'Plenty'],
  ])('answers %s', async (text, part) => expect(await plan(text)).toMatchObject({ kind: 'answer', text: expect.stringContaining(part) }));

  it('finds files, and asks which one when several fit', async () => {
    expect(await plan('where is budget')).toMatchObject({ kind: 'files', items: [{ name: 'budget.xlsx' }] });
    const reply = await plan('delete plan.md');
    expect(reply).toMatchObject({ kind: 'choose', options: [{ label: '~/Documents/plan.md' }, { label: '~/Downloads/plan.md' }] });
    const [first] = (reply as { options: { request: string }[] }).options;
    expect(await plan(first!.request)).toEqual([['file.trash', { path: `${H}/Documents/plan.md` }]]);
  });

  it('does nothing at all when any part is not understood', async () => {
    for (const text of ['write me a poem', 'open notes and juggle', 'delete the moon', 'set a timer', 'set the wallpaper to beige', '']) {
      const reply = await plan(text);
      expect(reply, text).toMatchObject({ kind: 'unclear' });
    }
  });

  it('stays quick on long input', async () => {
    const start = performance.now();
    await plan('open notes and '.repeat(60));
    await plan('a'.repeat(5000));
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
