export type Address = { kind: 'start' } | { kind: 'web'; url: string } | { kind: 'file'; path: string } | { kind: 'error'; message: string };

/** The address as Browser would load it: always https, without a root-domain dot. */
const secure = (url: URL): URL => {
  const out = new URL(url);
  if (out.protocol === 'http:') out.protocol = 'https:';
  out.hostname = out.hostname.replace(/\.$/, '');
  return out;
};

/** Interpret what was typed in the address bar. Only https pages and local files are allowed. */
export function parseAddress(input: string, ownOrigin: string): Address {
  const text = input.trim();
  if (!text || text === 'nexo://start') return { kind: 'start' };
  if (text.startsWith('file://')) return { kind: 'file', path: text.slice(7) };
  if (text.startsWith('/')) return { kind: 'file', path: text };
  const scheme = /^([a-z][a-z\d+.-]*):(?!\d+(\/|$))/i.exec(text)?.[1]?.toLowerCase();
  if (scheme && scheme !== 'http' && scheme !== 'https') return { kind: 'error', message: `Browser cannot open “${scheme}:” addresses.` };
  const looksLikeHost = /^[^\s/]+\.[^\s/]+/.test(text) || text.startsWith('localhost');
  if (!scheme && !looksLikeHost) return { kind: 'web', url: `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(text)}` };
  let url: URL;
  try {
    url = new URL(scheme ? text : `https://${text}`);
  } catch {
    return { kind: 'error', message: 'That address is not valid.' };
  }
  // Upgrade first: comparing "http://" with an https origin would let NexoOS open inside itself.
  url = secure(url);
  if (url.origin === secure(new URL(ownOrigin)).origin) return { kind: 'error', message: 'NexoOS cannot be opened inside itself.' };
  return { kind: 'web', url: url.href };
}
