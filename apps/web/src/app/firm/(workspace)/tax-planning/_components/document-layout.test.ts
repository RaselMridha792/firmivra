import { DEFAULT_PLAN_LAYOUT, PLAN_PAGE_POINTS, PlanLayout } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import {
  PX_PER_PT,
  newBox,
  newPicture,
  placeBox,
  placePicture,
  resizePicture,
  sameLayout,
  shownPage,
  sizePicture,
  toPt,
  toPx,
  withText,
} from './document-layout';

// Tax Planning Review 3 (R02): what Document View keeps when staff place text boxes and pictures.
const BOX = '0190a1b2-0000-7000-8000-000000000001';
const PIC = '0190a1b2-0000-7000-8000-000000000002';

describe('points and pixels', () => {
  it('draws a point at 96 pixels to the inch and keeps a tenth of a point', () => {
    expect(PX_PER_PT).toBeCloseTo(4 / 3);
    expect(toPx(72)).toBe(96);
    expect(toPt(96)).toBe(72);
    expect(toPt(1)).toBe(0.8);
  });
});

describe('placeBox', () => {
  it('keeps a box on the page and at least an inch wide', () => {
    const box = placeBox({ id: BOX, page: 1, x: -20, y: 900, width: 10, text: 'Hi' });
    expect(box).toMatchObject({ x: 0, width: 72, y: PLAN_PAGE_POINTS.height - 18 });
    const wide = placeBox({ id: BOX, page: 1, x: 500, y: 10, width: 300, text: 'Hi' });
    expect(wide.x + wide.width).toBe(PLAN_PAGE_POINTS.width);
  });

  it('makes a new box the API takes', () => {
    const layout = { ...DEFAULT_PLAN_LAYOUT, boxes: [newBox(BOX, 2)] };
    expect(PlanLayout.safeParse(layout).success).toBe(true);
    expect(layout.boxes[0]).toMatchObject({ page: 2, x: 72, y: 216, width: 216 });
  });
});

describe('pictures', () => {
  it('sizes a picture with its proportions, within the page and above the smallest side', () => {
    expect(sizePicture(2, 200)).toEqual({ width: 200, height: 100 });
    expect(sizePicture(0.1, 200)).toEqual({ width: 79.2, height: 792 });
    expect(sizePicture(20, 100)).toEqual({ width: 360, height: 18 });
  });

  it('makes a new picture from the file at most 2.5 inches wide', () => {
    const picture = newPicture({ id: PIC, type: 'image/png', widthPx: 800, heightPx: 400 }, 1);
    expect(picture).toMatchObject({ id: PIC, type: 'image/png', width: 180, height: 90, x: 72 });
    const small = newPicture({ id: PIC, type: 'image/jpeg', widthPx: 40, heightPx: 40 }, 1);
    expect(small).toMatchObject({ width: 30, height: 30 });
    expect(PlanLayout.safeParse({ ...DEFAULT_PLAN_LAYOUT, pictures: [picture] }).success).toBe(
      true,
    );
  });

  it('keeps a moved or resized picture on the page', () => {
    const picture = newPicture({ id: PIC, type: 'image/png', widthPx: 400, heightPx: 200 }, 1);
    expect(placePicture({ ...picture, x: 900, y: -5 })).toMatchObject({
      x: PLAN_PAGE_POINTS.width - picture.width,
      y: 0,
    });
    const bigger = resizePicture({ ...picture, x: 500 }, 400);
    expect(bigger.x + bigger.width).toBeLessThanOrEqual(PLAN_PAGE_POINTS.width);
    expect(bigger.width / bigger.height).toBeCloseTo(2, 1);
  });

  it('shows an item past the last page on the last page', () => {
    expect(shownPage(3, 2)).toBe(2);
    expect(shownPage(1, 0)).toBe(1);
    expect(shownPage(2, 4)).toBe(2);
  });
});

describe('text and comparing', () => {
  it('changes a text and puts the plan’s own back', () => {
    const changed = withText(DEFAULT_PLAN_LAYOUT, 'title', 'Year-end plan');
    expect(changed.texts).toEqual({ title: 'Year-end plan' });
    expect(withText(changed, 'title', undefined).texts).toEqual({});
    expect(withText(DEFAULT_PLAN_LAYOUT, 'notes', '').texts).toEqual({ notes: '' });
  });

  it('sees two layouts as the same whatever the order of their texts', () => {
    const a = withText(withText(DEFAULT_PLAN_LAYOUT, 'title', 'A'), 'notes', 'B');
    const b = withText(withText(DEFAULT_PLAN_LAYOUT, 'notes', 'B'), 'title', 'A');
    expect(sameLayout(a, b)).toBe(true);
    expect(sameLayout(a, DEFAULT_PLAN_LAYOUT)).toBe(false);
  });
});
