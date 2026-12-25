import { extname } from '@/fs/path';

export type Language = 'plain' | 'markdown' | 'script' | 'json' | 'css' | 'html' | 'python' | 'shell';
export type Token = [kind: 'text' | 'comment' | 'string' | 'number' | 'keyword' | 'name' | 'mark', text: string];

const BY_EXTENSION: Record<string, Language> = {
  '.md': 'markdown', '.js': 'script', '.mjs': 'script', '.cjs': 'script', '.jsx': 'script', '.ts': 'script', '.tsx': 'script', '.java': 'script', '.c': 'script', '.h': 'script', '.cpp': 'script', '.cs': 'script', '.go': 'script', '.rs': 'script', '.swift': 'script', '.kt': 'script',
  '.json': 'json', '.css': 'css', '.html': 'html', '.htm': 'html', '.xml': 'html', '.svg': 'html', '.py': 'python', '.sh': 'shell', '.bash': 'shell', '.yml': 'shell', '.yaml': 'shell', '.toml': 'shell', '.ini': 'shell', '.conf': 'shell',
};
export const languageOf = (name: string): Language => BY_EXTENSION[extname(name)] ?? 'plain';

const words = (list: string) => list.split(' ').join('|');
const SCRIPT = words('abstract as async await bool boolean break case catch char class const continue debugger def default delete do double else enum export extends extern false final finally float fn for from func function get if impl implements import in instanceof int interface let long match mod mut namespace new nil null of package private protected pub public return self set short static string struct super switch this throw trait true try type typeof undefined unsafe use using var virtual void while with yield');
const PYTHON = words('and as assert async await break case class continue def del elif else except False finally for from global if import in is lambda match None nonlocal not or pass raise return self True try while with yield');
const SHELL = words('case do done elif else esac export false fi for function if in local return then true while');

/**
 * One expression per language. Each named group is a kind of token, and the first that matches wins.
 * This colors code, it does not understand it: a rough result quickly beats a perfect one late.
 */
const NUMBER = String.raw`(?<number>\b(?:0x[\da-f_]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)\w*)`;
const QUOTES = String.raw`"(?:[^"\\]|\\.)*(?:"|$)|'(?:[^'\\]|\\.)*(?:'|$)`;
const RULES: Record<Exclude<Language, 'plain'>, RegExp> = {
  script: new RegExp(String.raw`(?<comment>\/\/.*)|(?<string>${QUOTES})|${NUMBER}|(?<keyword>\b(?:${SCRIPT})\b)|(?<name>\b[A-Za-z_$][\w$]*(?=\s*\())`, 'gi'),
  json: new RegExp(String.raw`(?<name>"(?:[^"\\]|\\.)*"(?=\s*:))|(?<string>${QUOTES})|${NUMBER}|(?<keyword>\b(?:true|false|null)\b)`, 'gi'),
  css: new RegExp(String.raw`(?<string>${QUOTES})|(?<keyword>@[\w-]+|!important)|(?<name>[\w-]+(?=\s*:[^:]))|(?<number>#[\da-f]{3,8}\b|-?\b\d+(?:\.\d+)?(?:%|[a-z]+)?)|(?<mark>[.#][\w-]+)`, 'gi'),
  html: new RegExp(String.raw`(?<keyword><\/?[\w:-]+|\/?>|<!\w+)|(?<string>${QUOTES})|(?<name>\b[\w:-]+(?==))|(?<mark>&[\w#]+;)`, 'gi'),
  python: new RegExp(String.raw`(?<comment>#.*)|(?<string>${QUOTES})|${NUMBER}|(?<keyword>\b(?:${PYTHON})\b)|(?<mark>@\w+)|(?<name>\b\w+(?=\s*\())`, 'g'),
  shell: new RegExp(String.raw`(?<comment>(?:^|(?<=\s))#.*)|(?<string>${QUOTES})|(?<mark>\$\{?\w+\}?)|${NUMBER}|(?<keyword>\b(?:${SHELL})\b)|(?<name>^\s*[\w.-]+(?=\s*[:=]))`, 'g'),
  markdown: /(?<keyword>^\s{0,3}#{1,6}\s.*)|(?<comment>^\s*>.*)|(?<mark>^\s*(?:[-*+]|\d+[.)])(?=\s)|^\s*(?:[-*_]\s*){3,}$)|(?<string>`[^`]+`)|(?<name>\[[^\]]*\]\([^)]*\)|https?:\/\/\S+)|(?<number>\*\*[^*]+\*\*|__[^_]+__)/g,
};

/** Things that run over several lines: how they begin, how they end, and what they look like. */
const BLOCKS: Partial<Record<Language, { open: RegExp; close: string; kind: Token[0] }[]>> = {
  script: [{ open: /\/\*/, close: '*/', kind: 'comment' }, { open: /`/, close: '`', kind: 'string' }],
  css: [{ open: /\/\*/, close: '*/', kind: 'comment' }],
  html: [{ open: /<!--/, close: '-->', kind: 'comment' }],
  python: [{ open: /"""/, close: '"""', kind: 'string' }, { open: /'''/, close: "'''", kind: 'string' }],
  markdown: [{ open: /^\s*```/, close: '```', kind: 'string' }],
};

function inline(text: string, rule: RegExp): Token[] {
  const out: Token[] = [];
  let from = 0;
  for (const m of text.matchAll(rule)) {
    if (!m[0]) continue;
    if (m.index > from) out.push(['text', text.slice(from, m.index)]);
    const [kind] = Object.entries(m.groups!).find(([, part]) => part !== undefined)!;
    out.push([kind as Token[0], m[0]]);
    from = m.index + m[0].length;
  }
  if (from < text.length) out.push(['text', text.slice(from)]);
  return out;
}

/** Tokens for each line by its text, language and the block it starts in. */
let cache = new Map<string, { tokens: Token[]; next: number }>();

export function tokenize(text: string, language: Language): Token[][] {
  const lines = text.split('\n');
  // Lines can only be told apart by their text, so a long session would otherwise keep every edit.
  if (cache.size > 20_000) cache = new Map();
  let inside = -1;
  return lines.map((line) => {
    const key = `${language}${inside}:${line}`;
    let known = cache.get(key);
    if (!known) cache.set(key, known = one(line, language, inside));
    inside = known.next;
    return known.tokens;
  });
}

/** Files made by machines can hold everything in one line. Coloring that would hold up typing. */
const MAX_LINE = 5000;

function one(line: string, language: Language, inside: number): { tokens: Token[]; next: number } {
  if (language === 'plain' || line.length > MAX_LINE) return { tokens: line ? [['text', line]] : [], next: inside };
  const blocks = BLOCKS[language] ?? [];
  const rule = RULES[language];
  const tokens: Token[] = [];
  let rest = line;
  let block = inside;
  while (rest) {
    if (block >= 0) {
      const { close, kind } = blocks[block]!;
      const end = rest.indexOf(close);
      const cut = end < 0 ? rest.length : end + close.length;
      tokens.push([kind, rest.slice(0, cut)]);
      rest = rest.slice(cut);
      if (end < 0) break;
      block = -1;
      continue;
    }
    // A block may only begin outside strings and line comments, so look at the ordinary tokens first.
    const plain = inline(rest, rule);
    let at = 0;
    let found = -1;
    for (const [kind, part] of plain) {
      if (kind !== 'comment' && (kind !== 'string' || language === 'python')) {
        found = blocks.findIndex((b) => b.open.test(part) || (part.length < 3 && b.open.test(rest.slice(at)) && b.open.exec(rest.slice(at))!.index === 0));
        if (found >= 0) { at += Math.max(0, blocks[found]!.open.exec(rest.slice(at))!.index); break; }
      }
      at += part.length;
    }
    if (found < 0) { tokens.push(...plain); break; }
    const [begin] = blocks[found]!.open.exec(rest.slice(at))!;
    if (at) tokens.push(...inline(rest.slice(0, at), rule));
    // What opens the block belongs to it. It must not be taken for its end, so it is consumed here.
    const after = rest.slice(at + begin.length);
    const end = after.indexOf(blocks[found]!.close);
    const cut = at + begin.length + (end < 0 ? after.length : end + blocks[found]!.close.length);
    tokens.push([blocks[found]!.kind, rest.slice(at, cut)]);
    rest = rest.slice(cut);
    if (end < 0) block = found;
  }
  return { tokens, next: block };
}
