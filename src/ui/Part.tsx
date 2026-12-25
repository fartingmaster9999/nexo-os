import { CircleAlert } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { usePart, type PartName } from '@/lib/parts';
import { Button, EmptyState, Spinner } from './controls';

/** Something drawn by a part, or what to show while that is on its way or could not be loaded. */
export function Part<K extends PartName>({ name, children }: { name: K; children: (part: NonNullable<ReturnType<typeof usePart<K>>['part']>) => ReactNode }) {
  const { part, error, retry } = usePart(name);
  if (part) return children(part);
  if (error) return <div className="pointer-events-auto contents"><EmptyState icon={CircleAlert} title="This could not be downloaded"><p>Check your connection, then try again.</p><Button tone="accent" onClick={retry}>Try again</Button></EmptyState></div>;
  return <Wait />;
}

/** Usually it is there before a spinner would be more than a flicker. */
function Wait() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setSlow(true), 150); return () => clearTimeout(timer); }, []);
  return <div className="grid min-h-40 min-w-60 place-items-center">{slow && <Spinner />}</div>;
}
