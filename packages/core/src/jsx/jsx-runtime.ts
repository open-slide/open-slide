import type { ElementType, Key, ReactElement } from 'react';
import type { JSXSource } from 'react/jsx-dev-runtime';
import { Fragment, jsx as reactJsx, jsxs as reactJsxs } from 'react/jsx-runtime';
import { stampSlideCall } from './stamp-slide-call.ts';

export { Fragment };

export function jsx(
  type: ElementType,
  props: unknown,
  key?: Key,
  source?: JSXSource,
): ReactElement {
  return reactJsx(type, stampSlideCall(type, props, source), key);
}

export function jsxs(
  type: ElementType,
  props: unknown,
  key?: Key,
  source?: JSXSource,
): ReactElement {
  return reactJsxs(type, stampSlideCall(type, props, source), key);
}
