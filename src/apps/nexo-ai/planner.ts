import { evaluate, formatResult } from '@/apps/calculator/evaluate';
import type { Value, Values } from '@/system/action-types';
import type { ActionRef } from '@/system/notifications';
import { MAX_STEPS } from '@/system/routines';
import { WALLPAPERS, isWallpaperId } from '@/theme/wallpapers';

/** What a planner may know about the desktop. Reading is all it can do. */
export interface World {
  now: Date;
  apps: { id: string; name: string; keywords: string[] }[];
  routines: { id: string; name: string }[];
  /** Files and folders in the home folder whose name contains the text. */
  find: (name: string) => Promise<Item[]>;
  usage: () => Promise<string>;
}
export interface Item { path: string; name: string; kind: 'file' | 'directory' }

export type Reply =
  | { kind: 'plan'; steps: ActionRef[] }
  | { kind: 'answer'; text: string }
  | { kind: 'files'; query: string; items: Item[] }
  /** Several files fit. Each option is the request again, with the full path in place of the name. */
  | { kind: 'choose'; text: string; options: { label: string; request: string }[] }
  | { kind: 'unclear'; text: string };

/**
 * Turns a request into steps for the person to look over. The one that ships works by rules and
 * runs on this device. A language model could be a second one. Either way a plan is only data: it
 * goes through `checkPlan`, and then through the same checks as every other action when it runs.
 */
export interface Planner {
  readonly name: string;
  plan: (request: string, world: World) => Promise<Reply>;
}

const HOME = '/home/nexo';
const PLACES: Record<string, string> = {
  home: HOME, desktop: `${HOME}/Desktop`, documents: `${HOME}/Documents`, downloads: `${HOME}/Downloads`, pictures: `${HOME}/Pictures`, notes: `${HOME}/Documents/Notes`,
};
/** Not simply PLACES[name], which also knows words like "constructor". */
const placeOf = (name: string): string | undefined => (Object.hasOwn(PLACES, name.toLowerCase()) ? PLACES[name.toLowerCase()] : undefined);
const SETTINGS: [RegExp, string][] = [
  [/^(?:the )?(?:night ?(?:light|mode|shift)|blue light filter|warm colou?rs)$/, 'nightLight'], [/^(?:the )?(?:do not disturb|dnd|quiet mode|silent mode)$/, 'doNotDisturb'],
  [/^(?:the )?(?:reduced? motion|reduce animations)$/, 'reduceMotion'], [/^(?:the )?(?:dock )?auto-?hid(?:e|ing)(?: (?:for )?(?:the )?dock)?$/, 'dockAutohide'],
  [/^(?:the )?(?:desktop )?icons$/, 'desktopIcons'], [/^(?:the )?24[- ]hour(?: clock| time)?$/, 'clock24h'], [/^(?:the )?(?:file|version) history$/, 'fileHistory'],
];
const COLORS: Record<string, string> = { blue: 'electric', electric: 'electric', cyan: 'cyan', teal: 'cyan', turquoise: 'cyan', violet: 'violet', purple: 'violet', green: 'emerald', emerald: 'emerald', amber: 'amber', orange: 'amber', yellow: 'amber', gold: 'amber' };
const PANES = ['appearance', 'desktop', 'dock', 'accessibility', 'keyboard', 'storage', 'about'];
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, fifteen: 15, twenty: 20, thirty: 30, 'half an': 0.5, 'forty-five': 45, sixty: 60 };

/** A step as the rules write it: values that were not mentioned are undefined. */
type Draft = [id: string, args?: Values];
const finish = ([id, args = {}]: Draft): ActionRef => {
  const given = Object.entries(args).filter((e): e is [string, Value] => e[1] !== undefined && e[1] !== '');
  return given.length ? [id, Object.fromEntries(given)] : [id];
};

/** The request cannot go on as it is. Carries what to say instead. */
class Stop extends Error {
  constructor(readonly reply: Reply) { super('stop'); }
}
const unclear = (text: string) => new Stop({ kind: 'unclear', text });

const AMOUNT = String.raw`(\d+(?:\.\d+)?|half an|forty-five|a|an|one|two|three|four|five|six|ten|fifteen|twenty|thirty|sixty)`;
const SPAN = String.raw`${AMOUNT}[ -]?(seconds?|secs?|minutes?|mins?|hours?|hrs?)`;
function minutes(amount: string, unit: string): number {
  const n = NUMBERS[amount.toLowerCase()] ?? Number(amount);
  return unit.startsWith('s') ? n / 60 : unit.startsWith('h') ? n * 60 : n;
}
/** Minutes from now until a time of day such as "5pm" or "17:30". */
function until(time: string, now: Date): number | null {
  const m = /^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/i.exec(time.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2] ?? 0) > 59) return null;
  const at = new Date(now);
  at.setHours((Number(m[1]) % (m[3] ? 12 : 24)) + (m[3]?.toLowerCase() === 'pm' ? 12 : 0), Number(m[2] ?? 0), 0, 0);
  if (at <= now) at.setDate(at.getDate() + 1);
  return Math.max(0.05, (at.getTime() - now.getTime()) / 60_000);
}
const bare = (text: string) => text.trim().replace(/^(?:the|my|a|an)\s+/i, '').replace(/\s+(?:app|application|window|file|folder|document)$/i, '').trim();

function rules(world: World, original: string, plain: (s: string) => string) {
  const app = (text: string): string | null => {
    const name = bare(text).toLowerCase();
    const known = world.apps.find((a) => a.name.toLowerCase() === name || a.id === name) ?? world.apps.find((a) => a.name.toLowerCase().split(' ').includes(name) || a.keywords.includes(name));
    return known?.id ?? null;
  };
  /** The one file or folder that is meant. Asks when several fit equally well. */
  const item = async (text: string, folder = false): Promise<string> => {
    const name = text.trim().replace(/^(?:the|my)\s+/i, '').replace(/\s+(?:file|folder|document)$/i, '');
    if (name.startsWith('/')) return name;
    const place = placeOf(name);
    if (place) return place;
    const all = (await world.find(name)).filter((i) => !folder || i.kind === 'directory');
    const stem = (i: Item) => i.name.replace(/\.[^.]+$/, '').toLowerCase();
    const same = (test: (i: Item) => boolean) => all.filter(test);
    const best = [same((i) => i.name.toLowerCase() === name.toLowerCase()), same((i) => stem(i) === name.toLowerCase()), all].find((l) => l.length) ?? [];
    if (!best.length) throw unclear(`I could not find ${folder ? 'a folder' : 'anything'} called “${name}” in your home folder.`);
    if (best.length > 1) {
      throw new Stop({ kind: 'choose', text: `Which “${name}” do you mean?`, options: best.slice(0, 6).map((i) => ({ label: i.path.replace(HOME, '~'), request: original.replace(original.includes(`"${text.trim()}"`) ? `"${text.trim()}"` : text.trim(), () => `"${i.path}"`) })) });
    }
    return best[0]!.path;
  };
  const where = (text: string | undefined) => (text ? item(text, true) : Promise.resolve(PLACES.desktop!));

  const list: [RegExp, (...m: (string | undefined)[]) => Draft[] | null | undefined | '' | Promise<Draft[] | null>][] = [
    // Time first: "start a timer" must not become the app "a timer".
    [new RegExp(`^(?:set|start|run|make)?\\s*(?:a |the )?(?:timer|countdown)(?: for| of)? ${SPAN}(?: (?:for|called|named) (.+))?$`, 'i'), (n, unit, label) => [['timer.start', { minutes: minutes(n!, unit!), ...(label && { label }) }]]],
    [new RegExp(`^(?:set|start|run|make)?\\s*(?:a |an )?${SPAN} (?:timer|countdown)(?: (?:for|called|named) (.+))?$`, 'i'), (n, unit, label) => [['timer.start', { minutes: minutes(n!, unit!), ...(label && { label }) }]]],
    [new RegExp(`^remind me in ${SPAN} (?:to |that |about )?(.+)$`, 'i'), (n, unit, label) => [['timer.start', { minutes: minutes(n!, unit!), label: label! }]]],
    [new RegExp(`^remind me (?:to |that |about )?(.+?) in ${SPAN}$`, 'i'), (label, n, unit) => [['timer.start', { minutes: minutes(n!, unit!), label: label! }]]],
    [/^remind me at ([\d:. apm]+?) (?:to |that |about )(.+)$/i, (time, label) => { const m = until(time!, world.now); return m === null ? null : [['timer.start', { minutes: m, label: label! }]]; }],
    [/^remind me (?:to |that |about )?(.+?) at ([\d:. apm]+)$/i, (label, time) => { const m = until(time!, world.now); return m === null ? null : [['timer.start', { minutes: m, label: label! }]]; }],
    [/^(?:start |set )?(?:a )?(?:timer|countdown|reminder)$|^remind me .+$/i, () => { throw unclear('For how long? Try “remind me in 20 minutes to stretch” or “10 minute timer”.'); }],
    [new RegExp(`^(?:let me )?(?:start |begin )?(?:a )?(?:focus|concentrate)(?: session)?(?: for ${SPAN})?$`, 'i'), (n, unit) => [['focus.start', n ? { minutes: minutes(n, unit!) } : {}]]],
    [/^(?:stop|end|cancel) (?:the |my )?(?:focus(?:ing)?|focus session)$/i, () => [['focus.stop']]],

    [/^(?:open |put |show |tile )?(.+?) (?:and|&|with) (.+?) (?:side by side|next to each other|together)$/i, (one, two) => beside(one!, two!)],
    [/^(?:open |put |show |tile )(.+?) (?:next to|beside) (.+)$/i, (one, two) => beside(one!, two!)],
    [/^(?:tile|arrange|organi[sz]e|line up) (?:everything|all(?: of)?(?: (?:my|the))? windows|(?:my |the )?windows)$/i, () => [['window.tileAll']]],
    [/^(?:show|go to|clear) (?:me )?(?:the |my )?desktop$|^(?:minimi[sz]e|hide) (?:everything|all(?: windows)?)$/i, () => [['desktop.show']]],
    [/^close (?:all|everything|all (?:the |my )?(?:windows|apps))(?: (?:except|but|apart from)(?: for)? (.+))?$/i, (but) => {
      const except = but && app(but);
      if (but && !except) throw unclear(`I don’t know an app called “${but}”.`);
      return [['window.closeAll', except ? { except } : {}]];
    }],
    [/^(?:close|quit|exit)(?: (?:this|the|the front|this one)(?: window)?)?$/i, () => [['window.close']]],
    [/^(?:close|quit|exit) (.+)$/i, (name) => { const id = app(name!); return id && [['window.close', { app: id }]]; }],
    [/^(?:reopen|bring back) (?:the |my )?(?:last |closed |last closed )*window$/i, () => [['window.reopen']]],
    [/^(minimi[sz]e|maximi[sz]e|full ?size)(?: (?:this|the)(?: window)?| (.+))?$/i, (verb, name) => {
      const id = name && app(name);
      return name && !id ? null : [[verb!.toLowerCase().startsWith('min') ? 'window.minimize' : 'window.maximize', id ? { app: id } : {}]];
    }],
    [/^(?:tile|snap|put|move) (?:this|it|the window|(.+?))(?: (?:to|on|in))?(?: the)? (left|right|top left|top right|bottom left|bottom right)(?: (?:half|side|corner))?$/i, (name, side) => {
      const id = name && app(name);
      return name && !id ? null : [...(id ? [['app.open', { app: id }] as Draft] : []), ['window.tile', { zone: side!.toLowerCase().replace(' ', '-'), ...(id && { app: id }) }]];
    }],
    [/^(?:go|switch|move) to (?:workspace|desktop) (\d)$/i, (n) => [['workspace.go', { number: Number(n) }]]],
    [/^(?:move|send) (?:this|it|the window|(.+?)) to (?:workspace|desktop) (\d)$/i, (name, n) => { const id = name && app(name); return name && !id ? null : [['window.send', { number: Number(n), ...(id && { app: id }) }]]; }],

    [/^(?:turn|switch) (on|off) (.+)$/i, (on, what) => toggle(what!, on!.toLowerCase() === 'on')],
    [/^(?:turn|switch) (.+) (on|off)$/i, (what, on) => toggle(what!, on!.toLowerCase() === 'on')],
    [/^(enable|disable|hide|show) (.+)$/i, (verb, what) => toggle(what!, /enable|show/i.test(verb!))],
    [/^(?:mute|silence|hide|stop) (?:the |my |all )?notifications$/i, () => [['settings.switch', { setting: 'doNotDisturb', on: true }]]],
    [/^(?:make|set|change|use|switch to)\b.*?\b(blue|electric|cyan|teal|turquoise|violet|purple|green|emerald|amber|orange|yellow|gold)\b(?: (?:accent|theme|colou?r|accent colou?r))?$/i, (color) => [['settings.accent', { color: COLORS[color!.toLowerCase()]! }]]],
    [/^(?:set|change|use|make|switch)\b.*\b(?:wallpaper|background)\b.*?\b([a-z]+)$|^(?:use|set)(?: the)? ([a-z]+) (?:as (?:the |my )?)?(?:wallpaper|background)$/i, (one, two) => {
      const wallpaper = (one ?? two)!.toLowerCase();
      if (!isWallpaperId(wallpaper)) throw unclear(`The wallpapers are ${Object.values(WALLPAPERS).map((w) => w.name).join(', ')}. To use a picture of yours, right-click it in Files.`);
      return [['settings.wallpaper', { wallpaper }]];
    }],
    [/^(?:move|put|set) (?:the )?dock (?:to |on |at )?(?:the )?(left|bottom)$/i, (position) => [['settings.dock', { position: position!.toLowerCase() }]]],

    [/^(?:create|make|add|new)(?: me)?(?: a)?(?: new)? folder(?: (?:called|named))? (.+?)(?: (?:in|on|inside|under) (?:the |my )?(.+?)(?: folder)?)?$/i, async (name, place) => [['file.folder', { name: name!, folder: await where(place) }]]],
    [/^(?:create|make|add|new)(?: me)?(?: a)?(?: new)?(?: text)? (?:file|document)(?: (?:called|named))? (.+?)(?: (?:in|on|inside|under) (?:the |my )?(.+?)(?: folder)?)?(?: (?:with|saying|containing|that says)(?: the text)? (.+))?$/i, async (name, place, text) =>
      [['file.create', { name: /\.\w+$/.test(name!) ? name! : `${name}.txt`, folder: await where(place), ...(text && { text }) }]]],
    [/^(?:(?:create|make|write|take|add|new)(?: me)?(?: a)?(?: new)? |jot down(?: a)? )?note(?:(?: that says| saying| to self|:| that| about)\s*(.+))?$/i, (text) => [['note.create', text ? { text } : {}]]],
    [/^(?:write|jot|note) down:? (.+)$/i, (text) => [['note.create', { text: text! }]]],
    [/^(move|copy) (.+?) (?:in)?to (?:the |my )?(.+?)(?: folder)?$/i, async (verb, what, place) => [[`file.${verb!.toLowerCase()}`, { path: await item(what!), folder: await item(place!, true) }]]],
    [/^rename (.+?) (?:to|as) (.+)$/i, async (what, name) => {
      const path = await item(what!);
      const ending = /\.\w+$/.exec(path)?.[0] ?? '';
      return [['file.rename', { path, name: /\.\w+$/.test(name!) ? name! : name! + ending }]];
    }],
    [/^(?:empty|clear|clean)(?: out)? (?:the |my )?(?:trash|bin|recycle bin)$/i, () => [['trash.empty']]],
    [/^(?:delete|trash|remove|bin|throw away|throw out) (.+)$/i, async (what) => [['file.trash', { path: await item(what!) }]]],

    [/^undo(?: that| it| the last (?:thing|step|action))?$|^take that back$/i, () => [['undo']]],
    [/^redo(?: that| it)?$/i, () => [['redo']]],
    [/^(?:save|remember) (?:this|these|my|the)(?: (?:desktop|layout|windows|setup))? as (.+)$/i, (name) => [['routine.save', { name: name! }]]],
    [/^(?:go )?(?:to )?(?:full ?screen)(?: mode)?$/i, () => [['system.fullscreen']]],
    [/^(?:suspend|sleep|go to sleep)$/i, () => [['system.suspend']]],
    [/^(?:restart|reboot|reload)(?: nexo ?os)?$/i, () => [['system.restart']]],
    [/^(?:help|show me (?:around|the tour)|(?:take|start) the tour)$/i, () => [['system.guide']]],

    [/^(?:open|launch|start|run|show(?: me)?|go to|switch to|bring up|do) (.+)$/i, async (what) => {
      const name = bare(what!).toLowerCase();
      const routine = world.routines.find((r) => r.name.toLowerCase() === what!.trim().toLowerCase() || r.name.toLowerCase() === name.replace(/ routine$/, ''));
      if (routine) return [['routine.run', { routine: routine.id }]];
      const pane = PANES.find((p) => name === `${p} settings` || name === `settings for ${p}`);
      if (pane) return [['settings.open', { pane }]];
      const place = placeOf(name);
      // "Notes" is an app as well as a folder, and the app is what people mean.
      const id = app(what!);
      if (id && !(place && name !== 'notes')) return [['app.open', { app: id }]];
      return [['file.open', { path: place ?? await item(what!) }]];
    }],
  ];

  const beside = (one: string, two: string): Draft[] | null => {
    const [left, right] = [app(one), app(two)];
    if (!left || !right || left === right) return null;
    return [['app.open', { app: left }], ['app.open', { app: right }], ['window.tile', { app: left, zone: 'left' }], ['window.tile', { app: right, zone: 'right' }]];
  };
  const toggle = (what: string, on: boolean): Draft[] | null => {
    const setting = SETTINGS.find(([test]) => test.test(what.trim().toLowerCase()))?.[1];
    return setting ? [['settings.switch', { setting, on }]] : /^notifications$/i.test(what.trim()) ? [['settings.switch', { setting: 'doNotDisturb', on: !on }]] : null;
  };

  return async (clause: string): Promise<ActionRef[] | null> => {
    for (const [test, make] of list) {
      const m = test.exec(clause);
      const steps = m && await make(...m.slice(1).map((part) => part && plain(part)));
      if (steps) return steps.map(finish);
    }
    return null;
  };
}

/** Questions with an answer rather than something to do. */
async function answer(text: string, world: World): Promise<Reply | null> {
  const ask = text.replace(/^(?:what(?:'s| is|’s)|how much is|calculate|work out|compute)\s+/i, '');
  const percent = /^(\d+(?:\.\d+)?) ?(?:%|percent) of (\d+(?:\.\d+)?)$/i.exec(ask);
  if (percent) return { kind: 'answer', text: `${ask} is ${formatResult((Number(percent[1]) / 100) * Number(percent[2]))}` };
  if (/^[\d\s.,+\-*/x^()%×÷√π]+$/i.test(ask) && /\d\s*[+\-*/x^%×÷]/i.test(ask)) {
    try { return { kind: 'answer', text: `${ask} = ${formatResult(evaluate(ask.replace(/,/g, '').replace(/x/gi, '*')))}` }; } catch { /* not a sum */ }
  }
  if (/^(?:the )?time(?: is it)?$|^what time is it$/i.test(ask)) return { kind: 'answer', text: `It is ${new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(world.now)}.` };
  if (/^(?:the )?(?:date|day)(?: is it)?(?: today)?$|^(?:what )?(?:day|date) is it(?: today)?$|^today(?:'s|’s) date$|^what (?:day|date) is (?:it|today)$/i.test(ask)) return { kind: 'answer', text: `It is ${new Intl.DateTimeFormat(undefined, { dateStyle: 'full' }).format(world.now)}.` };
  if (/^how much (?:space|storage|disk)\b/i.test(text) || /^(?:my )?(?:disk|storage) usage$/i.test(ask)) return { kind: 'answer', text: await world.usage() };
  const find = /^(?:find|search(?: for)?|look for|where(?: is|'s|’s| are))\s+(?:the |my |a )?(?:files? (?:called|named|about) )?(.+?)(?: files?)?$/i.exec(text);
  if (find) return { kind: 'files', query: find[1]!, items: (await world.find(find[1]!)).slice(0, 12) };
  if (/^(?:what can you do|who are you|what are you)$/i.test(text)) {
    return { kind: 'answer', text: 'I work out the steps for requests about this desktop: opening and arranging windows, files and folders, notes, timers, settings and routines. I am a set of rules running on this device, not a language model, so I will say so when I do not follow you.' };
  }
  return null;
}

export const localPlanner: Planner = {
  name: 'On this device',
  async plan(request, world) {
    // Quoted text is kept out of the way of the grammar, so that "salt and pepper" stays one name.
    const quoted: string[] = [];
    const text = request.trim().replace(/["“”]([^"“”]+)["“”]/g, (_, inner: string) => `\u0001${quoted.push(inner) - 1}\u0002`)
      .replace(/^(?:(?:hey|hi|ok|okay)[, ]+)?(?:nexo[, ]+)?(?:(?:please|can you|could you|would you|i want to|i want you to|i'd like to|let's)\s+)*/i, '').replace(/[\s,]*(?:please|for me|thanks|thank you)?[\s.!?]*$/i, '');
    // oxlint-disable-next-line no-control-regex
    const plain = (s: string) => s.replace(/\u0001(\d+)\u0002/g, (_, n: string) => quoted[Number(n)]!);
    if (!text) return { kind: 'unclear', text: 'Tell me what you would like to do.' };
    try {
      const known = await answer(plain(text), world);
      if (known) return known;
      const parse = rules(world, request, plain);
      const pieces = text.split(/(\s*(?:[,;.]\s*(?:and then|then|and)\s+|\s+(?:and then|then|and)\s+|[;,]\s*))/i);
      const steps: ActionRef[] = [];
      let verb = '';
      for (let i = 0; i < pieces.length;) {
        let taken = 0;
        // The longest stretch that makes sense wins: "and" often belongs inside a request.
        for (let end = pieces.length; end > i && !taken; end -= 2) {
          const clause = pieces.slice(i, end).join('');
          const first = /^(?:open|close|delete|trash|launch|start|show|minimi[sz]e)\b/i.exec(clause)?.[0];
          // "open files and notes" means the same verb twice.
          let found: ActionRef[] | null = null;
          try {
            found = await parse(clause) ?? (verb && !first ? await parse(`${verb} ${clause}`) : null);
          } catch (stop) {
            // Too long a stretch names things that do not exist. A shorter one may be right.
            if (end - i === 1 || !(stop instanceof Stop)) throw stop;
          }
          if (!found) continue;
          steps.push(...found);
          verb = first ?? verb;
          taken = end - i;
        }
        if (!taken) return { kind: 'unclear', text: `I did not follow “${plain(pieces[i]!)}”.${steps.length ? ' Nothing has been done.' : ''}` };
        i += taken + 1;
      }
      if (steps.length > MAX_STEPS) return { kind: 'unclear', text: `That is more than ${MAX_STEPS} steps. Try it in parts.` };
      return { kind: 'plan', steps };
    } catch (stop) {
      if (stop instanceof Stop) return stop.reply;
      throw stop;
    }
  },
};
