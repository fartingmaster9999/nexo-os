/**
 * The seam between the terminal's user interface and whatever executes commands.
 *
 * Today the only implementation is `SimulatedShell`, which runs in this tab against the virtual
 * filesystem. If isolated real compute is ever added, it should arrive as a second implementation
 * talking to a per-user sandbox, and must never forward commands to a shared Nexo backend.
 */
export interface ShellBackend {
  /** Shown to the user so they always know what is executing their commands. */
  readonly label: string;
  prompt(): string;
  /** Run one line. Output uses `\n` line endings and may contain ANSI color codes. */
  run(line: string, io: ShellIo): Promise<number>;
  complete(line: string): Promise<Completion>;
  readonly history: readonly string[];
}

export interface ShellIo {
  write(text: string): void;
  clear(): void;
  exit(): void;
  openPath(path: string): void;
  launch(app: string): boolean;
  /**
   * What the desktop lets a shell do besides files. Each request is checked by the desktop, and
   * anything that cannot be undone still asks the person at the screen. Absent when there is none.
   */
  desktop?: {
    actions(): { name: string; description: string; input_schema: { required: string[]; properties: Record<string, { type: string; description: string; enum?: string[] }> } }[];
    perform(name: string, args: Record<string, string | number | boolean>): Promise<{ ok: boolean; text: string }>;
  };
  columns: number;
  signal: AbortSignal;
}

export interface Completion {
  /** Text to insert at the cursor. */
  insert: string;
  /** Alternatives to list when the completion is ambiguous. */
  options: string[];
}
