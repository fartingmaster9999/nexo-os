import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { formatLap, offsetLabel, parseZones, searchZones, zoneOffset } from '@/apps/clock/time';
import { languageOf, tokenize, type Language } from '@/apps/editor/highlight';
import { findAll, indentLines, newLine, toggleComment, type Edit } from '@/apps/editor/text';
import { endPoint } from '@/apps/sketch/strokes';
import { formatCountdown, formatSpan } from '@/lib/format';
import { Markdown } from '@/lib/markdown';

/** Apply an edit and mark the selection it leaves: "a[b]c", or "ab|" for a bare cursor. */
const apply = (text: string, e: Edit | null) => {
  if (!e) return null;
  const out = text.slice(0, e.from) + e.insert + text.slice(e.to);
  const [a, b] = e.select ?? [e.from + e.insert.length, e.from + e.insert.length];
  return a === b ? `${out.slice(0, a)}|${out.slice(a)}` : `${out.slice(0, a)}[${out.slice(a, b)}]${out.slice(b)}`;
};
/** The same notation, going in. */
const at = (marked: string): [string, number, number] => {
  const bar = marked.indexOf('|');
  if (bar >= 0) return [marked.replace('|', ''), bar, bar];
  return [marked.replace(/[[\]]/g, ''), marked.indexOf('['), marked.indexOf(']') - 1];
};

describe('editing text', () => {
  it('finds every match, and never overlapping ones', () => {
    expect(findAll('Aa aA', 'aa', false)).toEqual([0, 3]);
    expect(findAll('Aa aA', 'aA', true)).toEqual([3]);
    expect(findAll('aaaa', 'aa', false)).toEqual([0, 2]);
    expect(findAll('abc', '', false)).toEqual([]);
    expect(findAll('x'.repeat(50), 'x', true, 10)).toHaveLength(10);
    // Lowering İ makes the text longer, so every later match would be off by one.
    expect(findAll('İ needle', 'needle', false)).toEqual([2]);
  });
  it('indents and outdents the lines a selection touches', () => {
    const tab = (s: string, less = false) => apply(at(s)[0], indentLines(...at(s), less));
    expect(tab('ab|c')).toBe('ab  |c');
    expect(tab('[one\n\ntwo]\nx')).toBe('[  one\n\n  two]\nx');
    expect(tab('[one\n]two')).toBe('[  one]\ntwo');
    expect(tab('  a|b', true)).toBe('a|b');
    expect(tab(' |x', true)).toBe('|x');
    expect(tab('a|b', true)).toBe('a|b');
  });
  it('carries indentation and lists on to the next line', () => {
    const enter = (s: string, language?: Language) => apply(at(s)[0], newLine(...at(s), language));
    expect(enter('  a|')).toBe('  a\n  |');
    expect(enter('- one|')).toBe('- one\n- |');
    expect(enter('9. nine|')).toBe('9. nine\n10. |');
    expect(enter('- [x] done|')).toBe('- [x] done\n- [ ] |');
    expect(enter('- one\n- |')).toBe('- one\n|');
    expect(enter('if (x) {|', 'script')).toBe('if (x) {\n  |');
    expect(enter('def f():|', 'python')).toBe('def f():\n  |');
    expect(enter('plain|')).toBeNull();
  });
  it('comments lines out and back in', () => {
    const toggle = (s: string, language: Language) => apply(at(s)[0], toggleComment(...at(s), language));
    expect(toggle('[a\n  b]', 'script')).toBe('[// a\n  // b]');
    expect(toggle('[// a\n  // b]', 'script')).toBe('[a\n  b]');
    expect(toggle('[// a\nb]', 'script')).toBe('[// // a\n// b]');
    expect(toggle('a|', 'css')).toBe('/* a */|');
    expect(toggle('a|', 'json')).toBeNull();
  });
});

describe('syntax colors', () => {
  const kinds = (text: string, language: Language) => tokenize(text, language).map((line) => line.filter(([k]) => k !== 'text').map(([k, t]) => `${k}:${t}`));
  it('knows a language by its extension', () => {
    expect([languageOf('a.ts'), languageOf('README.md'), languageOf('x.unknown'), languageOf('Makefile')]).toEqual(['script', 'markdown', 'plain', 'plain']);
  });
  it('follows comments and strings over several lines', () => {
    expect(kinds('a /* b\nc */ return 1', 'script')).toEqual([['comment:/* b'], ['comment:c */', 'keyword:return', 'number:1']]);
    expect(kinds('"/*" x\nconst', 'script')).toEqual([['string:"/*"'], ['keyword:const']]);
    expect(kinds('```\n# no\n```\n# yes', 'markdown')).toEqual([['string:```'], ['string:# no'], ['string:```'], ['keyword:# yes']]);
  });
  it.each(['plain', 'markdown', 'script', 'json', 'css', 'html', 'python', 'shell'] as const)('never loses or changes a character of %s', (language) => {
    const text = 'a "b\\" /* c\n`d ${e}\n<!-- f="g" -->\n"""h\n\'\'\' # i\n\n\t{ "k": -1.5e3 } é 🙂\n```\n- [x] **l** *m*\n';
    expect(tokenize(text, language).map((line) => line.map(([, part]) => part).join('')).join('\n')).toBe(text);
  });
  it('stays quick on text made to be slow', () => {
    const from = performance.now();
    for (const line of ['"\\', '(', '`', 'a_', '* ', '- '].flatMap((s) => [s.repeat(4999 / s.length), s.repeat(40_000)])) for (const l of ['script', 'markdown', 'html', 'css'] as const) tokenize(line, l);
    expect(performance.now() - from).toBeLessThan(1000);
  });
});

describe('markdown', () => {
  const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text })).replace(/ (class|style)="[^"]*"/g, '');
  it('shows the usual elements', () => {
    expect(html('# A **b**')).toContain('<h1>A <strong>b</strong></h1>');
    expect(html('one\ntwo  \nthree')).toContain('<p>one two\nthree</p>');
    expect(html('`**x**`')).toContain('<code>**x**</code>');
    expect(html('| a | b |\n|---|---|\n| 1 |')).toContain('<tr><td>1</td><td></td></tr>');
    expect(html('```\n<b>\n```')).toContain('<pre>&lt;b&gt;</pre>');
    expect(html('- [x] done')).toContain('☑');
    expect(html('snake_case_name 2*3*4')).toContain('snake_case_name');
  });
  it('never lets a document bring markup, scripts or script links', () => {
    const out = html('<script>alert(1)</script> <img src=x onerror=a> [x](javascript:alert(1)) [y](data:text/html,1) ![z](https://track.example/p.png)');
    expect(out).not.toMatch(/<(script|img|iframe)|href=/);
    expect(html('[ok](https://example.com)')).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">ok</a>');
  });
  it('gets through broken input', () => {
    for (const bad of ['```', '|', '| a |\n|-', '> ', '- ', '[', '**', '#', '\n\n', '*'.repeat(3000)]) expect(() => html(bad)).not.toThrow();
  });
});

describe('time', () => {
  it('writes lengths of time', () => {
    expect([formatLap(0), formatLap(62_345), formatLap(3_723_450)]).toEqual(['0:00.00', '1:02.34', '1:02:03.45']);
    expect([formatCountdown(0), formatCountdown(1), formatCountdown(245_000), formatCountdown(3_845_000)]).toEqual(['0:00', '0:01', '4:05', '1:04:05']);
    expect([formatSpan(1000), formatSpan(5_400_000), formatSpan(3_661_000), formatSpan(60_000)]).toEqual(['1 second', '1 hour 30 minutes', '1 hour 1 minute', '1 minute']);
  });
  it('compares zones, across midnight and with odd offsets', () => {
    const noon = new Date('2026-01-15T12:00:00Z');
    expect(zoneOffset('Asia/Kolkata', noon)).toBe(330);
    expect(zoneOffset('America/New_York', new Date('2026-07-15T12:00:00Z'))).toBe(-240);
    expect(offsetLabel('Asia/Tokyo', new Date('2026-01-15T18:00:00Z'), 0)).toBe('Tomorrow, 9 hours ahead');
    expect(offsetLabel('America/Los_Angeles', new Date('2026-01-15T03:00:00Z'), 0)).toBe('Yesterday, 8 hours behind');
    expect(offsetLabel('Asia/Kolkata', noon, 0)).toBe('Today, 5:30 hours ahead');
    expect(offsetLabel('Europe/London', noon, 0)).toBe('Today, same time as here');
  });
  it('finds cities and ignores zones that do not exist', () => {
    expect(searchZones('new y')[0]).toBe('America/New_York');
    expect(searchZones('')).toEqual([]);
    expect(parseZones('["Asia/Tokyo","Nope/Nowhere",3,"Asia/Tokyo"]')).toEqual(['Asia/Tokyo']);
    expect(parseZones('[]')).toEqual([]);
    for (const bad of [null, '{', 'null', '5']) expect(parseZones(bad)).toHaveLength(3);
  });
});

describe('sketch', () => {
  it('straightens lines and evens out shapes with Shift', () => {
    expect(endPoint('line', [0, 0], [10, 3], false)).toEqual([10, 3]);
    const [x, y] = endPoint('arrow', [0, 0], [10, 1], true);
    expect(y).toBeCloseTo(0);
    expect(x).toBeCloseTo(Math.hypot(10, 1));
    expect(endPoint('box', [5, 5], [1, 15], true)).toEqual([-5, 15]);
  });
});
