import { NexoAiIcon } from '@/ui/app-icons';
import { HeaderBar } from '@/system/window-api';

const PLANS = [
  ['Work with your files', 'Summarize a document or draft one, reading only what you hand over.'],
  ['Drive the desktop', 'Open apps and arrange windows from a sentence.'],
  ['Ask first', 'Nothing leaves this device until you connect a model and approve what it can see.'],
];

/** An honest placeholder: no input box, because nothing is there to answer. */
export default function NexoAiApp() {
  return (
    <div className="grid h-full content-center justify-items-center gap-6 overflow-auto bg-[radial-gradient(ellipse_at_50%_-10%,var(--accent-soft),transparent_62%)] p-8">
      <HeaderBar><h1 className="flex-1 pl-1 font-medium">Nexo AI</h1><span className="rounded-full border border-line-strong px-2.5 py-0.5 text-xs text-dim">Not connected</span></HeaderBar>
      <NexoAiIcon size={92} />
      <div className="text-center"><h2 className="text-xl font-semibold">Nexo AI is not here yet</h2><p className="mt-1 text-dim">This window holds its place. No model is connected, and nothing you do is sent anywhere.</p></div>
      <div className="grid w-full max-w-md gap-3 border-t border-line pt-5">
        <h3 className="text-xs text-faint">What it is planned to do</h3>
        <dl className="grid gap-3">
        {PLANS.map(([title, text]) => <div key={title}><dt className="font-semibold">{title}</dt><dd className="text-dim">{text}</dd></div>)}
        </dl>
      </div>
    </div>
  );
}
