// FS-D06 / FS-N01: Firm Sign on a phone and a tablet, and drawn signatures with a mouse, a finger
// and a pen. Each screen fits the width (no sideways scrolling of the page), and a drawn signature
// survives long strokes, a second touch, clear and retry. Mock API, synthetic data only.
import { expect, type Locator, type Page, test } from '@playwright/test';
// The mock signer link and code (src/mocks/esign-signing.ts), not imported: that module loads images.
const SIGN_TOKEN = 'mock-email-code0000000000000000000000000000';
const SIGN_CODE = '123456';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const DRAFT = '0199b6e0-0000-7000-8000-000000000006';
const COMPLETED = '0199b6e0-0000-7000-8000-000000000001';

const DEVICES = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
] as const;

/** The page never scrolls sideways (wide tables scroll inside their own box). */
async function fitsWidth(page: Page, where: string) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(over, `${where} is wider than the screen`).toBeLessThanOrEqual(0);
}

async function openToSign(page: Page) {
  await page.goto(portal(`/lvp/sign#t=${SIGN_TOKEN}`));
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.getByLabel('Code from the email').fill(SIGN_CODE);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel(/I agree to sign .* documents electronically\./).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByTestId('sign-progress')).toBeVisible();
}

type Stroke = { type: 'mouse' | 'touch' | 'pen'; id: number; points: [number, number][] };

/**
 * Pointer events as a finger or a pen sends them, in the canvas's own fractions (0 to 1). With
 * `second`, another pointer (a palm or a second finger) lands and moves in the middle of it.
 */
async function draw(canvas: Locator, stroke: Stroke, second?: Stroke) {
  await canvas.evaluate(
    (el, { stroke, second }) => {
      const r = el.getBoundingClientRect();
      const fire = (type: string, s: Stroke, [fx, fy]: [number, number]) =>
        el.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: s.id,
            pointerType: s.type,
            isPrimary: s === stroke,
            pressure: type === 'pointerup' ? 0 : 0.5,
            clientX: r.left + fx * r.width,
            clientY: r.top + fy * r.height,
          }),
        );
      const pts = stroke.points;
      const half = Math.floor(pts.length / 2);
      fire('pointerdown', stroke, pts[0]!);
      for (const p of pts.slice(1, half)) fire('pointermove', stroke, p);
      if (second) {
        fire('pointerdown', second, second.points[0]!);
        for (const p of second.points.slice(1)) fire('pointermove', second, p);
        fire('pointerup', second, second.points.at(-1)!);
      }
      for (const p of pts.slice(half)) fire('pointermove', stroke, p);
      fire('pointerup', stroke, pts.at(-1)!);
    },
    { stroke, second },
  );
}

/** A long, wavy stroke across the box: `n` points. */
const wave = (n: number): [number, number][] =>
  Array.from({ length: n }, (_, i) => [0.05 + (0.9 * i) / (n - 1), 0.5 + 0.3 * Math.sin(i / 6)]);

/** The first drawing box on the page (the signature's; the initials' comes second). */
const pad = (page: Page) => page.getByTestId('signature-canvas').first();

/** How many inked pixels the canvas holds, left half and right half. */
const ink = (page: Page) =>
  pad(page).evaluate((el) => {
    const c = el as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let left = 0;
    let right = 0;
    for (let i = 3; i < d.length; i += 4) {
      if (d[i]! === 0) continue;
      if (((i - 3) / 4) % c.width < c.width / 2) left++;
      else right++;
    }
    return { left, right };
  });

for (const device of DEVICES) {
  test.describe(`Firm Sign on a ${device.name}`, () => {
    test.use({
      viewport: { width: device.width, height: device.height },
      hasTouch: true,
      isMobile: device.name === 'phone',
    });

    test('dashboard, requests, setup, fields and the finished request fit the screen', async ({
      page,
    }) => {
      await page.clock.setFixedTime(new Date('2026-10-08T18:00:00Z'));
      await page.goto(app('/firm-sign'));
      await expect(page.getByTestId('page-title')).toHaveText('Firm Sign');
      await fitsWidth(page, 'the dashboard');
      await page.goto(app('/firm-sign/requests'));
      await expect(page.getByTestId('page-title')).toBeVisible();
      await fitsWidth(page, 'the request list');
      for (const step of ['documents', 'recipients', 'fields', 'settings', 'review']) {
        await page.goto(app(`/firm-sign/requests/${DRAFT}/prepare?step=${step}`));
        await expect(page.getByTestId('page-title')).toBeVisible();
        await fitsWidth(page, `setup step ${step}`);
      }
      await page.goto(app(`/firm-sign/requests/${COMPLETED}`));
      await expect(page.getByTestId('page-title')).toBeVisible();
      await fitsWidth(page, 'the finished request');
    });

    test('the signer signs by finger: every control in reach, nothing sideways', async ({
      page,
    }) => {
      await openToSign(page);
      await fitsWidth(page, 'the signing page');
      await page.getByRole('button', { name: 'Finish' }).click();
      const dialog = page.getByRole('dialog', { name: 'Adopt your signature' });
      await expect(dialog).toBeVisible();
      await fitsWidth(page, 'the adopt dialog');
      await dialog.getByRole('tab', { name: 'Draw' }).first().click();
      await draw(pad(page), { type: 'touch', id: 11, points: wave(60) });
      const adopt = dialog.getByRole('button', { name: 'Adopt and sign' });
      await adopt.scrollIntoViewIfNeeded();
      await expect(adopt).toBeInViewport();
      // A finger needs a target of at least 24 by 24 CSS pixels (WCAG 2.2 target size).
      const box = await adopt.boundingBox();
      expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(24);
    });
  });
}

test.describe('drawing a signature', () => {
  const samples = portal('/lvp/sign/samples');
  const state = (page: Page) => page.getByTestId('signature-state');

  for (const type of ['mouse', 'touch', 'pen'] as const) {
    test(`a long ${type} stroke, clear, then retry`, async ({ page }) => {
      await page.goto(samples);
      await page.getByRole('tab', { name: 'Draw' }).click();
      await draw(pad(page), { type, id: 7, points: wave(400) });
      await expect(state(page)).toHaveText('Signature ready.');
      const drawn = await ink(page);
      expect(drawn.left).toBeGreaterThan(0);
      expect(drawn.right).toBeGreaterThan(0);
      await page.getByRole('button', { name: 'Clear' }).click();
      await expect(state(page)).toHaveText('Add your signature to continue.');
      expect(await ink(page)).toEqual({ left: 0, right: 0 });
      await draw(pad(page), { type, id: 8, points: wave(30) });
      await expect(state(page)).toHaveText('Signature ready.');
    });
  }

  test('a palm or second finger in the middle of a stroke leaves no mark', async ({ page }) => {
    await page.goto(samples);
    await page.getByRole('tab', { name: 'Draw' }).click();
    // The signature stays in the left half; the stray touch lands only in the right half.
    const left: [number, number][] = Array.from({ length: 40 }, (_, i) => [0.05 + i * 0.01, 0.5]);
    const palm: [number, number][] = [
      [0.9, 0.9],
      [0.92, 0.8],
      [0.95, 0.7],
    ];
    await draw(
      pad(page),
      { type: 'pen', id: 21, points: left },
      { type: 'touch', id: 22, points: palm },
    );
    await expect(state(page)).toHaveText('Signature ready.');
    const marks = await ink(page);
    expect(marks.left).toBeGreaterThan(0);
    expect(marks.right).toBe(0);
  });
});
