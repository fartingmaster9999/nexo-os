import type { ReactNode } from 'react';

interface IconProps { size?: number; className?: string }

/**
 * App icons are drawn as objects with their own silhouettes rather than glyphs on identical tiles.
 * Shared rules: 64px grid, light from above, a darker "foot" along the bottom edge, blue as the
 * house color with one accent per app. Gradients live in `IconDefs`, mounted once.
 */
const make = (label: string, art: ReactNode) => {
  const Icon = ({ size = 40, className }: IconProps) => (
    <svg viewBox="0 0 64 64" width={size} height={size} className={className} aria-hidden="true" focusable="false">{art}</svg>
  );
  Icon.displayName = label;
  return Icon;
};

const stops: Record<string, [string, string]> = {
  blue: ['#5cb0ff', '#1467dd'], blueDeep: ['#1a6fe0', '#0a3f94'], slate: ['#3b4558', '#1c222e'], ink: ['#1d2430', '#0a0d13'],
  paper: ['#ffffff', '#d5dce8'], amber: ['#ffd875', '#f2a51f'], silver: ['#dbe3ef', '#8c98ac'], glass: ['#8fd0ff', '#2589ff'],
  coral: ['#ff8a7a', '#e0483d'], shard: ['#bfe1ff', '#2589ff'],
};
export const IconDefs = () => (
  <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
    <defs>
      {Object.entries(stops).map(([id, [from, to]]) => (
        <linearGradient key={id} id={`nx-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={from} /><stop offset="1" stopColor={to} />
        </linearGradient>
      ))}
    </defs>
  </svg>
);
const g = (id: string) => `url(#nx-${id})`;

export const FilesIcon = make('Files', <>
  <path d="M6 15a5 5 0 0 1 5-5h13.5a5 5 0 0 1 3.7 1.6L32 16h21a5 5 0 0 1 5 5v28a5 5 0 0 1-5 5H11a5 5 0 0 1-5-5z" fill={g('blueDeep')} />
  <path d="M12 20h40v14H12z" fill="#eaf3ff" opacity=".9" />
  <path d="M4.3 29.6A4 4 0 0 1 8.3 25h18.2a5 5 0 0 0 3.4-1.4l1.6-1.5a5 5 0 0 1 3.4-1.4h20.8a4 4 0 0 1 4 4.5l-3 25.4a5 5 0 0 1-5 4.4H12.3a5 5 0 0 1-5-4.4z" fill={g('blue')} />
  <path d="M7 49.5h50l-.2 1.1a5 5 0 0 1-5 4.4H12.3a5 5 0 0 1-5-4.4z" fill="#0a3f94" opacity=".45" />
</>);

export const TerminalIcon = make('Terminal', <>
  <rect x="4" y="9" width="56" height="46" rx="7" fill="#05070b" />
  <rect x="4" y="9" width="56" height="43" rx="7" fill={g('slate')} />
  <rect x="7.5" y="12.5" width="49" height="36" rx="4" fill={g('ink')} />
  <path d="m15 22 8.5 8L15 38" fill="none" stroke="#54a6ff" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
  <path d="M29 39h13" stroke="#e9edf4" strokeWidth="4.2" strokeLinecap="round" />
</>);

export const EditorIcon = make('Editor', <>
  <path d="M12 9a5 5 0 0 1 5-5h22l13 13v38a5 5 0 0 1-5 5H17a5 5 0 0 1-5-5z" fill="#97a3b8" />
  <path d="M12 9a5 5 0 0 1 5-5h22l13 13v35a5 5 0 0 1-5 5H17a5 5 0 0 1-5-5z" fill={g('paper')} />
  <path d="M39 4v8a5 5 0 0 0 5 5h8z" fill="#aab6ca" />
  <path d="M19 25h20M19 33h13M19 41h8" stroke="#8a97ad" strokeWidth="3" strokeLinecap="round" />
  <path d="m31 45.5 21-21a3.8 3.8 0 0 1 5.4 5.4l-21 21-7.6 2.2z" fill={g('blue')} />
  <path d="m31 45.5 5.4 5.4-7.6 2.2z" fill="#0b2c5e" />
</>);

export const NotesIcon = make('Notes', <>
  <path d="M9 13a6 6 0 0 1 6-6h34a6 6 0 0 1 6 6v38a6 6 0 0 1-6 6H15a6 6 0 0 1-6-6z" fill="#b8740a" />
  <path d="M9 13a6 6 0 0 1 6-6h34a6 6 0 0 1 6 6v35a6 6 0 0 1-6 6H15a6 6 0 0 1-6-6z" fill={g('amber')} />
  <path d="M9 13a6 6 0 0 1 6-6h34a6 6 0 0 1 6 6v5H9z" fill="#10151d" />
  <circle cx="20" cy="12.5" r="1.8" fill="#ffd875" /><circle cx="32" cy="12.5" r="1.8" fill="#ffd875" /><circle cx="44" cy="12.5" r="1.8" fill="#ffd875" />
  <path d="M17 28h30M17 36h30M17 44h17" stroke="#8a5200" strokeWidth="3" strokeLinecap="round" opacity=".75" />
</>);

export const CalculatorIcon = make('Calculator', <>
  <rect x="11" y="4" width="42" height="56" rx="7" fill="#05070b" />
  <rect x="11" y="4" width="42" height="53" rx="7" fill={g('slate')} />
  <rect x="16" y="9" width="32" height="13" rx="3" fill={g('glass')} />
  <path d="M39 13v5M43 13v5" stroke="#06264f" strokeWidth="2.4" strokeLinecap="round" />
  {[27, 36, 45].map((y) => [16, 27.5].map((x) => <rect key={`${x}${y}`} x={x} y={y} width="9" height="6.5" rx="2" fill="#dbe3ef" />))}
  <rect x="39" y="27" width="9" height="6.5" rx="2" fill="#ffb84d" /><rect x="39" y="36" width="9" height="15.5" rx="2" fill="#2589ff" />
</>);

export const MonitorIcon = make('Monitor', <>
  <circle cx="32" cy="33.5" r="27" fill="#05070b" />
  <circle cx="32" cy="31" r="27" fill={g('silver')} />
  <circle cx="32" cy="31" r="22.5" fill={g('ink')} />
  <path d="M11 34h9l4-13 8 22 6-15 3 6h12" fill="none" stroke="#2589ff" strokeWidth="6" opacity=".25" strokeLinejoin="round" strokeLinecap="round" />
  <path d="M11 34h9l4-13 8 22 6-15 3 6h12" fill="none" stroke="#6bb8ff" strokeWidth="2.8" strokeLinejoin="round" strokeLinecap="round" />
</>);

export const BrowserIcon = make('Browser', <>
  <circle cx="32" cy="33.5" r="27" fill="#0a3f94" />
  <circle cx="32" cy="31" r="27" fill={g('blue')} />
  <g fill="none" stroke="#e8f4ff" strokeWidth="2.4" opacity=".62">
    <ellipse cx="32" cy="31" rx="11.5" ry="27" /><path d="M5 31h54M9 18h46M9 44h46" />
  </g>
  <path d="m45 14-9 21-21 13 9.5-21z" fill="#07111f" opacity=".28" transform="translate(1.5 2)" />
  <path d="m46 13-9.6 21.4-8.8-8.8z" fill="#ffffff" /><path d="M14 49 27.6 25.6l8.8 8.8z" fill="#ff9d5c" />
</>);

export const ArcadeIcon = make('Arcade', <>
  <path d="M10 40h44a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5v-8a5 5 0 0 1 5-5z" fill="#05070b" />
  <path d="M10 37h44a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5v-8a5 5 0 0 1 5-5z" fill={g('slate')} />
  <ellipse cx="25" cy="39" rx="11" ry="4.5" fill="#0a0d13" />
  <path d="m21.5 39 4.4-20h5l-2.6 20a3.5 2 0 0 1-6.8 0z" fill={g('silver')} />
  <circle cx="29" cy="14.5" r="10" fill={g('coral')} /><ellipse cx="25.8" cy="10.8" rx="3.4" ry="2.3" fill="#fff" opacity=".6" transform="rotate(-30 25.8 10.8)" />
  <ellipse cx="46" cy="40" rx="6" ry="3.2" fill="#0a3f94" /><ellipse cx="46" cy="37.8" rx="6" ry="3.2" fill="#54a6ff" />
</>);

export const NexoAiIcon = make('Nexo AI', <>
  <path d="M32 3 55 21 47 52 32 62 14 50 8 22z" fill="#05070b" />
  <path d="M32 3 8 22l19 5z" fill="#2a3345" /><path d="M32 3l23 18-17 7z" fill="#3a465d" /><path d="M32 3 27 27l11 1z" fill={g('shard')} />
  <path d="m8 22 6 28 13-23z" fill="#151b26" /><path d="M55 21 47 52 38 28z" fill="#1e2635" />
  <path d="M27 27 14 50l18 12z" fill="#1467dd" /><path d="M38 28l9 24-15 10z" fill="#0d3e8c" /><path d="m27 27 5 35 6-34z" fill={g('blue')} />
</>);

const teeth = Array.from({ length: 8 }, (_, i) => <rect key={i} x="26" y="3" width="12" height="14" rx="3.5" transform={`rotate(${i * 45} 32 32)`} />);
export const SettingsIcon = make('Settings', <>
  <g fill="#4a5569" transform="translate(0 2)">{teeth}<circle cx="32" cy="32" r="22" /></g>
  <g fill={g('silver')}>{teeth}</g><circle cx="32" cy="32" r="22" fill={g('silver')} />
  <circle cx="32" cy="32" r="15" fill={g('ink')} /><circle cx="32" cy="32" r="8" fill={g('blue')} />
</>);

export const ViewerIcon = make('Viewer', <>
  <rect x="5" y="10" width="54" height="47" rx="6" fill="#97a3b8" /><rect x="5" y="10" width="54" height="44" rx="6" fill={g('paper')} />
  <rect x="10" y="15" width="44" height="34" rx="2.5" fill={g('blueDeep')} />
  <circle cx="42" cy="24" r="4.5" fill="#ffd875" /><path d="m10 45 13-16 10 11 6-6 15 14.5a2.5 2.5 0 0 1-2 .5H12.500a2.5 2.5 0 0 1-2.5-2.500z" fill="#5cb0ff" />
</>);

export const ClockIcon = make('Clock', <>
  <circle cx="32" cy="34" r="27" fill="#05070b" /><circle cx="32" cy="31.5" r="27" fill={g('slate')} /><circle cx="32" cy="31.5" r="22" fill={g('paper')} />
  <path d="M32 13v4M32 46v4M13.5 31.5h4M46.5 31.5h4" stroke="#8a97ad" strokeWidth="3" strokeLinecap="round" />
  <path d="M32 31.5V20M32 31.5l8.5 5" stroke="#10151d" strokeWidth="4" strokeLinecap="round" />
  <path d="m32 31.5-9 11" stroke="#2589ff" strokeWidth="2.4" strokeLinecap="round" /><circle cx="32" cy="31.5" r="3" fill="#2589ff" />
</>);

export const SketchIcon = make('Sketch', <>
  <path d="M32 6c16 0 27 10 27 23 0 9-7 13-14 13h-5c-4 0-5 3-3 6 2 4 0 10-6 10C16 58 5 47 5 32S16 6 32 6z" fill="#97a3b8" />
  <path d="M32 4c16 0 27 10 27 23 0 9-7 13-14 13h-5c-4 0-5 3-3 6 2 4 0 9-6 9C16 55 5 45 5 30S16 4 32 4z" fill={g('paper')} />
  <circle cx="19" cy="22" r="5" fill="#2589ff" /><circle cx="32" cy="15" r="5" fill="#ffb84d" /><circle cx="45" cy="21" r="5" fill="#ff7a6b" /><circle cx="16" cy="36" r="5" fill="#3fcf8e" />
  <path d="m27 44 24-26a4 4 0 0 1 6 5.5L33 50l-9 4z" fill={g('blueDeep')} /><path d="m27 44 6 6-9 4z" fill="#ffd875" />
</>);

export const GuideIcon = make('Guide', <>
  <path d="M32 16C25 10 15 9 6 11v41c9-2 19-1 26 5 7-6 17-7 26-5V11c-9-2-19-1-26 5z" fill="#0a3f94" />
  <path d="M32 14C25 8 15 7 6 9v40c9-2 19-1 26 5z" fill={g('paper')} /><path d="M32 14c7-6 17-7 26-5v40c-9-2-19-1-26 5z" fill={g('blue')} />
  <path d="M12 20c5-.5 10 .5 14 3M12 29c5-.5 10 .5 14 3M12 38c5-.5 10 .5 14 3" fill="none" stroke="#8a97ad" strokeWidth="2.8" strokeLinecap="round" />
  <path d="m45 20 2.6 7 7 2.6-7 2.6-2.6 7-2.6-7-7-2.6 7-2.6z" fill="#fff" />
</>);

export const TrashIcon = make('Trash', <>
  <path d="M14 18h36l-3.2 37a5 5 0 0 1-5 4.500H22.200a5 5 0 0 1-5-4.500z" fill={g('slate')} />
  <path d="M24 27l1.3 24M32 27v24M40 27l-1.3 24" stroke="#8c98ac" strokeWidth="2.8" strokeLinecap="round" opacity=".6" />
  <path d="M25 9a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v3H25z" fill="#6f7c92" /><rect x="9" y="10" width="46" height="8.5" rx="3" fill={g('silver')} />
</>);

/** Generic document sheet, tinted by family and labelled with its extension. */
export function DocumentIcon({ size = 40, label = '', tint = '#54a6ff', className }: IconProps & { label?: string; tint?: string }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className={className} aria-hidden="true">
      <path d="M12 9a5 5 0 0 1 5-5h21l14 14v37a5 5 0 0 1-5 5H17a5 5 0 0 1-5-5z" fill="#97a3b8" />
      <path d="M12 9a5 5 0 0 1 5-5h21l14 14v34a5 5 0 0 1-5 5H17a5 5 0 0 1-5-5z" fill={g('paper')} />
      <path d="M38 4v9a5 5 0 0 0 5 5h9z" fill="#aab6ca" />
      <path d="M19 20h12M19 27h26M19 34h22" stroke="#b1bccd" strokeWidth="2.6" strokeLinecap="round" />
      {label && <>
        <rect x="12" y="41" width="40" height="11.5" fill={tint} />
        <text x="32" y="49.8" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#06101e" fontFamily="var(--font-sans)">{label.slice(0, 5).toUpperCase()}</text>
      </>}
    </svg>
  );
}

/** The Nexo mark: an N cut from three shards. */
export const NexoMark = ({ size = 16, className }: IconProps) => (
  <svg viewBox="0 0 24 24" width={size} height={size} className={className} aria-hidden="true">
    <path d="M3 21V6.200L8 3v18z" fill="currentColor" /><path d="M16 21V3h5v14.800L16 21z" fill="currentColor" /><path d="M8 3h2.600L16 13.500V21h-2.600L8 10.500z" fill="var(--accent)" />
  </svg>
);
