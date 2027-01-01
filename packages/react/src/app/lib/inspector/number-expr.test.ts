import { describe, expect, it } from 'vitest';
import { evaluateNumber } from './number-expr';

describe('evaluateNumber', () => {
  it('reads plain numbers', () => {
    expect(evaluateNumber('42')).toBe(42);
    expect(evaluateNumber(' -12.5 ')).toBe(-12.5);
    expect(evaluateNumber('.5')).toBe(0.5);
    expect(evaluateNumber('1,5')).toBe(1.5);
  });

  it('ignores a trailing unit', () => {
    expect(evaluateNumber('120px')).toBe(120);
    expect(evaluateNumber('50%')).toBe(50);
    expect(evaluateNumber('45°')).toBe(45);
    expect(evaluateNumber('90deg')).toBe(90);
  });

  it('evaluates arithmetic with precedence and parentheses', () => {
    expect(evaluateNumber('120+16')).toBe(136);
    expect(evaluateNumber('1920/3')).toBe(640);
    expect(evaluateNumber('2+3*4')).toBe(14);
    expect(evaluateNumber('(2+3)*4')).toBe(20);
    expect(evaluateNumber('100 - -20')).toBe(120);
    expect(evaluateNumber('8x2')).toBe(16);
    expect(evaluateNumber('200px/2')).toBeNull();
  });

  it('rejects anything it cannot evaluate', () => {
    expect(evaluateNumber('')).toBeNull();
    expect(evaluateNumber('abc')).toBeNull();
    expect(evaluateNumber('12+')).toBeNull();
    expect(evaluateNumber('(12')).toBeNull();
    expect(evaluateNumber('1/0')).toBeNull();
    expect(evaluateNumber('1..2')).toBeNull();
  });
});
