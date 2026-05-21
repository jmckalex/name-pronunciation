// lib/card-image.js
// Renders a personalised 1200x630 PNG "card" for a student — their initials in
// a badge, their name, and (if given) their phonetic spelling — for use as the
// Open Graph image of a shared /p/<share_token> link. When a link is posted
// somewhere that shows previews, this is the picture that appears.
//
// Rendering is done with pureimage (pure JavaScript — no native binary). The
// bundled font (assets/fonts/CrimsonPro-SemiBold.ttf, SIL Open Font License)
// covers Latin scripts; isRenderableName() lets the caller fall back to the
// generic card for names it cannot draw.
const path = require('path');
const { PassThrough } = require('stream');
const PImage = require('pureimage');

const FONT_FAMILY = 'CrimsonPro';
PImage.registerFont(
  path.join(__dirname, '..', 'assets', 'fonts', 'CrimsonPro-SemiBold.ttf'),
  FONT_FAMILY
).loadSync();

const W = 1200;
const H = 630;
const COL = {
  paper: '#faf8f3', paperWarm: '#f3eee2', rule: '#d9d2c1',
  ink: '#1a1814', inkSoft: '#4a463e', inkFaint: '#8a857a', accent: '#8a3324'
};

// Characters the bundled font draws well: Basic Latin, Latin-1 Supplement,
// Latin Extended-A/B, and a few typographic punctuation marks. A name with
// anything else (e.g. CJK, Cyrillic, Arabic) should fall back to the generic
// card rather than render as empty boxes.
const RENDERABLE = /^[ -ɏ–—‘’“”]*$/;

/**
 * Whether the bundled font can render every character of `text`.
 * @param {*} text
 * @returns {boolean}
 */
function isRenderableName(text) {
  return RENDERABLE.test(String(text == null ? '' : text));
}

/** Fill a circle. */
function fillCircle(ctx, cx, cy, r, colour) {
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fill();
}

/** The width of `text` at the given point size, in pixels. */
function textWidth(ctx, text, sizePt) {
  ctx.font = `${sizePt}pt ${FONT_FAMILY}`;
  return ctx.measureText(text).width;
}

/** Draw `text` horizontally centred on `cx`, with its baseline at `y`. */
function drawCentred(ctx, text, cx, y, sizePt, colour) {
  ctx.font = `${sizePt}pt ${FONT_FAMILY}`;
  ctx.fillStyle = colour;
  ctx.fillText(text, cx - ctx.measureText(text).width / 2, y);
}

/**
 * Largest point size (up to `maxPt`) at which `text` fits within `maxWidth`.
 */
function fitSize(ctx, text, maxPt, maxWidth) {
  const w = textWidth(ctx, text, maxPt);
  return w <= maxWidth ? maxPt : Math.max(22, Math.floor(maxPt * maxWidth / w));
}

/**
 * Render a student's personalised Open Graph card.
 * @param {object} student {given_name, surname, phonetic}
 * @returns {Promise<Buffer>} PNG image data.
 */
async function renderStudentCard(student) {
  const given = String(student.given_name || '').trim();
  const surname = String(student.surname || '').trim();
  const fullName = `${given} ${surname}`.trim();
  const initials = ((given[0] || '') + (surname[0] || '')).toUpperCase();
  const phonetic = String(student.phonetic || '').trim();

  const img = PImage.make(W, H);
  const ctx = img.getContext('2d');

  // Background and an inset frame (four thin bars).
  ctx.fillStyle = COL.paper;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = COL.rule;
  const m = 34, t = 2;
  ctx.fillRect(m, m, W - 2 * m, t);
  ctx.fillRect(m, H - m - t, W - 2 * m, t);
  ctx.fillRect(m, m, t, H - 2 * m);
  ctx.fillRect(W - m - t, m, t, H - 2 * m);

  // Initials badge — a ruled ring around a warm disc.
  const cx = W / 2, badgeY = 212, r = 96;
  fillCircle(ctx, cx, badgeY, r + 3, COL.rule);
  fillCircle(ctx, cx, badgeY, r, COL.paperWarm);
  drawCentred(ctx, initials, cx, badgeY + 30, 62, COL.accent);

  // The student's name, scaled down if it is long.
  drawCentred(ctx, fullName, cx, 410, fitSize(ctx, fullName, 70, 1000), COL.ink);

  // The phonetic spelling, when there is one and the font can draw it.
  if (phonetic && isRenderableName(phonetic)) {
    const line = `/ ${phonetic} /`;
    drawCentred(ctx, line, cx, 476, fitSize(ctx, line, 31, 940), COL.inkSoft);
  }

  // Brand line.
  drawCentred(ctx, 'Name Pronunciation', cx, 566, 23, COL.inkFaint);

  return new Promise((resolve, reject) => {
    const chunks = [];
    const out = new PassThrough();
    out.on('data', c => chunks.push(c));
    out.on('end', () => resolve(Buffer.concat(chunks)));
    out.on('error', reject);
    PImage.encodePNGToStream(img, out).catch(reject);
  });
}

module.exports = { renderStudentCard, isRenderableName };
