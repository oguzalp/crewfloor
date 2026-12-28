import { describe, expect, it } from 'vitest';
import {
  RESIZE_STEP,
  clampWidth,
  drawerBounds,
  sidePanelBounds,
  widthFromKey,
  widthFromPointer,
} from '../apps/web/components/ui/resize-width';

const bounds = { min: 480, max: 1200 };

describe('clampWidth', () => {
  it('keeps a width inside the bounds and rounds it', () => {
    expect(clampWidth(700.4, bounds)).toBe(700);
    expect(clampWidth(100, bounds)).toBe(480);
    expect(clampWidth(5000, bounds)).toBe(1200);
  });

  it('falls back to the minimum when the window is smaller than it', () => {
    expect(clampWidth(300, { min: 480, max: 200 })).toBe(480);
  });
});

describe('widthFromPointer', () => {
  it('measures from the right edge to the pointer', () => {
    expect(widthFromPointer(1440, 640, bounds)).toBe(800);
  });

  it('measures from the left edge for a panel on the left', () => {
    expect(widthFromPointer(56, 756, bounds, 'right')).toBe(700);
    expect(widthFromPointer(56, 20, bounds, 'right')).toBe(480);
  });

  it('stops at the bounds when the pointer leaves them', () => {
    expect(widthFromPointer(1440, 1400, bounds)).toBe(480);
    expect(widthFromPointer(1440, -50, bounds)).toBe(1200);
  });
});

describe('widthFromKey', () => {
  it('widens on ArrowLeft and narrows on ArrowRight', () => {
    expect(widthFromKey('ArrowLeft', 700, bounds)).toBe(700 + RESIZE_STEP);
    expect(widthFromKey('ArrowRight', 700, bounds)).toBe(700 - RESIZE_STEP);
  });

  it('turns the arrows around for a panel on the left', () => {
    expect(widthFromKey('ArrowRight', 700, bounds, 'right')).toBe(700 + RESIZE_STEP);
    expect(widthFromKey('ArrowLeft', 700, bounds, 'right')).toBe(700 - RESIZE_STEP);
  });

  it('jumps to the bounds on Home and End', () => {
    expect(widthFromKey('Home', 700, bounds)).toBe(480);
    expect(widthFromKey('End', 700, bounds)).toBe(1200);
  });

  it('does not step past the bounds', () => {
    expect(widthFromKey('ArrowRight', 490, bounds)).toBe(480);
    expect(widthFromKey('ArrowLeft', 1190, bounds)).toBe(1200);
  });

  it('ignores other keys', () => {
    expect(widthFromKey('a', 700, bounds)).toBeNull();
    expect(widthFromKey('Tab', 700, bounds)).toBeNull();
  });
});

describe('bounds', () => {
  it('lets a drawer cover at most 92% of the window', () => {
    expect(drawerBounds(1440)).toEqual({ min: 480, max: 1325 });
    expect(drawerBounds(400).max).toBe(480);
  });

  it('keeps 480px for the page next to the side panel', () => {
    expect(sidePanelBounds(1440)).toEqual({ min: 300, max: 640 });
    expect(sidePanelBounds(1100)).toEqual({ min: 300, max: 620 });
    expect(sidePanelBounds(600).max).toBe(300);
  });
});
