'use client';

import {
  DOCUMENT_ERRORS,
  ESIGN_ERRORS,
  type EsignRequestDetail,
  UPLOAD_LIMITS,
} from '@firmivra/types';
import { Button, Card, Input } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import {
  Bold,
  Camera,
  Heading2,
  ImagePlus,
  Italic,
  List,
  RotateCcw,
  RotateCw,
  Underline,
  Undo2,
  X,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../../lib/errors';
import { uploadFile } from '../../../../../../../../lib/upload';
import { changed, type Crop, edit, type ScanEdits, START, undo as undoLast } from './scan-edits';
import { requestKey } from './steps';

/**
 * Firm Sign Review 3 (FS-N05/N06 scanning, FS-N03/N04 authoring): two real ways to add a page to
 * the request besides Upload files. Scan takes a photo with the device camera (or picks one),
 * lets staff rotate, straighten, crop and clean it up with a live preview and undo, and adds it
 * to the request as a page. Write lays out formatted text and images on a Letter page and adds
 * the pages to the request. Both go through the same upload, virus check and PDF conversion as
 * any uploaded file, so they show under Documents like one.
 */

const ERRORS = { ...DOCUMENT_ERRORS, ...ESIGN_ERRORS };

async function addPage(requestId: string, file: File, onProgress: (p: number) => void) {
  await uploadFile(file, {
    start: (facts) => api.esign.createUpload(requestId, facts),
    finish: (uploadToken) => api.esign.confirmUpload(requestId, { uploadToken }),
    maxBytes: UPLOAD_LIMITS.maxBytes,
    onProgress,
  });
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('The page could not be made'))),
      type,
      quality,
    ),
  );

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('That image could not be read'));
    img.src = src;
  });

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('That file could not be read'));
    reader.readAsDataURL(file);
  });

export function AuthoringScanTools({ r }: { r: EsignRequestDetail }) {
  return (
    <Card className="flex flex-col gap-3" data-testid="authoring-scan-tools">
      <h2 className="font-display text-lg font-bold text-heading">Add a page: scan or write</h2>
      <p className="text-sm text-muted">
        Scan a paper page with your camera, or write a page here. Each page is added to this
        request&apos;s documents, checked and converted like an uploaded file.
      </p>
      <details className="rounded-lg border border-divider p-3" data-testid="scan-tool">
        <summary className="cursor-pointer font-medium text-heading">Scan a paper page</summary>
        <ScanPage r={r} />
      </details>
      <details className="rounded-lg border border-divider p-3" data-testid="write-tool">
        <summary className="cursor-pointer font-medium text-heading">Write a page</summary>
        <WritePage r={r} />
      </details>
    </Card>
  );
}

// ---------- Scan ----------

/** The longest side a source photo is kept at: sharp enough for a Letter page, light to edit. */
const SOURCE_SIDE = 2400;

/** Draws the photo turned by `degrees`, cropped by percentages, and cleaned up if asked. */
function renderScan(
  source: HTMLCanvasElement,
  target: HTMLCanvasElement,
  degrees: number,
  crop: Crop,
  clean: boolean,
  maxSide: number,
) {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const w = Math.round(source.width * cos + source.height * sin);
  const h = Math.round(source.width * sin + source.height * cos);
  const turned = document.createElement('canvas');
  turned.width = w;
  turned.height = h;
  const t = turned.getContext('2d');
  if (!t) throw new Error('This browser cannot edit images');
  t.fillStyle = '#ffffff';
  t.fillRect(0, 0, w, h);
  t.translate(w / 2, h / 2);
  t.rotate(rad);
  t.drawImage(source, -source.width / 2, -source.height / 2);
  const sx = (crop.left / 100) * w;
  const sy = (crop.top / 100) * h;
  const sw = Math.max(1, w * (1 - (crop.left + crop.right) / 100));
  const sh = Math.max(1, h * (1 - (crop.top + crop.bottom) / 100));
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  target.width = Math.max(1, Math.round(sw * scale));
  target.height = Math.max(1, Math.round(sh * scale));
  const out = target.getContext('2d');
  if (!out) throw new Error('This browser cannot edit images');
  out.drawImage(turned, sx, sy, sw, sh, 0, 0, target.width, target.height);
  if (clean) {
    const data = out.getImageData(0, 0, target.width, target.height);
    const px = data.data;
    for (let i = 0; i < px.length; i += 4) {
      const gray = 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!;
      const v = Math.max(0, Math.min(255, (gray - 128) * 1.6 + 148));
      px[i] = v;
      px[i + 1] = v;
      px[i + 2] = v;
    }
    out.putImageData(data, 0, 0);
  }
}

function ScanPage({ r }: { r: EsignRequestDetail }) {
  const queryClient = useQueryClient();
  const inputId = useId();
  const previewRef = useRef<HTMLCanvasElement>(null);
  const [source, setSource] = useState<HTMLCanvasElement | null>(null);
  const [original, setOriginal] = useState<File | null>(null);
  const [keepOriginal, setKeepOriginal] = useState(false);
  // FS-N05 / FS-N06: every change can be undone one step at a time, or all at once.
  const [history, setHistory] = useState(START);
  const { turns, tilt, crop, clean } = history.now;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  const change = (control: string, next: Partial<ScanEdits>, joins = true) =>
    setHistory((h) => edit(h, control, { ...h.now, ...next }, joins));
  const undo = () => setHistory(START);
  /** Rescan: drop this photo without adding anything, so another can be taken. */
  const discard = () => {
    setSource(null);
    setOriginal(null);
    undo();
  };

  useEffect(() => {
    if (!source || !previewRef.current) return;
    try {
      renderScan(source, previewRef.current, turns * 90 + tilt, crop, clean, 640);
    } catch {
      // The preview stays as it was; adding the page reports any real problem.
    }
  }, [source, turns, tilt, crop, clean]);

  async function choose(file: File) {
    setError(null);
    setAdded(null);
    if (!file.type.startsWith('image/')) {
      setError('Choose a photo (JPG or PNG).');
      return;
    }
    try {
      const img = await loadImage(await readAsDataUrl(file));
      const scale = Math.min(1, SOURCE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * scale));
      c.height = Math.max(1, Math.round(img.naturalHeight * scale));
      c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
      undo();
      setOriginal(file);
      setSource(c);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That photo could not be read');
    }
  }

  async function add() {
    if (!source) return;
    setError(null);
    setBusy('Preparing the page…');
    try {
      const page = document.createElement('canvas');
      renderScan(source, page, turns * 90 + tilt, crop, clean, SOURCE_SIDE);
      const blob = await toBlob(page, 'image/jpeg', 0.9);
      const name = `Scanned page ${new Date().toISOString().slice(0, 16).replace('T', ' ')}.jpg`;
      await addPage(r.id, new File([blob], name.replace(/:/g, '-'), { type: 'image/jpeg' }), (p) =>
        setBusy(`Adding the page: ${p}%`),
      );
      if (keepOriginal && original) {
        const originalName = `Original ${original.name.replace(/[^\w.-]+/g, ' ')}`;
        await addPage(r.id, new File([original], originalName, { type: original.type }), (p) =>
          setBusy(`Adding the original: ${p}%`),
        );
      }
      void queryClient.invalidateQueries({ queryKey: requestKey(r.id) });
      setAdded(
        keepOriginal && original
          ? 'Cleaned page and original photo added. They show under Documents once their checks finish.'
          : 'Page added. It shows under Documents once its check finishes.',
      );
      setSource(null);
      setOriginal(null);
      undo();
    } catch (e) {
      setError(errorMessage(e, ERRORS));
    } finally {
      setBusy(null);
    }
  }

  const setEdge = (edge: keyof Crop) => (e: React.ChangeEvent<HTMLInputElement>) =>
    change(`crop-${edge}`, { crop: { ...crop, [edge]: Number(e.target.value) } });

  return (
    <div className="mt-3 flex flex-col gap-3 text-sm">
      <label
        htmlFor={inputId}
        className="inline-flex min-h-11 cursor-pointer items-center gap-2 self-start rounded-control bg-action px-4 py-2 font-medium text-on-action hover:bg-action-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus"
      >
        <Camera aria-hidden className="size-4" />{' '}
        {source ? 'Take or choose another photo' : 'Take or choose a photo'}
        <input
          id={inputId}
          type="file"
          accept="image/jpeg,image/png"
          capture="environment"
          className="sr-only"
          data-testid="scan-input"
          disabled={!!busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void choose(file);
            e.target.value = '';
          }}
        />
      </label>
      {source ? (
        <div className="flex flex-col gap-3" data-testid="scan-editor">
          <canvas
            ref={previewRef}
            className="max-h-[28rem] max-w-full self-start rounded border border-divider bg-white"
            aria-label="Preview of the scanned page"
            data-testid="scan-preview"
          />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => change('rotate', { turns: (turns + 3) % 4 }, false)}
            >
              <RotateCcw aria-hidden className="size-4" /> Rotate left
            </Button>
            <Button
              variant="secondary"
              onClick={() => change('rotate', { turns: (turns + 1) % 4 }, false)}
            >
              <RotateCw aria-hidden className="size-4" /> Rotate right
            </Button>
            <Button
              variant="secondary"
              onClick={() => setHistory(undoLast)}
              disabled={history.past.length === 0}
              data-testid="scan-undo"
            >
              <Undo2 aria-hidden className="size-4" /> Undo
            </Button>
            <Button
              variant="secondary"
              onClick={undo}
              disabled={!changed(history)}
              data-testid="scan-start-over"
            >
              Start over
            </Button>
            <Button variant="secondary" onClick={discard} data-testid="scan-discard">
              <X aria-hidden className="size-4" /> Discard photo
            </Button>
            <label className="flex min-h-11 items-center gap-2" data-testid="scan-keep-original">
              <input
                type="checkbox"
                checked={keepOriginal}
                onChange={(e) => setKeepOriginal(e.target.checked)}
                className="size-5 rounded-sm"
              />
              Keep the original photo as a separate page
            </label>
          </div>
          <label className="flex flex-col gap-1">
            Straighten: {tilt}°
            <input
              type="range"
              min={-10}
              max={10}
              step={0.5}
              value={tilt}
              onChange={(e) => change('tilt', { tilt: Number(e.target.value) })}
              data-testid="scan-tilt"
            />
          </label>
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="mb-1 font-medium text-heading">Crop (percent of each edge)</legend>
            {(['top', 'bottom', 'left', 'right'] as const).map((edge) => (
              <label key={edge} className="flex flex-col gap-1 capitalize">
                {edge}: {crop[edge]}%
                <input
                  type="range"
                  min={0}
                  max={40}
                  value={crop[edge]}
                  onChange={setEdge(edge)}
                  data-testid={`scan-crop-${edge}`}
                />
              </label>
            ))}
          </fieldset>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={clean}
              onChange={(e) => change('clean', { clean: e.target.checked }, false)}
              data-testid="scan-clean"
            />
            Clean up (black and white, more contrast)
          </label>
          <Button onClick={() => void add()} disabled={!!busy} data-testid="scan-add">
            Add page to this request
          </Button>
        </div>
      ) : null}
      {busy ? (
        <p className="text-muted" role="status">
          {busy}
        </p>
      ) : null}
      {added ? (
        <p className="text-success" role="status" data-testid="scan-added">
          {added}
        </p>
      ) : null}
      {error ? (
        <p className="text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

// ---------- Write ----------

type Style = { bold: boolean; italic: boolean; underline: boolean };
type Run = ({ text: string } & Style) | { br: true };
type Block =
  { kind: 'p' | 'h' | 'li'; runs: Run[]; marker?: string } | { kind: 'img'; src: string };

/** The editor's content as blocks of styled text runs and images, in reading order. */
function collect(root: HTMLElement): Block[] {
  const blocks: Block[] = [];
  let cur: { kind: 'p' | 'h' | 'li'; runs: Run[]; marker?: string } | null = null;
  const flush = () => {
    if (cur && cur.runs.some((x) => 'br' in x || x.text.trim())) blocks.push(cur);
    cur = null;
  };
  const open = (kind: 'p' | 'h' | 'li', marker?: string) => {
    flush();
    cur = marker ? { kind, runs: [], marker } : { kind, runs: [] };
  };
  const push = (run: Run, kind: 'p' | 'h' | 'li') => {
    if (!cur) cur = { kind, runs: [] };
    cur.runs.push(run);
  };
  const walk = (node: Node, st: Style, kind: 'p' | 'h' | 'li') => {
    if (node.nodeType === Node.TEXT_NODE) {
      push({ text: node.textContent ?? '', ...st }, kind);
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    const tag = node.tagName;
    if (tag === 'BR') {
      push({ br: true }, kind);
      return;
    }
    if (tag === 'IMG') {
      flush();
      blocks.push({ kind: 'img', src: (node as HTMLImageElement).src });
      return;
    }
    const next: Style = {
      bold: st.bold || tag === 'B' || tag === 'STRONG' || /^H[1-3]$/.test(tag),
      italic: st.italic || tag === 'I' || tag === 'EM',
      underline: st.underline || tag === 'U',
    };
    if (tag === 'UL' || tag === 'OL') {
      let n = 0;
      for (const child of Array.from(node.children)) {
        if (child.tagName !== 'LI') continue;
        n += 1;
        open('li', tag === 'OL' ? `${n}.` : '•');
        child.childNodes.forEach((c) => walk(c, next, 'li'));
        flush();
      }
      return;
    }
    if (/^(DIV|P|H1|H2|H3|BLOCKQUOTE)$/.test(tag)) {
      const k = /^H[1-3]$/.test(tag) ? 'h' : kind;
      open(k);
      node.childNodes.forEach((c) => walk(c, next, k));
      flush();
      return;
    }
    node.childNodes.forEach((c) => walk(c, next, kind));
  };
  root.childNodes.forEach((c) => walk(c, { bold: false, italic: false, underline: false }, 'p'));
  flush();
  return blocks;
}

/** Letter at 150 dots per inch, with 0.75 in margins. */
const PAGE = { w: 1275, h: 1650, margin: 112 };

/** Lays the blocks out on Letter pages: wrapped styled text, bullets, headings and images. */
async function renderPages(blocks: Block[]): Promise<HTMLCanvasElement[]> {
  const pages: HTMLCanvasElement[] = [];
  let ctx!: CanvasRenderingContext2D;
  let y = 0;
  const newPage = () => {
    const c = document.createElement('canvas');
    c.width = PAGE.w;
    c.height = PAGE.h;
    const g = c.getContext('2d');
    if (!g) throw new Error('This browser cannot draw pages');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, PAGE.w, PAGE.h);
    g.fillStyle = '#111111';
    g.textBaseline = 'alphabetic';
    pages.push(c);
    ctx = g;
    y = PAGE.margin;
  };
  newPage();
  const bottom = PAGE.h - PAGE.margin;
  for (const block of blocks) {
    if (block.kind === 'img') {
      const img = await loadImage(block.src);
      const maxW = PAGE.w - 2 * PAGE.margin;
      const maxH = PAGE.h - 2 * PAGE.margin;
      const s = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
      const w = img.naturalWidth * s;
      const h = img.naturalHeight * s;
      if (y + h > bottom) newPage();
      ctx.drawImage(img, PAGE.margin, y, w, h);
      y += h + 24;
      continue;
    }
    const size = block.kind === 'h' ? 38 : 26;
    const lineH = Math.round(size * 1.45);
    const indent = block.kind === 'li' ? 44 : 0;
    const left = PAGE.margin + indent;
    const right = PAGE.w - PAGE.margin;
    const font = (s: Style) =>
      `${s.italic ? 'italic ' : ''}${s.bold ? 'bold ' : ''}${size}px Arial, Helvetica, sans-serif`;
    // Words with their style; a line break is its own token.
    const words: (({ word: string } & Style) | 'br')[] = [];
    for (const run of block.runs) {
      if ('br' in run) {
        words.push('br');
        continue;
      }
      for (const part of run.text.split(/(\s+)/)) {
        if (part)
          words.push({
            word: part.replace(/\s+/g, ' '),
            bold: run.bold,
            italic: run.italic,
            underline: run.underline,
          });
      }
    }
    let line: ({ word: string } & Style)[] = [];
    let lineW = 0;
    let first = true;
    const drawLine = () => {
      if (y + lineH > bottom) newPage();
      y += lineH;
      if (first && block.kind === 'li' && block.marker) {
        ctx.font = font({ bold: false, italic: false, underline: false });
        ctx.fillText(block.marker, PAGE.margin + 8, y);
      }
      let x = left;
      for (const w of line) {
        ctx.font = font(w);
        const width = ctx.measureText(w.word).width;
        ctx.fillText(w.word, x, y);
        if (w.underline && w.word.trim()) ctx.fillRect(x, y + 5, width, 2);
        x += width;
      }
      line = [];
      lineW = 0;
      first = false;
    };
    for (const w of words) {
      if (w === 'br') {
        drawLine();
        continue;
      }
      ctx.font = font(w);
      const width = ctx.measureText(w.word).width;
      if (w.word === ' ' && line.length === 0) continue;
      if (lineW + width > right - left && line.length) {
        drawLine();
        if (w.word === ' ') continue;
      }
      // A single word wider than the line is broken by characters.
      if (width > right - left) {
        let chunk = '';
        for (const ch of w.word) {
          if (ctx.measureText(chunk + ch).width > right - left - lineW && chunk) {
            line.push({ ...w, word: chunk });
            drawLine();
            chunk = '';
          }
          chunk += ch;
        }
        line.push({ ...w, word: chunk });
        lineW = ctx.measureText(chunk).width;
        continue;
      }
      line.push(w);
      lineW += width;
    }
    if (line.length) drawLine();
    y += block.kind === 'h' ? 18 : 14;
  }
  return pages;
}

function WritePage({ r }: { r: EsignRequestDetail }) {
  const queryClient = useQueryClient();
  const editorRef = useRef<HTMLDivElement>(null);
  const imageId = useId();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  const run = (command: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
  };

  async function insertImage(file: File) {
    setError(null);
    if (!/^image\/(png|jpeg)$/.test(file.type)) {
      setError('Add a JPG or PNG image.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setError('Add an image under 8 MB.');
      return;
    }
    run('insertImage', await readAsDataUrl(file));
  }

  async function add() {
    const root = editorRef.current;
    if (!root) return;
    setError(null);
    setAdded(null);
    const blocks = collect(root);
    if (!blocks.length) {
      setError('Write something or add an image first.');
      return;
    }
    setBusy('Laying out the pages…');
    try {
      const pages = await renderPages(blocks);
      const base = (title.trim() || 'Written page').replace(/[^A-Za-z0-9 _-]+/g, '').slice(0, 80);
      for (const [i, page] of pages.entries()) {
        const blob = await toBlob(page, 'image/png');
        const name =
          pages.length > 1 ? `${base} (page ${i + 1} of ${pages.length}).png` : `${base}.png`;
        await addPage(r.id, new File([blob], name, { type: 'image/png' }), (p) =>
          setBusy(`Adding page ${i + 1} of ${pages.length}: ${p}%`),
        );
      }
      void queryClient.invalidateQueries({ queryKey: requestKey(r.id) });
      setAdded(
        `${pages.length === 1 ? 'The page was' : `${pages.length} pages were`} added. They show under Documents once their check finishes.`,
      );
      root.innerHTML = '';
      setTitle('');
    } catch (e) {
      setError(errorMessage(e, ERRORS));
    } finally {
      setBusy(null);
    }
  }

  const tool =
    'inline-flex size-9 items-center justify-center rounded-lg border border-divider bg-surface text-heading hover:bg-canvas';
  return (
    <div className="mt-3 flex flex-col gap-3 text-sm">
      <Input
        label="Page title"
        value={title}
        maxLength={80}
        onChange={(e) => setTitle(e.target.value)}
      />
      <div className="flex flex-wrap gap-2" role="toolbar" aria-label="Formatting">
        <button
          type="button"
          className={tool}
          aria-label="Bold"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => run('bold')}
        >
          <Bold aria-hidden className="size-4" />
        </button>
        <button
          type="button"
          className={tool}
          aria-label="Italic"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => run('italic')}
        >
          <Italic aria-hidden className="size-4" />
        </button>
        <button
          type="button"
          className={tool}
          aria-label="Underline"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => run('underline')}
        >
          <Underline aria-hidden className="size-4" />
        </button>
        <button
          type="button"
          className={tool}
          aria-label="Heading"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => run('formatBlock', 'h2')}
        >
          <Heading2 aria-hidden className="size-4" />
        </button>
        <button
          type="button"
          className={tool}
          aria-label="Bulleted list"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => run('insertUnorderedList')}
        >
          <List aria-hidden className="size-4" />
        </button>
        <label
          htmlFor={imageId}
          className={`${tool} cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus`}
          aria-label="Add an image"
        >
          <ImagePlus aria-hidden className="size-4" />
          <input
            id={imageId}
            type="file"
            accept="image/jpeg,image/png"
            className="sr-only"
            data-testid="write-image"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void insertImage(file);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label="Page text"
        data-testid="write-editor"
        className="min-h-48 rounded-lg border border-divider bg-white p-3 text-text outline-none focus-visible:outline-2 focus-visible:outline-focus [&_h2]:text-xl [&_h2]:font-bold [&_img]:my-2 [&_img]:max-h-64 [&_ul]:list-disc [&_ul]:pl-6"
      />
      <Button
        onClick={() => void add()}
        disabled={!!busy}
        data-testid="write-add"
        className="self-start"
      >
        Add as a page to this request
      </Button>
      {/* FS-N03/FS-N04 (owner, Dec 20): collaboration is on the after-launch list. Say so plainly
          rather than show controls that do nothing. */}
      <p className="text-xs text-muted" data-testid="write-coming-later">
        Coming later: assigning sections to other staff members, and a version history of the page.
        Today the page is written here by one person and added to this request.
      </p>
      {busy ? (
        <p className="text-muted" role="status">
          {busy}
        </p>
      ) : null}
      {added ? (
        <p className="text-success" role="status" data-testid="write-added">
          {added}
        </p>
      ) : null}
      {error ? (
        <p className="text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
