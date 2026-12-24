/** Recursive-descent arithmetic. No `eval`, so expressions can only ever be arithmetic. */
export class MathError extends Error {}

export function evaluate(source: string): number {
  const text = source.replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  let at = 0;
  const eat = (c: string) => text[at] === c && ++at > 0;

  const sum = (): number => {
    let value = product();
    for (;;) {
      if (eat('+')) value += product();
      else if (eat('-')) value -= product();
      else return value;
    }
  };
  const product = (): number => {
    let value = unary();
    for (;;) {
      if (eat('*')) value *= unary();
      else if (eat('/')) {
        const by = unary();
        if (by === 0) throw new MathError('Cannot divide by zero');
        value /= by;
      } else if (text[at] === '(' || text[at] === '√' || text[at] === 'π') value *= unary(); // 2(3) and 2π
      else return value;
    }
  };
  const unary = (): number => (eat('-') ? -unary() : eat('+') ? unary() : power());
  const power = (): number => {
    const base = postfix();
    return eat('^') ? base ** unary() : base; // right-associative, and -2^2 is -4
  };
  const postfix = (): number => {
    let value = atom();
    while (eat('%')) value /= 100;
    return value;
  };
  const atom = (): number => {
    if (eat('(')) {
      const value = sum();
      // A trailing "(" group may stay open, so results can preview while typing.
      if (!eat(')') && at < text.length) throw new MathError('Mismatched parentheses');
      return value;
    }
    if (eat('π')) return Math.PI;
    if (eat('√')) {
      const value = postfix();
      if (value < 0) throw new MathError('No real square root');
      return Math.sqrt(value);
    }
    const match = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(text.slice(at));
    if (!match) throw new MathError(at < text.length ? 'Malformed expression' : 'Incomplete expression');
    at += match[0].length;
    return Number(match[0]);
  };

  const result = sum();
  if (at < text.length) throw new MathError('Malformed expression');
  if (!Number.isFinite(result)) throw new MathError('Result is too large');
  return result;
}

/** Round off binary noise (0.1 + 0.2) and avoid runs of digits. */
export function formatResult(value: number): string {
  if (value === 0) return '0';
  const magnitude = Math.abs(value);
  if (magnitude >= 1e15 || magnitude < 1e-9) return value.toExponential(8).replace(/\.?0+e/, 'e').replace('e+', 'e');
  return String(Number(value.toPrecision(13)));
}

export const groupDigits = (expression: string): string =>
  expression.replace(/\d+(\.\d*)?(e[+-]?\d+)?/gi, (n) => {
    const [, whole = '', rest = ''] = /^(\d+)(.*)$/s.exec(n)!;
    return whole.replace(/\B(?=(\d{3})+$)/g, ',') + rest;
  });
