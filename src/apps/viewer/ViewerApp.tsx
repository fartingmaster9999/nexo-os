import { ChevronLeft, ChevronRight, ImageOff, Maximize, Menu, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AppProps } from '@/apps/types';
import { isImageMime } from '@/fs/mime';
import { HOME, basename, dirname } from '@/fs/path';
import { downloadEntry } from '@/system/file-actions';
import { useDirectory, vfs } from '@/system/filesystem';
import { launch } from '@/system/launch';
import { updateSettings } from '@/system/settings';
import { HeaderBar, useWindow } from '@/system/window-api';
import { Button, EmptyState, IconButton } from '@/ui/controls';
import { menuButton } from '@/ui/menu';

export default function ViewerApp({ args }: AppProps) {
  const win = useWindow();
  const path = typeof args.path === 'string' ? args.path : '';
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  /** null fits the window; a number is a scale of the picture's natural size. */
  const [zoom, setZoom] = useState<number | null>(null);
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const siblings = useDirectory(path ? dirname(path) : HOME).entries.filter((e) => isImageMime(e.mime));
  const index = siblings.findIndex((e) => e.path === path);

  useEffect(() => {
    let stale = false;
    let made = '';
    setFailed(false);
    setZoom(null);
    win.setTitle(basename(path) || 'Image Viewer');
    Promise.all([vfs().readBytes(path), vfs().stat(path)]).then(([bytes, { mime }]) => {
      if (stale) return;
      // Shown through <img>, where even an SVG cannot run scripts or load anything external.
      made = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
      setUrl(made);
    }, () => { if (!stale) setFailed(true); });
    return () => { stale = true; URL.revokeObjectURL(made); };
  }, [path]); // oxlint-disable-line react-hooks/exhaustive-deps

  const go = (delta: number) => { const next = siblings[index + delta]; if (next) win.setArgs({ path: next.path }); };
  if (failed) return <EmptyState icon={ImageOff} title={`Could not show “${basename(path)}”`}><p>The file is missing, or is not a picture this browser understands.</p><Button onClick={() => launch('files', { path: `${HOME}/Pictures` })}>Open Pictures</Button></EmptyState>;
  return (
    <div className="h-full bg-black/40 outline-none" tabIndex={0} data-quiet-focus onKeyDown={(e) => { if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); }}>
      <HeaderBar>
        <IconButton label="Previous picture" icon={ChevronLeft} disabled={index <= 0} onClick={() => go(-1)} />
        <IconButton label="Next picture" icon={ChevronRight} disabled={index < 0 || index >= siblings.length - 1} onClick={() => go(1)} />
        <h1 className="min-w-0 flex-1 truncate text-center font-semibold">{basename(path)}</h1>
        <IconButton label="Zoom out" icon={ZoomOut} onClick={() => setZoom((z) => Math.max(0.1, (z ?? 1) / 1.25))} />
        <IconButton label="Fit to window" icon={Maximize} active={zoom === null} onClick={() => setZoom(null)} />
        <IconButton label="Zoom in" icon={ZoomIn} onClick={() => setZoom((z) => Math.min(8, (z ?? 1) * 1.25))} />
        <IconButton label="Picture menu" icon={Menu} {...menuButton(() => [
          { label: 'Set as wallpaper', run: () => updateSettings({ wallpaper: `file:${path}` }) },
          !path.endsWith('.svg') && { label: 'Draw on a copy', run: () => void launch('sketch', { path }) },
          { label: 'Show in Files', run: () => void launch('files', { path: dirname(path) }) },
          { label: 'Download to computer', run: () => void downloadEntry(path) },
        ])} />
      </HeaderBar>
      <div className="grid h-full place-items-center overflow-auto">
        {url && <img src={url} alt={basename(path)} draggable={false} onError={() => setFailed(true)} onLoad={(e) => setNatural({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
          className={zoom === null ? 'absolute inset-0 size-full object-contain p-3' : 'max-w-none'} style={zoom === null ? undefined : { width: natural.width * zoom, height: natural.height * zoom }} />}
      </div>
    </div>
  );
}
