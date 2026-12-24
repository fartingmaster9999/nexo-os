/** Shell grammar: words with quotes and escapes, `$VAR`, globs, pipes, redirects, `;`, `&&`, `||`. */

export interface Word {
  /** Literal text and variable references. `quoted` parts never glob and never split away. */
  parts: { text: string; quoted: boolean; variable: boolean }[];
}
export interface Redirect { op: '>' | '>>' | '<'; target: Word }
export interface Command { words: Word[]; redirects: Redirect[] }
export type Connector = '&&' | '||' | ';';
export interface Step { pipeline: Command[]; after: Connector | null }

export class ShellSyntaxError extends Error {}

type Token = { op: string } | { word: Word };

function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  let word: Word | null = null;
  const push = (text: string, quoted: boolean, variable = false) => {
    word ??= { parts: [] };
    const last = word.parts.at(-1);
    if (last && !variable && !last.variable && last.quoted === quoted) last.text += text;
    else word.parts.push({ text, quoted, variable });
  };
  const end = () => {
    if (word) tokens.push({ word });
    word = null;
  };
  const variableAt = (at: number, quoted: boolean): number => {
    const match = /^\$(?:\{(\w+)\}|(\w+|\?))/.exec(line.slice(at));
    if (!match) {
      push('$', quoted);
      return at;
    }
    push((match[1] ?? match[2])!, quoted, true);
    return at + match[0].length - 1;
  };

  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === "'") {
      const close = line.indexOf("'", i + 1);
      if (close < 0) throw new ShellSyntaxError('unterminated single quote');
      push(line.slice(i + 1, close), true);
      i = close;
    } else if (c === '"') {
      push('', true);
      for (i++; line[i] !== '"'; i++) {
        if (i >= line.length) throw new ShellSyntaxError('unterminated double quote');
        if (line[i] === '\\' && '"\\$`'.includes(line[i + 1] ?? ' ')) push(line[++i]!, true);
        else if (line[i] === '$') i = variableAt(i, true);
        else push(line[i]!, true);
      }
    } else if (c === '\\') {
      if (i + 1 >= line.length) throw new ShellSyntaxError('nothing to escape at end of line');
      push(line[++i]!, true);
    } else if (c === '$') {
      if (line[i + 1] === '(') throw new ShellSyntaxError('command substitution is not supported');
      i = variableAt(i, false);
    } else if (c === '`') {
      throw new ShellSyntaxError('command substitution is not supported');
    } else if (c === ' ' || c === '\t') {
      end();
    } else if (c === '#' && !word) {
      break;
    } else if ('|&;<>'.includes(c)) {
      end();
      const two = line.slice(i, i + 2);
      const op = ['&&', '||', '>>'].includes(two) ? two : c;
      if (op === '&') throw new ShellSyntaxError('background jobs are not supported');
      tokens.push({ op });
      i += op.length - 1;
    } else {
      push(c, false);
    }
  }
  end();
  return tokens;
}

export function parse(line: string): Step[] {
  const steps: Step[] = [];
  let pipeline: Command[] = [];
  let command: Command = { words: [], redirects: [] };
  let redirect: Redirect['op'] | null = null;

  const endCommand = (op: string) => {
    if (redirect) throw new ShellSyntaxError(`expected a file name before '${op}'`);
    if (!command.words.length) throw new ShellSyntaxError(`unexpected '${op}'`);
    pipeline.push(command);
    command = { words: [], redirects: [] };
  };

  for (const token of tokenize(line)) {
    if ('word' in token) {
      if (redirect) {
        command.redirects.push({ op: redirect, target: token.word });
        redirect = null;
      } else command.words.push(token.word);
    } else if (token.op === '|') {
      endCommand('|');
    } else if (token.op === '>' || token.op === '>>' || token.op === '<') {
      if (redirect) throw new ShellSyntaxError(`expected a file name before '${token.op}'`);
      redirect = token.op;
    } else {
      endCommand(token.op);
      steps.push({ pipeline, after: token.op as Connector });
      pipeline = [];
    }
  }
  if (redirect) throw new ShellSyntaxError('expected a file name at end of line');
  if (command.words.length || command.redirects.length) {
    if (!command.words.length) throw new ShellSyntaxError('a redirect needs a command');
    pipeline.push(command);
  } else if (pipeline.length || (steps.length && steps.at(-1)!.after !== ';')) {
    throw new ShellSyntaxError('unexpected end of line');
  }
  if (pipeline.length) steps.push({ pipeline, after: null });
  return steps;
}

/** Translate `*`, `?` and `[abc]` into a regular expression. Everything else is literal. */
export function globToRegExp(glob: string): RegExp {
  const source = glob.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\[!/g, '[^');
  try {
    return new RegExp(`^${source}$`, 'su');
  } catch {
    return new RegExp(`^${glob.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'su');
  }
}
