import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { Menu, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { APPS } from '@/apps/registry';
import type { AppProps } from '@/apps/types';
import { HOME, displayPath } from '@/fs/path';
import { hasDraggedPaths, readDraggedPaths } from '@/system/drag';
import { vfs } from '@/system/filesystem';
import { launch, openPath } from '@/system/launch';
import { part } from '@/lib/parts';
import { storage, useSettings } from '@/system/settings';
import { HeaderBar, useWindow } from '@/system/window-api';
import { ACCENTS } from '@/theme/accents';
import { copyText } from '@/system/notifications';
import { IconButton } from '@/ui/controls';
import { menuButton, openMenu } from '@/ui/menu';
import { ansi } from './commands';
import { LineEditor } from './line-editor';
import { SimulatedShell } from './simulated-shell';

const THEME = {
  background: '#0b0e15', foreground: '#dfe5ee', selectionBackground: '#2589ff55', black: '#1d2430', brightBlack: '#8590a3', red: '#ff7a7a', brightRed: '#ff9d9d',
  green: '#3fcf8e', brightGreen: '#6fe3b0', yellow: '#f7b955', brightYellow: '#ffd287', blue: '#54a6ff', brightBlue: '#8cc4ff', magenta: '#b1a6ff', brightMagenta: '#cdc6ff',
  cyan: '#67d9ec', brightCyan: '#9ceaf6', white: '#dfe5ee', brightWhite: '#ffffff',
};

const HISTORY = 'nexo.shell-history';
/** Commands from earlier visits. A line that starts with a space is left out, as in other shells. */
const readHistory = (): string[] => {
  try { return (JSON.parse(storage.get(HISTORY) ?? '[]') as unknown[]).filter((h) => typeof h === 'string').slice(-200); } catch { return []; }
};

export default function TerminalApp({ args }: AppProps) {
  const win = useWindow();
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal>(null);
  const editor = useRef<LineEditor>(null);
  const [cwd, setCwd] = useState(typeof args.cwd === 'string' ? args.cwd : HOME);
  const accent = useSettings((s) => ACCENTS[s.accent].base);
  const scale = useSettings((s) => s.textScale);

  useEffect(() => {
    let disposed = false;
    let running: AbortController | null = null;
    const terminal = new Terminal({ fontFamily: '"JetBrains Mono", ui-monospace, monospace', fontSize: 13 * scale, lineHeight: 1.25, cursorBlink: true, cursorStyle: 'bar', cursorWidth: 2, scrollback: 5000, theme: { ...THEME, cursor: accent }, convertEol: true, screenReaderMode: false });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    term.current = terminal;

    const shell = new SimulatedShell(vfs(), cwd, (path) => {
      setCwd(path);
      win.setTitle(`Terminal: ${displayPath(path)}`);
      win.setArgs({ cwd: path });
    }, readHistory());
    const run = async (line: string) => {
      storage.set(HISTORY, JSON.stringify([...shell.history.filter((h) => h !== line.trim()), ...(line.trim() && !line.startsWith(' ') ? [line.trim()] : [])].slice(-200)));
      running = new AbortController();
      const { signal } = running;
      let cleared = false;
      let column = 0;
      await shell.run(line, {
        signal, columns: terminal.cols,
        write: (text) => { if (!disposed && text) { terminal.write(text); column = text.endsWith('\n') ? 0 : 1; } },
        clear: () => { cleared = true; terminal.write('\x1b[2J\x1b[3J\x1b[H'); },
        exit: () => void win.close(),
        openPath: (path) => void openPath(path),
        launch: (name) => {
          const app = APPS.find((a) => a.id === name.toLowerCase() || a.name.toLowerCase() === name.toLowerCase());
          return Boolean(app && launch(app.id));
        },
        desktop: { actions: () => part('actions').actionCatalog(), perform: (name, values) => part('actions').perform(name, values, 'terminal') },
      });
      running = null;
      if (disposed) return;
      if (column && !cleared) terminal.write('\n'); // output without a final newline must not hide the prompt
      lines.start();
    };
    const lines = new LineEditor({ write: (d) => terminal.write(d), get columns() { return terminal.cols; } }, shell, (line) => void run(line), () => void win.close());
    editor.current = lines;

    terminal.onData((data) => {
      if (running && data === '\x03') { running.abort(); terminal.write('^C\n'); } else void lines.input(data);
    });
    terminal.attachCustomKeyEventHandler((e) => {
      // Ctrl+C copies when there is a selection, and interrupts otherwise.
      if (e.type === 'keydown' && e.ctrlKey && e.key.toLowerCase() === 'c' && (e.shiftKey || terminal.hasSelection())) {
        void copyText(terminal.getSelection());
        terminal.clearSelection();
        e.preventDefault();
        return false;
      }
      // Let the browser turn these into a paste event, which xterm already handles.
      if (e.ctrlKey && e.key.toLowerCase() === 'v') return false;
      return true;
    });

    const resize = new ResizeObserver(() => { if (host.current?.clientWidth) fit.fit(); });
    // Measuring before the font arrives would size every cell wrongly.
    void document.fonts.load('13px "JetBrains Mono"').catch(() => undefined).then(() => {
      if (disposed || !host.current) return;
      terminal.open(host.current);
      fit.fit();
      resize.observe(host.current);
      terminal.write(`${ansi.bold('NexoOS')} simulated shell. ${ansi.dim('Type "help" to begin.')}\n\n`);
      lines.start();
      if (host.current.closest('[data-focused="true"]')) terminal.focus();
    });
    win.setTitle(`Terminal: ${displayPath(cwd)}`);
    return () => {
      disposed = true;
      running?.abort();
      resize.disconnect();
      terminal.dispose();
    };
  }, []); // oxlint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (term.current) term.current.options.theme = { ...THEME, cursor: accent }; }, [accent]);
  useEffect(() => { if (term.current) term.current.options.fontSize = 13 * scale; }, [scale]);

  const copy = () => void copyText(term.current?.getSelection() ?? '');
  const pasteText = () => navigator.clipboard.readText().then((t) => { term.current?.paste(t); term.current?.focus(); }, () => undefined);
  const menu = () => [
    { label: 'Copy', hint: 'Ctrl+Shift+C', disabled: !term.current?.hasSelection(), run: copy },
    { label: 'Paste', hint: 'Ctrl+V', run: () => void pasteText() },
    'separator' as const,
    { label: 'New terminal here', run: () => void launch('terminal', { cwd }) },
    { label: 'Show folder in Files', run: () => void launch('files', { path: cwd }) },
  ];

  return (
    <div className="h-full bg-[#0b0e15] py-2 pr-1 pl-3" onContextMenu={(e) => openMenu(e, menu(), 'Terminal menu')}
      onDragOver={(e) => { if (hasDraggedPaths(e)) e.preventDefault(); }}
      onDrop={(e) => {
        const paths = readDraggedPaths(e);
        if (!paths.length) return;
        e.preventDefault();
        editor.current?.insert(paths.map((p) => p.replace(/[^\w./-]/g, '\\$&')).join(' ') + ' ');
        term.current?.focus();
      }}>
      <HeaderBar>
        <IconButton label="New terminal" icon={Plus} onClick={() => launch('terminal', { cwd })} />
        <div className="min-w-0 flex-1 text-center leading-tight"><h1 className="truncate font-mono text-xs font-medium">{displayPath(cwd)}</h1><p className="text-2xs text-dim">Simulated shell</p></div>
        <IconButton label="Terminal menu" icon={Menu} {...menuButton(menu, 'Terminal menu')} />
      </HeaderBar>
      <div ref={host} className="size-full" />
    </div>
  );
}
