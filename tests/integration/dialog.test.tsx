// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { DialogLayer, SHELL_SCOPE, ask } from '@/ui/dialog';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
beforeEach(() => { document.body.innerHTML = '<div id="root"></div>'; root = createRoot(document.getElementById('root')!); act(() => root.render(<DialogLayer scope={SHELL_SCOPE} />)); });
afterEach(() => act(() => root.unmount()));
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name)!;
const settled = async <T,>(p: Promise<T>) => { let value: T | 'waiting' = 'waiting'; void p.then((v) => { value = v; }); await act(async () => { await Promise.resolve(); }); return value; };
const danger = { title: 'Delete it?', confirm: 'Delete', tone: 'danger' as const };

it('puts the keyboard on Cancel when the question is dangerous, and on the answer otherwise', async () => {
  await act(async () => { void ask(SHELL_SCOPE, danger); });
  expect(document.activeElement?.textContent).toBe('Cancel');
  await act(async () => { void ask(SHELL_SCOPE, { title: 'Save?', confirm: 'Save' }); });
  expect(document.activeElement?.textContent).toBe('Save');
});
it('does not take a key that is still held down for an answer', async () => {
  await act(async () => { void ask(SHELL_SCOPE, danger); });
  const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
  button('Delete').dispatchEvent(held);
  expect(held.defaultPrevented).toBe(true);
  const pressed = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  button('Delete').dispatchEvent(pressed);
  expect(pressed.defaultPrevented).toBe(false);
});
it('answers each question by itself, even two that look the same', async () => {
  let finish = () => {};
  let first!: Promise<string>, second!: Promise<string>;
  await act(async () => { first = ask(SHELL_SCOPE, { ...danger, submit: () => new Promise<void>((done) => { finish = done; }) }); });
  await act(async () => { button('Delete').click(); });
  await act(async () => { second = ask(SHELL_SCOPE, danger); });
  expect(await settled(first)).toBe('cancel');
  expect(button('Delete').disabled).toBe(false); // not still busy with the first
  await act(async () => { finish(); await Promise.resolve(); });
  expect(button('Delete')).toBeTruthy(); // the first one finishing does not close the second
  await act(async () => { button('Delete').click(); });
  expect(await settled(second)).toBe('confirm');
});
