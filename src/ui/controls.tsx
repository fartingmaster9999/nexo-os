import type { ButtonHTMLAttributes, ComponentType, CSSProperties, ReactNode } from 'react';
import { cx } from './cx';

type Glyph = ComponentType<{ size?: number | string; strokeWidth?: number | string; className?: string }>;

const TONES = {
  default: 'bg-hover hover:bg-[#343d4f] active:bg-overlay',
  accent: 'bg-accent-fill text-accent-on font-medium hover:brightness-110 active:brightness-95',
  danger: 'bg-danger-fill text-white font-medium hover:brightness-110 active:brightness-95',
  ghost: 'hover:bg-white/8 active:bg-white/12',
};

export function Button({ tone = 'default', icon: Icon, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof TONES; icon?: Glyph }) {
  return (
    <button type="button" {...rest}
      className={cx('inline-flex h-[1.9rem] shrink-0 items-center justify-center gap-1.5 rounded-control px-3 whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-40', TONES[tone], className)}>
      {Icon && <Icon size={15} strokeWidth={2} />}{children}
    </button>
  );
}

export function IconButton({ label, icon: Icon, active, size = 16, className, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { label: string; icon: Glyph; active?: boolean; size?: number }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={active} {...rest}
      className={cx('inline-grid size-[1.85rem] shrink-0 place-items-center rounded-control text-dim transition-colors hover:bg-white/8 hover:text-ink active:bg-white/12 disabled:pointer-events-none disabled:opacity-35',
        active && 'bg-white/10 text-ink', className)}>
      <Icon size={size} strokeWidth={1.9} />
    </button>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={cx('relative h-[1.35rem] w-10 shrink-0 rounded-full transition-colors disabled:opacity-40', checked ? 'bg-accent-fill' : 'bg-white/16')}>
      <span className={cx('absolute top-[0.175rem] left-[0.2rem] size-4 rounded-full bg-white shadow-md transition-transform duration-200 ease-shell', checked && 'translate-x-[1.1rem]')} />
    </button>
  );
}

export function Slider({ value, min, max, step, onChange, label, format }: { value: number; min: number; max: number; step: number; onChange: (n: number) => void; label: string; format?: (n: number) => string }) {
  return (
    <span className="flex w-52 max-w-full items-center gap-3">
      <input type="range" className="slider" aria-label={label} aria-valuetext={format?.(value)} {...{ value, min, max, step }}
        style={{ '--fill': `${((value - min) / (max - min)) * 100}%` } as CSSProperties} onChange={(e) => onChange(Number(e.target.value))} />
      {format && <span className="w-11 shrink-0 text-right text-xs text-dim tabular-nums">{format(value)}</span>}
    </span>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <span role="radiogroup" aria-label={label} className="inline-flex rounded-control bg-black/30 p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}
          className={cx('h-[1.6rem] rounded-[5px] px-3 transition-colors', o.value === value ? 'bg-hover text-ink shadow-sm' : 'text-dim hover:text-ink')}>
          {o.label}
        </button>
      ))}
    </span>
  );
}

export function EmptyState({ icon: Icon, title, children }: { icon: Glyph; title: string; children?: ReactNode }) {
  return (
    <div className="grid h-full place-content-center justify-items-center gap-2 p-8 text-center">
      <Icon size={34} strokeWidth={1.3} className="mb-1 text-faint" />
      <p className="text-base font-medium">{title}</p>
      {children && <div className="grid max-w-[34ch] justify-items-center gap-3 text-dim">{children}</div>}
    </div>
  );
}

export const Spinner = ({ label = 'Loading' }: { label?: string }) => (
  <span role="status" aria-label={label} className="block size-6 rounded-full border-2 border-white/15 border-t-accent" style={{ animation: 'spin 0.7s linear infinite' }} />
);
