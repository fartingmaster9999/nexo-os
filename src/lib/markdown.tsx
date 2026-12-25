import type { ReactNode } from 'react';

/**
 * Markdown as React elements. There is no HTML in between, so a document can never bring markup or
 * scripts of its own: anything that is not understood here is shown as the text it is.
 */
const INLINE = /(`+)(.+?)\1|\*\*(.+?)\*\*|__(.+?)__|~~(.+?)~~|\*([^\s*](?:.*?[^\s*])?)\*|\b_([^_]+?)_\b|!?\[([^\]]*)\]\(([^)\s]+)[^)]*\)|(https?:\/\/[^\s<>)]+)/s;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  for (let key = 0; rest; key++) {
    const m = INLINE.exec(rest);
    if (!m) { out.push(rest); break; }
    if (m.index) out.push(rest.slice(0, m.index));
    const [whole, , code, strong, strong2, gone, em, em2, label, href, bare] = m;
    const url = href ?? bare;
    if (code !== undefined) out.push(<code key={key} className="rounded bg-white/9 px-1.5 py-0.5 font-mono text-[0.88em]">{code}</code>);
    else if (strong ?? strong2) out.push(<strong key={key}>{inline((strong ?? strong2)!)}</strong>);
    else if (gone) out.push(<s key={key}>{inline(gone)}</s>);
    else if (em ?? em2) out.push(<em key={key}>{inline((em ?? em2)!)}</em>);
    else if (whole.startsWith('!')) out.push(<span key={key} className="text-dim">[{label || 'image'}]</span>);
    else if (/^https?:\/\//.test(url!)) out.push(<a key={key} href={url} target="_blank" rel="noopener noreferrer" className="text-accent-text underline underline-offset-2">{label ? inline(label) : url}</a>);
    else out.push(<span key={key} title={url} className="underline decoration-dotted">{label ? inline(label) : url}</span>);
    rest = rest.slice(m.index + whole.length);
  }
  return out;
}

const HEADINGS = ['text-[1.6em] font-semibold', 'text-[1.3em] font-semibold', 'text-[1.12em] font-semibold', 'font-semibold', 'font-semibold text-dim', 'font-semibold text-dim'];
const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const key = i;
    const line = lines[i]!;
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    const fence = /^\s*(```|~~~)/.exec(line);
    if (!line.trim()) i++;
    else if (fence) {
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i]!.trim().startsWith(fence[1]!); i++) body.push(lines[i]!);
      i++;
      out.push(<pre key={key} className="overflow-x-auto rounded-lg bg-black/35 p-3.5 font-mono text-[0.88em] leading-relaxed">{body.join('\n')}</pre>);
    } else if (heading) {
      const Tag = `h${heading[1]!.length}` as 'h1';
      out.push(<Tag key={key} className={`mt-2 leading-tight ${HEADINGS[heading[1]!.length - 1]}`}>{inline(heading[2]!)}</Tag>);
      i++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push(<hr key={key} className="border-line-strong" />);
      i++;
    } else if (line.trimStart().startsWith('>')) {
      const body: string[] = [];
      for (; i < lines.length && lines[i]!.trimStart().startsWith('>'); i++) body.push(lines[i]!.replace(/^\s*>\s?/, ''));
      out.push(<blockquote key={key} className="border-l-2 border-accent pl-4 text-dim"><Markdown text={body.join('\n')} /></blockquote>);
    } else if (LIST.test(line)) {
      const items: { depth: number; mark: string; text: string }[] = [];
      for (; i < lines.length && lines[i]!.trim(); i++) {
        const m = LIST.exec(lines[i]!);
        if (m) items.push({ depth: Math.min(5, Math.floor(m[1]!.length / 2)), mark: m[2]!, text: m[3]! });
        else items.at(-1)!.text += ` ${lines[i]!.trim()}`;
      }
      out.push(
        <ul key={key} className="grid gap-1">
          {items.map((item, n) => {
            const task = /^\[([ xX])\]\s+(.*)$/s.exec(item.text);
            return (
              <li key={n} className="flex gap-2.5" style={{ paddingLeft: `${item.depth * 1.4}em` }}>
                <span aria-hidden className="shrink-0 text-dim tabular-nums">{task ? (task[1] === ' ' ? '☐' : '☑') : /\d/.test(item.mark) ? item.mark : '•'}</span>
                <span className={task && task[1] !== ' ' ? 'min-w-0 text-dim line-through' : 'min-w-0'}>{inline(task ? task[2]! : item.text)}</span>
              </li>
            );
          })}
        </ul>);
    } else if (line.includes('|') && /^[\s|:-]*-[\s|:-]*$/.test(lines[i + 1] ?? '') && lines[i + 1]!.includes('|')) {
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.includes('|'); i++) rows.push(cells(lines[i]!));
      out.push(
        <table key={key} className="w-full border-collapse text-left [&_:is(td,th)]:border [&_:is(td,th)]:border-line-strong [&_:is(td,th)]:px-3 [&_:is(td,th)]:py-1.5">
          <thead><tr>{head.map((c, n) => <th key={n}>{inline(c)}</th>)}</tr></thead>
          <tbody>{rows.map((row, r) => <tr key={r}>{head.map((_, n) => <td key={n}>{inline(row[n] ?? '')}</td>)}</tr>)}</tbody>
        </table>);
    } else {
      const body: string[] = [];
      for (; i < lines.length && lines[i]!.trim() && !/^(#{1,6}\s|\s*(```|~~~|>))/.test(lines[i]!) && !(body.length && LIST.test(lines[i]!)); i++) body.push(lines[i]!);
      out.push(<p key={key} className="whitespace-pre-line">{inline(body.map((l, n) => l.trim() + (n === body.length - 1 ? '' : / {2}$|\\$/.test(l) ? '\n' : ' ')).join(''))}</p>);
    }
  }
  return <div className="selectable grid grid-cols-[minmax(0,1fr)] gap-3 font-body leading-[1.65] break-words">{out}</div>;
}
