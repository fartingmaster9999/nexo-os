import { Delete } from 'lucide-react';
import { copyText } from '@/system/notifications';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useWindow } from '@/system/window-api';
import { cx } from '@/ui/cx';
import { errorText } from '@/fs/errors';
import { evaluate, formatResult, groupDigits } from './evaluate';

const KEYS = ['C', '(', ')', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '√', '0', '.', '='];
const EXTRA = ['π', '^', '%'];
const FROM_KEYBOARD: Record<string, string> = { '*': '×', '/': '÷', '-': '−', Enter: '=', Delete: 'C', Backspace: 'back', ',': '.', x: '×', p: 'π', r: '√' };
const OPERATORS = '+−×÷^';
const NAMES: Record<string, string> = { C: 'Clear', '÷': 'Divide', '×': 'Multiply', '−': 'Subtract', '+': 'Add', '=': 'Equals', '√': 'Square root', 'π': 'Pi', '^': 'Power', '%': 'Percent', '.': 'Decimal point', '(': 'Open parenthesis', ')': 'Close parenthesis' };

export default function CalculatorApp() {
  const win = useWindow();
  const [expression, setExpression] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [tape, setTape] = useState<{ expression: string; result: string }[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const display = useRef<HTMLDivElement>(null);

  useEffect(() => { if (win.focused) root.current?.focus({ preventScroll: true }); }, [win.focused]);
  useEffect(() => { if (display.current) display.current.scrollLeft = display.current.scrollWidth; }, [expression]);

  let preview = '';
  if (!done && /[+−×÷^√%π(]/.test(expression.slice(1))) try { preview = formatResult(evaluate(expression)); } catch { /* still typing */ }

  const press = (key: string) => {
    setError('');
    if (key === 'C') { setExpression(''); setDone(false); return; }
    if (key === 'back') { setExpression((e) => (done ? '' : e.slice(0, -1))); setDone(false); return; }
    if (key === '=') {
      if (!expression || done) return;
      try {
        const result = formatResult(evaluate(expression));
        setTape((t) => [...t, { expression, result }].slice(-30));
        setExpression(result.replace('-', '−'));
        setDone(true);
      } catch (e) { setError(errorText(e)); }
      return;
    }
    const operator = OPERATORS.includes(key) || key === '%';
    setExpression((e) => {
      const base = done && !operator ? '' : e; // a digit after "=" starts over; an operator carries on
      if (OPERATORS.includes(key) && key !== '−' && !base) return base;
      if (OPERATORS.includes(key) && OPERATORS.includes(base.at(-1) ?? ' ') && !(key === '−' && base.at(-1) !== '−')) return base.slice(0, -1) + key;
      if (key === '.' && /\d*\.\d*$/.test(base)) return base;
      return base + key;
    });
    setDone(false);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (e.key === 'c' && expression) void copyText(expression.replace('−', '-'));
      return;
    }
    if (e.key === 'Enter' && (e.target as Element).closest('[data-tape]')) return;
    const key = FROM_KEYBOARD[e.key] ?? e.key;
    if (![...KEYS, ...EXTRA, 'back'].includes(key) && e.key !== 'Escape') return;
    e.preventDefault();
    press(e.key === 'Escape' ? 'C' : key);
  };

  return (
    <div ref={root} tabIndex={-1} data-quiet-focus onKeyDown={onKeyDown} className="flex h-full flex-col outline-none">
      <ol data-tape aria-label="History" className="flex min-h-0 flex-1 flex-col-reverse overflow-auto px-4 pt-2 text-right font-mono text-xs">
        {[...tape].reverse().map((t, i) => (
          <li key={tape.length - i}><button type="button" title="Use this result" className="max-w-full truncate rounded px-1.5 py-0.5 text-dim hover:bg-white/8 hover:text-ink" onClick={() => { setExpression(t.result.replace('-', '−')); setDone(true); }}>{groupDigits(t.expression)} = {groupDigits(t.result)}</button></li>
        ))}
      </ol>
      <div className="px-5 pt-1 pb-3 text-right">
        <div ref={display} role="status" aria-label="Display" className="selectable overflow-x-auto font-mono text-[2.1rem] leading-tight whitespace-nowrap [scrollbar-width:none]">{groupDigits(expression) || '0'}</div>
        <div className={cx('h-5 truncate font-mono text-sm', error ? 'text-danger' : 'text-dim')} role={error ? 'alert' : undefined}>{error || (preview && `= ${groupDigits(preview)}`)}</div>
      </div>
      <div className="grid grid-cols-4 gap-px border-t border-line bg-line text-base">
        {[...EXTRA, 'back'].map((k) => <Key key={k} name={k} onPress={press} className="h-9 !text-sm text-dim" />)}
        {KEYS.map((k) => <Key key={k} name={k} onPress={press} className="h-[3.15rem]" />)}
      </div>
    </div>
  );
}

function Key({ name, onPress, className }: { name: string; onPress: (k: string) => void; className: string }) {
  const digit = /[\d.]/.test(name);
  return (
    <button type="button" tabIndex={0} aria-label={name === 'back' ? 'Backspace' : (NAMES[name] ?? name)} onClick={() => onPress(name)}
      className={cx('grid place-items-center transition-colors duration-75', className,
        name === '=' ? 'bg-accent-fill text-xl font-semibold text-accent-on hover:brightness-110 active:brightness-90' : digit ? 'bg-raised text-lg font-medium hover:bg-hover active:bg-[#343d4f]' : 'bg-surface hover:bg-overlay active:bg-hover',
        OPERATORS.includes(name) && 'text-xl text-accent-text', name === 'C' && 'text-danger')}>
      {name === 'back' ? <Delete size={17} /> : name}
    </button>
  );
}
