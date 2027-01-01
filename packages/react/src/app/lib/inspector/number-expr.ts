// Evaluates what a number field accepts: a plain number or simple arithmetic
// such as `120+16`, `1920/3` or `(40+8)*2`. A trailing unit is ignored.
export function evaluateNumber(input: string): number | null {
  const source = input
    .trim()
    .replace(/(px|deg|°|%)$/i, '')
    .replace(/,/g, '.')
    .replace(/[×x]/gi, '*')
    .replace(/÷/g, '/')
    .replace(/\s+/g, '');
  if (!source) return null;
  let index = 0;

  const factor = (): number => {
    const char = source[index];
    if (char === '+' || char === '-') {
      index++;
      const value = factor();
      return char === '-' ? -value : value;
    }
    if (char === '(') {
      index++;
      const value = sum();
      if (source[index] !== ')') return Number.NaN;
      index++;
      return value;
    }
    const match = /^(\d+\.?\d*|\.\d+)/.exec(source.slice(index));
    if (!match) return Number.NaN;
    index += match[0].length;
    return Number(match[0]);
  };

  const product = (): number => {
    let value = factor();
    while (source[index] === '*' || source[index] === '/') {
      const divide = source[index++] === '/';
      const next = factor();
      value = divide ? value / next : value * next;
    }
    return value;
  };

  const sum = (): number => {
    let value = product();
    while (source[index] === '+' || source[index] === '-') {
      const subtract = source[index++] === '-';
      const next = product();
      value = subtract ? value - next : value + next;
    }
    return value;
  };

  const result = sum();
  return index === source.length && Number.isFinite(result) ? result : null;
}
