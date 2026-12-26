import {
  PLAN_LAYOUT_LIMITS,
  PLAN_PAGE_POINTS,
  type PlanLayout,
  type PlanLayoutBox,
  type PlanLayoutPicture,
  type PlanLayoutPictureType,
  type PlanLayoutTextKey,
} from '@firmivra/types';

// Tax Planning Review 3 (R02): the document's saved layout as Document View edits it. Positions
// and sizes are in points from the page's top left corner (the API, the PDF and the Word file use
// the same); the page is drawn at 96 pixels to the inch.

/** CSS pixels per point (96 to the inch on screen, 72 points to the inch). */
export const PX_PER_PT = 96 / 72;
export const toPx = (points: number) => points * PX_PER_PT;
/** Pixels to points, kept to a tenth of a point as the API keeps them. */
export const toPt = (pixels: number) => Math.round((pixels / PX_PER_PT) * 10) / 10;

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);
const tenth = (n: number) => Math.round(n * 10) / 10;

/** A text box kept on the page: at least an inch wide, its first line above the bottom edge. */
export function placeBox(box: PlanLayoutBox): PlanLayoutBox {
  const width = tenth(clamp(box.width, PLAN_LAYOUT_LIMITS.minBoxWidth, PLAN_PAGE_POINTS.width));
  return {
    ...box,
    width,
    x: tenth(clamp(box.x, 0, PLAN_PAGE_POINTS.width - width)),
    y: tenth(clamp(box.y, 0, PLAN_PAGE_POINTS.height - PLAN_LAYOUT_LIMITS.boxLineRoom)),
  };
}

/** A picture kept on the page, its proportions as they are. */
export function placePicture(picture: PlanLayoutPicture): PlanLayoutPicture {
  return {
    ...picture,
    x: tenth(clamp(picture.x, 0, PLAN_PAGE_POINTS.width - picture.width)),
    y: tenth(clamp(picture.y, 0, PLAN_PAGE_POINTS.height - picture.height)),
  };
}

/**
 * A picture `width` points wide with its own proportions, made smaller to fit the page, and never
 * smaller than the smallest side the API takes.
 */
export function sizePicture(ratio: number, width: number): { width: number; height: number } {
  const min = PLAN_LAYOUT_LIMITS.minPictureSide;
  let w = clamp(width, min, PLAN_PAGE_POINTS.width);
  let h = w / ratio;
  if (h > PLAN_PAGE_POINTS.height) {
    h = PLAN_PAGE_POINTS.height;
    w = h * ratio;
  }
  if (h < min) {
    h = min;
    w = Math.min(h * ratio, PLAN_PAGE_POINTS.width);
  }
  return { width: tenth(w), height: tenth(h) };
}

/** A picture resized to `width`, its proportions kept, still on the page. */
export function resizePicture(picture: PlanLayoutPicture, width: number): PlanLayoutPicture {
  const room = PLAN_PAGE_POINTS.width - picture.x;
  const size = sizePicture(picture.width / picture.height, Math.min(width, room));
  return placePicture({ ...picture, ...size });
}

/** The page a box or picture is shown on: its own, or the last one when the document is shorter. */
export const shownPage = (page: number, pages: number) => Math.min(page, Math.max(pages, 1));

/** A new text box: an inch from the left, three inches from the top, three inches wide. */
export const newBox = (id: string, page: number): PlanLayoutBox =>
  placeBox({ id, page, x: 72, y: 216, width: 216, text: 'Text box' });

/** A new picture from a file of `widthPx` by `heightPx`: up to 2.5 inches wide, an inch in. */
export const newPicture = (
  file: { id: string; type: PlanLayoutPictureType; widthPx: number; heightPx: number },
  page: number,
): PlanLayoutPicture => {
  const natural = toPt(file.widthPx);
  const size = sizePicture(file.widthPx / file.heightPx, Math.min(180, natural));
  return placePicture({ id: file.id, type: file.type, page, x: 72, y: 288, ...size });
};

/** The layout with the text of `key` changed, or back to the plan's own (`undefined`). */
export function withText(
  layout: PlanLayout,
  key: PlanLayoutTextKey,
  value: string | undefined,
): PlanLayout {
  const texts = { ...layout.texts };
  if (value === undefined) delete texts[key];
  else texts[key] = value;
  return { ...layout, texts };
}

/** Two layouts are the same document (the order of the text keys aside). */
export function sameLayout(a: PlanLayout, b: PlanLayout): boolean {
  const norm = (l: PlanLayout) =>
    JSON.stringify({
      ...l,
      texts: Object.fromEntries(Object.entries(l.texts).sort(([x], [y]) => x.localeCompare(y))),
    });
  return norm(a) === norm(b);
}

/** The document's changeable text, as the text fields name it. */
export const TEXT_FIELDS: { key: PlanLayoutTextKey; label: string; many: boolean; max: number }[] =
  [
    { key: 'title', label: 'Title', many: false, max: PLAN_LAYOUT_LIMITS.titleChars },
    {
      key: 'preparedFor',
      label: '"Prepared for" line',
      many: false,
      max: PLAN_LAYOUT_LIMITS.titleChars,
    },
    {
      key: 'notesHeading',
      label: 'Notes heading',
      many: false,
      max: PLAN_LAYOUT_LIMITS.headingChars,
    },
    { key: 'notes', label: 'Notes for the client', many: true, max: PLAN_LAYOUT_LIMITS.notesChars },
    {
      key: 'strategiesHeading',
      label: 'Strategies heading',
      many: false,
      max: PLAN_LAYOUT_LIMITS.headingChars,
    },
    {
      key: 'importantHeading',
      label: 'Disclaimer heading',
      many: false,
      max: PLAN_LAYOUT_LIMITS.headingChars,
    },
  ];
