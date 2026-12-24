// Automatic question-paper import.
//
// Instead of converting equations, powers, structures and diagrams to text (which
// always loses something), every question and every option is cut out of the PDF
// page as a picture, so it looks exactly like the original paper.
//
// Expected layout (one column):
//   12. Question ...
//   (A) ...   (B) ...   (C) ...   (D) ...     each label starting its own line
//   Answer: (B)
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** pixels per PDF point in the cut pictures (the UI and the PDF report rely on this) */
const SCALE = 3;

export interface CutQuestion {
  number: number | null;
  /** plain text of the question, only used for searching / identification */
  text: string;
  image: Blob;
  imageUrl: string;
  /** null = the option is already visible inside the question picture */
  options: ({ image: Blob; url: string } | null)[];
  correct: number;
  warnings: string[];
}

export interface PaperResult {
  questions: CutQuestion[];
  errors: string[];
}

interface Box {
  page: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  drawn?: boolean; // a line drawing, not a picture
}
interface TextBox extends Box {
  str: string;
}
interface Line extends Box {
  text: string;
  items: TextBox[];
}
interface Page {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  lines: Line[];
  images: Box[];
}

// PDF text often arrives in pieces ("Answe r:"), so spaces inside the word are allowed
const ANSWER = /^\s*A\s*n\s*s(?:\s*w\s*e\s*r)?\b\s*[.:\-]*\s*[([]?\s*([A-Da-d1-4])(?![A-Za-z0-9])/;
const QUESTION_NUMBER = /^\s*(?:Q\s*\.?\s*)?(\d{1,3})\s*[.)](?!\d)/;

type Matrix = number[];

/** bounding boxes (in canvas pixels) of every picture and line drawing on the page */
/** bounds of one vector path */
function pathBox(kinds: number[], values: number[], m: Matrix) {
  const O = pdfjs.OPS;
  const points: number[][] = [];
  let at = 0;
  for (const kind of kinds) {
    if (kind === O.rectangle) {
      const [x, y, w, h] = values.slice(at, (at += 4));
      points.push([x, y], [x + w, y + h]);
      continue;
    }
    const count = kind === O.curveTo ? 6 : kind === O.curveTo2 || kind === O.curveTo3 ? 4 : kind === O.closePath ? 0 : 2;
    for (let k = 0; k < count; k += 2) points.push([values[at + k], values[at + k + 1]]);
    at += count;
  }
  if (points.length === 0) return null;
  const xs = points.map(([x, y]) => m[0] * x + m[2] * y + m[4]);
  const ys = points.map(([x, y]) => m[1] * x + m[3] * y + m[5]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** how far apart two boxes are (0 when they touch) */
const distance = (a: Box, b: Box) =>
  a.page !== b.page ? Infinity : Math.max(0, a.x0 - b.x1, b.x0 - a.x1, a.y0 - b.y1, b.y0 - a.y1);

/** joins the strokes of each line drawing, with the small texts written on it */
function figures(strokes: Box[], texts: Box[]): Box[][] {
  const groups: Box[][] = [];
  for (const g of strokes) {
    const near = groups.filter((group) => group.some((b) => distance(b, g) <= SCALE));
    const merged = [g, ...near.flat()];
    for (const group of near) groups.splice(groups.indexOf(group), 1);
    groups.push(merged);
  }
  for (const t of texts) {
    let best: Box[] | null = null;
    let d = 3 * SCALE;
    for (const group of groups) {
      for (const b of group) {
        const gap = distance(b, t);
        if (gap <= d) {
          d = gap;
          best = group;
        }
      }
    }
    best?.push(t);
  }
  return groups;
}

async function imageBoxes(page: pdfjs.PDFPageProxy, viewport: pdfjs.PageViewport, index: number): Promise<Box[]> {
  const ops = await page.getOperatorList();
  const O = pdfjs.OPS;
  const out: Box[] = [];
  const stack: Matrix[] = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    const args = ops.argsArray[i];
    if (fn === O.constructPath) {
      // skip invisible clipping paths
      const next = ops.fnArray[i + 1];
      if (next === O.endPath || next === O.clip || next === O.eoClip) continue;
      const box = pathBox(args[0], args[1], pdfjs.Util.transform(viewport.transform, ctm));
      if (box && box.y1 - box.y0 < viewport.height * 0.6) out.push({ page: index, ...box, drawn: true });
    } else if (fn === O.save) stack.push(ctm);
    else if (fn === O.restore) ctm = stack.pop() ?? ctm;
    else if (fn === O.transform) ctm = pdfjs.Util.transform(ctm, args);
    else if (fn === O.paintFormXObjectBegin) {
      stack.push(ctm);
      if (args?.[0]) ctm = pdfjs.Util.transform(ctm, args[0]);
    } else if (fn === O.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
    else if (fn === O.paintImageXObject || fn === O.paintInlineImageXObject || fn === O.paintImageMaskXObject) {
      const m = pdfjs.Util.transform(viewport.transform, ctm);
      const pts = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      out.push({ page: index, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
    }
  }
  return out;
}

async function loadPage(doc: pdfjs.PDFDocumentProxy, index: number): Promise<Page> {
  const page = await doc.getPage(index + 1);
  const viewport = page.getViewport({ scale: SCALE });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;

  const content = await page.getTextContent();
  const items: TextBox[] = [];
  for (const it of content.items) {
    if (!('str' in it) || !it.str.trim()) continue;
    const m = pdfjs.Util.transform(viewport.transform, it.transform);
    const h = Math.hypot(m[2], m[3]);
    items.push({ page: index, str: it.str, x0: m[4], x1: m[4] + it.width * SCALE, y0: m[5] - h * 0.85, y1: m[5] + h * 0.25 });
  }
  // group into visual lines
  items.sort((a, b) => a.y1 - b.y1 || a.x0 - b.x0);
  const lines: Line[] = [];
  for (const it of items) {
    const line = lines.find((l) => Math.abs(l.y1 - it.y1) < 3 * SCALE);
    if (line) {
      line.items.push(it);
      line.x0 = Math.min(line.x0, it.x0);
      line.x1 = Math.max(line.x1, it.x1);
      line.y0 = Math.min(line.y0, it.y0);
    } else lines.push({ ...it, text: '', items: [it] });
  }
  for (const l of lines) {
    l.y1 = Math.max(...l.items.map((item) => item.y1));
    l.items.sort((a, b) => a.x0 - b.x0);
    // only put a space between pieces that are visibly apart on the page
    l.text = l.items
      .map((item, i) => (i > 0 && item.x0 - l.items[i - 1].x1 > 1.2 * SCALE ? ' ' : '') + item.str)
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return { canvas, ctx, lines, images: await imageBoxes(page, viewport, index) };
}

const midY = (b: Box) => (b.y0 + b.y1) / 2;
/** true when `a` comes before point (page, y) in reading order */
const before = (a: Box, page: number, y: number) => a.page < page || (a.page === page && midY(a) < y);

/** finds "(A)" / "A)" at the start of a line. `spaced` avoids matching "(A)-(III)" continuations */
function isLabel(line: Line, letter: string): boolean {
  return new RegExp(`^\\(\\s*${letter}\\s*\\)(?!\\s*-)|^${letter}\\)\\s`).test(line.text);
}

/** right edge of the leading label/number, so it can be painted out of the picture */
function prefixEnd(line: Line, pattern: RegExp, ctx: CanvasRenderingContext2D): number {
  let seen = '';
  for (const item of line.items) {
    const joined = seen ? `${seen} ${item.str}` : item.str;
    const m = joined.match(pattern);
    if (m) {
      const inside = m[0].length - (joined.length - item.str.length);
      if (inside >= item.str.trimEnd().length) return item.x1;
      ctx.font = '40px Cambria, serif';
      const ratio = ctx.measureText(item.str.slice(0, Math.max(0, inside))).width / ctx.measureText(item.str).width;
      return item.x0 + (item.x1 - item.x0) * ratio + 0.8 * SCALE;
    }
    seen = joined;
  }
  return line.items[0].x1;
}

/** hides a printed label, with a margin because brackets are taller than the letters */
function paintOut(ctx: CanvasRenderingContext2D, line: Line, right: number) {
  const margin = 1.6 * SCALE;
  ctx.fillStyle = '#fff';
  ctx.fillRect(line.x0 - SCALE, line.y0 - margin, right - line.x0 + SCALE, line.y1 - line.y0 + margin * 2);
}

/** tight bounds of the non-white pixels in a horizontal strip */
function inkBounds(p: Page, top: number, bottom: number) {
  const y = Math.max(0, Math.floor(top));
  const h = Math.min(p.canvas.height, Math.ceil(bottom)) - y;
  if (h <= 0) return null;
  const { data, width } = p.ctx.getImageData(0, y, p.canvas.width, h);
  let x0 = width;
  let x1 = -1;
  let y0 = h;
  let y1 = -1;
  // ink is collected in bands of touching rows. A tiny band far from everything else is a
  // leftover of a painted-out label. Tiny bands close to content (dots on letters) stay.
  type Band = { x0: number; x1: number; y0: number; y1: number; pixels: number };
  const bands: Band[] = [];
  let open: Band | null = null;
  for (let row = 0; row < h; row++) {
    const ink: number[] = [];
    for (let col = 0; col < width; col++) {
      const i = (row * width + col) * 4;
      if (data[i] + data[i + 1] + data[i + 2] < 690) ink.push(col);
    }
    if (ink.length === 0) {
      open = null;
      continue;
    }
    if (!open) bands.push((open = { x0: width, x1: -1, y0: row, y1: row, pixels: 0 }));
    open.y1 = row;
    open.pixels += ink.length;
    open.x0 = Math.min(open.x0, ink[0]);
    open.x1 = Math.max(open.x1, ink[ink.length - 1]);
  }
  const tiny = (b: Band) => b.y1 - b.y0 < 2 && b.pixels < 30;
  const solid = bands.filter((b) => !tiny(b));
  for (const b of bands) {
    if (tiny(b) && !solid.some((o) => Math.max(o.y0 - b.y1, b.y0 - o.y1) <= 3 * SCALE)) continue;
    x0 = Math.min(x0, b.x0);
    x1 = Math.max(x1, b.x1);
    y0 = Math.min(y0, b.y0);
    y1 = Math.max(y1, b.y1);
  }
  return x1 < 0 ? null : { x0, x1: x1 + 1, y0: y + y0, y1: y + y1 + 1 };
}

interface Strip {
  page: number;
  top: number;
  bottom: number;
}

/** cuts the given strips out of the pages and stacks them (handles page breaks) */
async function cut(pages: Page[], strips: Strip[]): Promise<Blob | null> {
  const parts = strips
    .map((s) => ({ p: pages[s.page], b: inkBounds(pages[s.page], s.top, s.bottom) }))
    .filter((x) => x.b !== null)
    .map((x) => ({ p: x.p, b: x.b! }));
  if (parts.length === 0) return null;
  const pad = 2 * SCALE;
  const left = Math.max(0, Math.min(...parts.map((x) => x.b.x0)) - pad);
  const right = Math.max(...parts.map((x) => x.b.x1)) + pad;
  const out = document.createElement('canvas');
  out.width = right - left;
  out.height = parts.reduce((sum, x) => sum + (x.b.y1 - x.b.y0) + pad * 2, 0);
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  let y = 0;
  for (const { p, b } of parts) {
    const h = b.y1 - b.y0;
    ctx.drawImage(p.canvas, left, b.y0, out.width, h, 0, y + pad, out.width, h);
    y += h + pad * 2;
  }
  return new Promise((resolve) => out.toBlob(resolve, 'image/png'));
}

/** vertical strips covering reading-order range [start, end) */
function strips(pages: Page[], start: { page: number; y: number }, end: { page: number; y: number }): Strip[] {
  const out: Strip[] = [];
  for (let p = start.page; p <= end.page; p++) {
    out.push({ page: p, top: p === start.page ? start.y : 0, bottom: p === end.page ? end.y : pages[p].canvas.height });
  }
  return out;
}

export async function readPaper(file: File, onProgress?: (message: string) => void): Promise<PaperResult> {
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const pages: Page[] = [];
  for (let i = 0; i < doc.numPages; i++) {
    onProgress?.(`Reading page ${i + 1} of ${doc.numPages}`);
    pages.push(await loadPage(doc, i));
  }

  const lines = pages.flatMap((p) => p.lines);
  const images = pages.flatMap((p) => p.images);
  const answers = lines.filter((l) => ANSWER.test(l.text));
  const result: PaperResult = { questions: [], errors: [] };
  if (answers.length === 0) {
    result.errors.push('No "Answer: (A)" lines found. This PDF may be a scan, or it has no answer key.');
  }

  let start = { page: 0, y: 0 };
  for (let n = 0; n < answers.length; n++) {
    onProgress?.(`Cutting question ${n + 1} of ${answers.length}`);
    const answer = answers[n];
    const token = answer.text.match(ANSWER)![1].toUpperCase();
    const correct = /\d/.test(token) ? Number(token) - 1 : token.charCodeAt(0) - 65;
    const inBlock = (b: Box) => !before(b, start.page, start.y) && before(b, answer.page, answer.y0);
    const blockLines = lines.filter(inBlock);
    const blockImages = images.filter(inBlock);
    const next = { page: answer.page, y: answer.y1 };

    const first = blockLines.find((l) => QUESTION_NUMBER.test(l.text));
    const number = first ? Number(first.text.match(QUESTION_NUMBER)![1]) : null;
    const name = number !== null ? `Question ${number}` : `Item ${n + 1}`;
    const warnings: string[] = [];
    if (!first) warnings.push('question number not found');

    // search backwards for D, C, B, A so "(A)" rows of a match-the-column stem are not mistaken for options
    const labels: Line[] = [];
    let limit = blockLines.length;
    for (const letter of ['D', 'C', 'B', 'A']) {
      let found = -1;
      for (let i = limit - 1; i >= 0; i--) {
        if (isLabel(blockLines[i], letter)) {
          found = i;
          break;
        }
      }
      if (found < 0) break;
      labels.unshift(blockLines[found]);
      limit = found;
    }

    // paint out the question number and option labels (the software shows its own)
    if (first) {
      const p = pages[first.page];
      paintOut(p.ctx, first, prefixEnd(first, QUESTION_NUMBER, p.ctx));
    }

    const blockStart = { ...start };
    const blockEnd = { page: answer.page, y: answer.y0 - SCALE };
    const optionStrips: Strip[][] = [];
    let stemEnd = blockEnd;

    if (labels.length === 4) {
      // Every text line and picture belongs to the stem or to one option.
      const parts: Box[][] = [[], [], [], [], []];
      const overlapsLabel = (b: Box, l: Line) => b.page === l.page && b.y1 > l.y0 + 2 * SCALE && b.y0 < l.y1 - 2 * SCALE;
      const partOf = (b: Box) => {
        const touching = labels
          .map((l, i) => ({ i, d: overlapsLabel(b, l) ? Math.abs(midY(b) - midY(l)) : Infinity }))
          .sort((a, z) => a.d - z.d)[0];
        if (touching.d !== Infinity) return touching.i + 1;
        return labels.filter((l) => !before(b, l.page, midY(l))).length;
      };
      labels.forEach((l, i) => parts[i + 1].push(l));
      // short texts such as axis names belong to the figure they are written on
      const loose = blockLines.filter((l) => !labels.includes(l));
      const small = loose.filter((l) => l.text.length <= 6);
      const drawn = blockImages.filter((b) => b.drawn);
      const groups = figures(drawn, small);
      for (const group of groups) {
        // a figure belongs to the option whose label it sits beside
        const beside = labels.findIndex((l) => group.some((b) => b.drawn && overlapsLabel(b, l)));
        parts[beside >= 0 ? beside + 1 : Math.min(...group.map(partOf))].push(...group);
      }
      for (const b of blockImages) if (!b.drawn) parts[partOf(b)].push(b);
      const grouped = new Set(groups.flat());
      for (const l of loose) if (!grouped.has(l)) parts[partOf(l)].push(l);
      // boundary between two parts = halfway through the gap between their content
      const order = (a: { page: number; y: number }, z: { page: number; y: number }) => a.page - z.page || a.y - z.y;
      const tops = parts.map((g) => g.map((b) => ({ page: b.page, y: b.y0 })).sort(order)[0]);
      const bottoms = parts.map((g) => g.map((b) => ({ page: b.page, y: b.y1 })).sort(order).pop());
      const boundaries = [1, 2, 3, 4].map((i) => {
        const below = tops[i]!;
        const above = bottoms[i - 1];
        if (!above || above.page !== below.page) return { page: below.page, y: below.y - SCALE };
        return { page: below.page, y: (above.y + below.y) / 2 };
      });
      for (const l of labels) {
        const p = pages[l.page];
        const pattern = /^\(?\s*[A-D]\s*\)/;
        paintOut(p.ctx, l, prefixEnd(l, pattern, p.ctx));
      }
      stemEnd = boundaries[0];
      for (let i = 0; i < 4; i++) optionStrips.push(strips(pages, boundaries[i], i < 3 ? boundaries[i + 1] : blockEnd));
    } else {
      warnings.push('options could not be separated, so the whole question is kept as one picture');
    }

    let optionBlobs: (Blob | null)[] = [];
    for (const s of optionStrips) optionBlobs.push(await cut(pages, s));
    let stem = await cut(pages, strips(pages, blockStart, stemEnd));
    if (optionBlobs.length === 4 && optionBlobs.some((b) => !b)) {
      // options sit inside one shared figure: keep the figure whole, so nothing is lost
      warnings.push('an option picture came out empty, so the whole question is kept as one picture');
      optionBlobs = [];
      stem = await cut(pages, strips(pages, blockStart, blockEnd));
    }
    start = next;
    if (!stem) {
      result.errors.push(`${name}: nothing found above its "Answer:" line.`);
      continue;
    }
    if (correct < 0 || correct > 3) {
      result.errors.push(`${name}: answer "${token}" is not A-D.`);
      continue;
    }
    const numbers = blockLines.filter((l) => first && Math.abs(l.x0 - first.x0) < 4 * SCALE && QUESTION_NUMBER.test(l.text));
    if (numbers.length > 1 && new Set(numbers.map((l) => Number(l.text.match(QUESTION_NUMBER)![1]) - number!)).has(1)) {
      warnings.push('the next question may be merged into this one (missing "Answer:" line?)');
    }
    const previous = result.questions[result.questions.length - 1]?.number;
    if (previous != null && number != null && number !== previous + 1) warnings.push(`comes after question ${previous}, check for a gap`);

    result.questions.push({
      number,
      text: blockLines.map((l) => l.text).join(' ').replace(QUESTION_NUMBER, '').trim().slice(0, 2000),
      image: stem,
      imageUrl: URL.createObjectURL(stem),
      options: [0, 1, 2, 3].map((i) => (optionBlobs[i] ? { image: optionBlobs[i]!, url: URL.createObjectURL(optionBlobs[i]!) } : null)),
      correct,
      warnings,
    });
  }
  await task.destroy();
  return result;
}
