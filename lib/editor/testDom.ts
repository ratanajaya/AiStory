import { afterAll, beforeAll } from 'vitest';

/** jsdom has no layout; behavior tests use neutral geometry, browser tests verify real layout. */
export function setupEditorGeometry() {
  const rects = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects');
  const bounds = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect');
  beforeAll(() => {
    Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] });
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect() });
  });
  afterAll(() => {
    if (rects) Object.defineProperty(Range.prototype, 'getClientRects', rects);
    else Reflect.deleteProperty(Range.prototype, 'getClientRects');
    if (bounds) Object.defineProperty(Range.prototype, 'getBoundingClientRect', bounds);
    else Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
  });
}
