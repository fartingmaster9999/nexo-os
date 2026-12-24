import type { IncomingMessage, ServerResponse } from 'node:http';
export interface Site {
  dir: string;
  intercept: (path: string, req: IncomingMessage, res: ServerResponse) => boolean;
  hits: string[];
  url: string;
  close: () => Promise<void>;
}
export function serve(dir: string, port?: number): Promise<Site>;
