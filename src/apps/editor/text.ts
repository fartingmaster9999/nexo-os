import type { Language } from './highlight';

/** Replace `from`–`to` with `insert`, then select `select`. */
export interface Edit { from: number; to: number; insert: string; select?: [number, number] }

export function findAll(text: string, query: string, exact: boolean, limit = 10_000): number[] {
  if (!query) return [];
  // Lowering a letter can change its length in a few scripts, which would shift every match after it.
  const lower = text.toLowerCase();
  const fold = !exact && lower.length === text.length;
  const [hay, needle] = fold ? [lower, query.toLowerCase()] : [text, query];
  const out: number[] = [];
  for (let at = hay.indexOf(needle); at >= 0 && out.length < limit; at = hay.indexOf(needle, at + needle.length)) out.push(at);
  return out;
}

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1;
const lineEnd = (text: string, at: number) => { const end = text.indexOf('\n', at); return end < 0 ? text.length : end; };

/** Change every line the selection touches. A selection that ends at the start of a line leaves that line alone. */
function eachLine(text: string, from: number, to: number, change: (lines: string[]) => string[]): Edit | null {
  const start = lineStart(text, from);
  const end = lineEnd(text, to > from && text[to - 1] === '\n' ? to - 1 : to);
  const before = text.slice(start, end);
  const lines = before.split('\n');
  const changed = change(lines);
  const insert = changed.join('\n');
  if (insert === before) return null;
  const first = changed[0]!.length - lines[0]!.length;
  return { from: start, to: end, insert, select: from === to ? [Math.max(start, from + first), Math.max(start, from + first)] : [start, start + insert.length] };
}

/** Tab and Shift+Tab. Without a selection Tab types two spaces, as it always has. */
export function indentLines(text: string, from: number, to: number, less: boolean): Edit | null {
  if (!less && !text.slice(from, to).includes('\n')) return { from, to, insert: '  ' };
  const edit = eachLine(text, from, to, (lines) => lines.map((l) => (less ? l.replace(/^(?:\t| {1,2})/, '') : l && `  ${l}`)));
  // Nothing to take away. Still handled, so that focus does not jump out of the field.
  return edit ?? { from, to, insert: text.slice(from, to), select: [from, to] };
}

/** Enter keeps the indentation, continues a list, and ends a list on an empty item. */
export function newLine(text: string, from: number, to: number, language: Language = 'plain'): Edit | null {
  const start = lineStart(text, from);
  const line = text.slice(start, from);
  const item = /^(\s*)(?:([-*+])|(\d+)([.)]))(\s+)(\[[ xX]\]\s+)?/.exec(line);
  if (item) {
    if (item[0].length === line.length && from === to && from === lineEnd(text, from)) return { from: start, to: from, insert: '' };
    const mark = item[2] ?? `${Number(item[3]) + 1}${item[4]}`;
    return { from, to, insert: `\n${item[1]}${mark}${item[5]}${item[6] ? '[ ] ' : ''}` };
  }
  const indent = /^[ \t]*/.exec(line)![0] + ((language === 'python' ? /[{[(:]$/ : /[{[(]$/).test(line) ? '  ' : '');
  return indent ? { from, to, insert: `\n${indent}` } : null;
}

const COMMENTS: Partial<Record<Language, [string, string]>> = { script: ['// ', ''], python: ['# ', ''], shell: ['# ', ''], css: ['/* ', ' */'], html: ['<!-- ', ' -->'], markdown: ['<!-- ', ' -->'] };
export function toggleComment(text: string, from: number, to: number, language: Language): Edit | null {
  const [open, close] = COMMENTS[language] ?? [];
  if (!open) return null;
  return eachLine(text, from, to, (lines) => {
    const full = lines.filter((l) => l.trim());
    const on = full.length > 0 && full.every((l) => l.trimStart().startsWith(open.trim()));
    return lines.map((l) => {
      if (!l.trim()) return l;
      const indent = /^\s*/.exec(l)![0];
      const rest = l.slice(indent.length);
      if (!on) return `${indent}${open}${rest}${close}`;
      const bare = rest.slice(rest.startsWith(open) ? open.length : open.trim().length);
      return indent + (close && bare.endsWith(close) ? bare.slice(0, -close!.length) : bare);
    });
  });
}
