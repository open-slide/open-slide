import type { ElementType, Key, ReactElement } from 'react';
import { Fragment, type JSXSource, jsxDEV as reactJsxDEV } from 'react/jsx-dev-runtime';
import { stampSlideCall } from './stamp-slide-call.ts';

export { Fragment };

export function jsxDEV(
  type: ElementType,
  props: unknown,
  key: Key | undefined,
  isStatic: boolean,
  source?: JSXSource,
  self?: unknown,
): ReactElement {
  return reactJsxDEV(type, stampSlideCall(type, props, source), key, isStatic, source, self);
}
