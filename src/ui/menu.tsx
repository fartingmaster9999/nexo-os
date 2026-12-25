import { Check } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type MouseEvent as ReactMouseEvent } from 'react';
import { create } from 'zustand';
import { cx } from './cx';

export type MenuItem =
  | 'separator'
  | {
      label: string;
      run: () => void;
      icon?: ComponentType<{ size?: number | string; strokeWidth?: number | string }>;
      hint?: string;
      disabled?: boolean;
      danger?: boolean;
      checked?: boolean;
    };

interface MenuState { items: MenuItem[]; x: number; y: number; label: string }
const useMenu = create<{ menu: MenuState | null }>(() => ({ menu: null }));

/** Drop empty and doubled separators so callers can build lists with plain conditionals. */
const tidy = (items: (MenuItem | false | null | undefined)[]): MenuItem[] =>
  items.filter((i): i is MenuItem => Boolean(i)).filter((item, i, all) =>
    item !== 'separator' || (i > 0 && i < all.length - 1 && all[i - 1] !== 'separator'));

type Anchor = { clientX: number; clientY: number; preventDefault: () => void; stopPropagation: () => void };

export function openMenu(at: Anchor | HTMLElement, items: (MenuItem | false | null | undefined)[], label = 'Context menu'): void {
  let x: number, y: number;
  if (at instanceof HTMLElement) {
    const box = at.getBoundingClientRect();
    [x, y] = [box.left, box.bottom + 5];
  } else {
    at.preventDefault();
    at.stopPropagation();
    [x, y] = [at.clientX, at.clientY];
    // The keyboard menu key reports no position, so anchor to the focused element instead.
    if (!x && !y && document.activeElement) {
      const box = document.activeElement.getBoundingClientRect();
      [x, y] = [box.left + 12, box.top + box.height / 2];
    }
  }
  useMenu.setState({ menu: { items: tidy(items), x, y, label } });
}
export const closeMenu = (): void => useMenu.setState({ menu: null });

const HOLD = 650;
const STILL = 10;
/**
 * Holding a finger still opens a context menu. Android says so itself. Safari on iPhone and iPad
 * never does, so there the event is made here. Returns a cleanup function.
 */
export function startTouchMenus(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let start = { x: 0, y: 0 };
  let opened = false;
  const down = (e: PointerEvent) => {
    clearTimeout(timer);
    opened = false;
    const target = e.target as Element;
    if (e.pointerType !== 'touch' || !e.isPrimary || target.closest('input,textarea,.selectable')) return;
    const { clientX, clientY, pointerId } = e;
    start = { x: clientX, y: clientY };
    timer = setTimeout(() => {
      const before = useMenu.getState().menu;
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY }));
      opened = useMenu.getState().menu !== before;
      // As Android does: whatever this finger had begun to drag stays where it was.
      if (opened) target.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId, pointerType: 'touch' }));
    }, HOLD);
  };
  const move = (e: PointerEvent) => { if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > STILL) clearTimeout(timer); };
  const stop = (e: Event) => { if (e.isTrusted) clearTimeout(timer); };
  // Letting go is not also a tap on what is under the menu.
  const click = (e: MouseEvent) => { if (opened) { opened = false; e.preventDefault(); e.stopPropagation(); } };
  addEventListener('pointerdown', down, true);
  addEventListener('pointermove', move, true);
  for (const type of ['pointerup', 'pointercancel', 'contextmenu', 'scroll']) addEventListener(type, stop, true);
  addEventListener('click', click, true);
  return () => {
    clearTimeout(timer);
    removeEventListener('pointerdown', down, true);
    removeEventListener('pointermove', move, true);
    for (const type of ['pointerup', 'pointercancel', 'contextmenu', 'scroll']) removeEventListener(type, stop, true);
    removeEventListener('click', click, true);
  };
}

export function MenuLayer() {
  const menu = useMenu((s) => s.menu);
  return menu ? <Menu key={`${menu.x},${menu.y},${menu.items.length}`} {...menu} /> : null;
}

function Menu({ items, x, y, label }: MenuState) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = ref.current!;
    const { offsetWidth: w, offsetHeight: h } = el;
    setPos({
      left: Math.max(6, x + w > innerWidth - 6 ? Math.min(x, innerWidth) - w : x),
      top: Math.max(6, y + h > innerHeight - 6 ? innerHeight - h - 6 : y),
    });
    const previous = document.activeElement as HTMLElement | null;
    el.focus();
    // Hand focus back only if it was not deliberately moved on by the chosen action.
    return () => { if (!document.activeElement || document.activeElement === document.body) previous?.focus?.(); };
  }, [x, y]);

  useEffect(() => {
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) closeMenu(); };
    addEventListener('pointerdown', away, true);
    addEventListener('blur', closeMenu);
    addEventListener('resize', closeMenu);
    return () => {
      removeEventListener('pointerdown', away, true);
      removeEventListener('blur', closeMenu);
      removeEventListener('resize', closeMenu);
    };
  }, []);

  const step = (delta: number, from?: 'start' | 'end') => {
    const buttons = [...ref.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const index = from === 'start' ? 0 : from === 'end' ? buttons.length - 1
      : (buttons.indexOf(document.activeElement as HTMLButtonElement) + delta + (delta < 0 && document.activeElement === ref.current ? 1 : 0) + buttons.length) % buttons.length;
    buttons[index]?.focus();
  };

  return (
    <div ref={ref} role="menu" aria-label={label} tabIndex={-1} data-quiet-focus className="popover fixed z-[90] min-w-52 max-w-80 p-1.5 outline-none" style={pos}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        const act: Record<string, () => void> = {
          Escape: closeMenu, Tab: closeMenu, ArrowDown: () => step(1), ArrowUp: () => step(-1),
          Home: () => step(0, 'start'), End: () => step(0, 'end'),
        };
        const handler = act[e.key];
        if (!handler) return;
        e.preventDefault();
        e.stopPropagation();
        handler();
      }}>
      {items.map((item, i) => item === 'separator'
        ? <div key={i} role="separator" className="mx-1 my-1.5 h-px bg-line" />
        : (
          <button key={i} type="button" disabled={item.disabled} data-quiet-focus
            role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={item.checked}
            onPointerEnter={(e) => e.currentTarget.focus()}
            onClick={() => { closeMenu(); item.run(); }}
            className={cx('flex h-[1.85rem] w-full items-center gap-2.5 rounded-[5px] px-2 text-left outline-none focus:bg-accent-fill focus:text-accent-on disabled:opacity-38',
              item.danger && 'text-danger focus:bg-danger-fill focus:text-white')}>
            <span className="grid w-4 place-items-center">
              {item.checked ? <Check size={14} strokeWidth={2.4} /> : item.icon && <item.icon size={15} strokeWidth={1.8} />}
            </span>
            <span className="flex-1 truncate">{item.label}</span>
            {item.hint && <span className="pl-4 text-2xs opacity-65">{item.hint}</span>}
          </button>
        ))}
    </div>
  );
}

/** Spread onto a button to make it open a menu beneath itself. */
export const menuButton = (items: () => (MenuItem | false | null | undefined)[], label?: string) => ({
  'aria-haspopup': 'menu' as const,
  onClick: (e: ReactMouseEvent<HTMLElement>) => openMenu(e.currentTarget, items(), label),
});
