import { useEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { errorText } from '@/fs/errors';
import { Button } from './controls';

export interface DialogSpec {
  title: string;
  body?: ReactNode;
  confirm: string;
  tone?: 'accent' | 'danger';
  cancel?: string;
  /** A third choice, such as "Discard". */
  alternative?: string;
  input?: { label: string; value: string; /** Preselect the stem, not the extension. */ selectStem?: boolean };
  /** Runs on confirm. Throwing keeps the dialog open with the message shown inline. */
  submit?: (value: string) => void | Promise<void>;
}
export type DialogResult = 'confirm' | 'alternative' | 'cancel';

/** Dialogs belong to a window id, or to "shell" for desktop-wide ones. */
export const SHELL_SCOPE = 'shell';
const useDialogs = create<Record<string, { id: number; spec: DialogSpec; resolve: (r: DialogResult) => void } | undefined>>(() => ({}));
let nextId = 1;

export function ask(scope: string, spec: DialogSpec): Promise<DialogResult> {
  useDialogs.getState()[scope]?.resolve('cancel');
  return new Promise((done) => {
    const id = nextId++;
    const resolve = (result: DialogResult) => {
      // One that was replaced while still busy must not close the one after it.
      if (useDialogs.getState()[scope]?.id === id) useDialogs.setState({ [scope]: undefined });
      done(result);
    };
    useDialogs.setState({ [scope]: { id, spec, resolve } });
  });
}

export function DialogLayer({ scope }: { scope: string }) {
  const open = useDialogs((s) => s[scope]);
  return open ? <Dialog key={open.id} spec={open.spec} resolve={open.resolve} fixed={scope === SHELL_SCOPE} /> : null;
}

function Dialog({ spec, resolve, fixed }: { spec: DialogSpec; resolve: (r: DialogResult) => void; fixed: boolean }) {
  const [value, setValue] = useState(spec.input?.value ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const dot = el.value.lastIndexOf('.');
    el.setSelectionRange(0, spec.input?.selectStem && dot > 0 ? dot : el.value.length);
  }, [spec]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await spec.submit?.(value.trim());
      resolve('confirm');
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
      input.current?.focus();
    }
  };

  return (
    <Modal label={spec.title} fixed={fixed} onEscape={() => resolve('cancel')}>
      <form className="grid w-[23rem] max-w-full gap-3 p-5" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <h2 className="text-lg font-semibold">{spec.title}</h2>
        {spec.body && <div className="text-dim">{spec.body}</div>}
        {spec.input && (
          <label className="grid gap-1.5">
            <span className="text-xs text-dim">{spec.input.label}</span>
            <input ref={input} autoFocus className="field" value={value} spellCheck={false} aria-invalid={Boolean(error)}
              onChange={(e) => { setValue(e.target.value); setError(''); }} />
          </label>
        )}
        {error && <p role="alert" className="text-danger">{error}</p>}
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          {spec.alternative && <Button className="mr-auto" onClick={() => resolve('alternative')}>{spec.alternative}</Button>}
          {/* Enter must not delete anything that was not read first. */}
          <Button autoFocus={spec.tone === 'danger' && !spec.input} onClick={() => resolve('cancel')}>{spec.cancel ?? 'Cancel'}</Button>
          <Button type="submit" tone={spec.tone ?? 'accent'} autoFocus={spec.tone !== 'danger' && !spec.input} disabled={busy || (spec.input && !value.trim())}>{spec.confirm}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Dimmed, focus-trapping surface that covers its window, or the whole screen when `fixed`. */
export function Modal({ label, children, onEscape, fixed = false }: { label: string; children: ReactNode; onEscape: () => void; fixed?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // Captured while rendering: by the time effects run, autoFocus has already moved focus here.
  const [previous] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.querySelector<HTMLElement>('input,button')?.focus();
    return () => previous?.focus?.();
  }, [previous]);
  return (
    <div className={`${fixed ? 'fixed z-[80]' : 'absolute z-30'} inset-0 grid animate-fade place-items-center overflow-auto rounded-[inherit] bg-black/55 p-4`} data-no-drag>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={label} className="popover max-w-full overflow-hidden"
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.stopPropagation(); onEscape(); }
          // A key still held down from before is not an answer to this.
          if (e.repeat && (e.key === 'Enter' || e.key === ' ') && !(e.target instanceof HTMLTextAreaElement)) e.preventDefault();
          if (e.key !== 'Tab') return;
          const all = [...ref.current!.querySelectorAll<HTMLElement>('input,button:not(:disabled),[tabindex="0"]')];
          const edge = e.shiftKey ? all[0] : all.at(-1);
          if (document.activeElement === edge) {
            e.preventDefault();
            (e.shiftKey ? all.at(-1) : all[0])?.focus();
          }
        }}>
        {children}
      </div>
    </div>
  );
}
