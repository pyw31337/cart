// scripts/lib/png-line-chart.mjs — 의존성 없는 순수 Node PNG 꺾은선 그래프 생성기
// 네이버 메일은 <svg> 와 data: URI 를 차단하므로, MIME CID 인라인 PNG 첨부로 렌더링한다.
import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter: None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function hexToRgb(hex) {
  const h = String(hex || '#2F6B00').replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function createCanvas(w, h, bgHex = '#FAFBF7') {
  const buf = Buffer.alloc(w * h * 4);
  const [br, bg, bb] = hexToRgb(bgHex);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = br;
    buf[i * 4 + 1] = bg;
    buf[i * 4 + 2] = bb;
    buf[i * 4 + 3] = 255;
  }
  function blend(x, y, r, g, b, a) {
    if (x < 0 || y < 0 || x >= w || y >= h || a <= 0) return;
    const idx = (y * w + x) * 4;
    const alpha = Math.min(1, Math.max(0, a));
    const inv = 1 - alpha;
    buf[idx] = Math.round(r * alpha + buf[idx] * inv);
    buf[idx + 1] = Math.round(g * alpha + buf[idx + 1] * inv);
    buf[idx + 2] = Math.round(b * alpha + buf[idx + 2] * inv);
    buf[idx + 3] = 255;
  }
  function hline(x0, x1, y, rgb, alpha = 1, dash = 0) {
    const yy = Math.round(y);
    for (let x = Math.max(0, Math.round(x0)); x <= Math.min(w - 1, Math.round(x1)); x++) {
      if (dash > 0 && Math.floor((x - x0) / dash) % 2 === 1) continue;
      blend(x, yy, rgb[0], rgb[1], rgb[2], alpha);
    }
  }
  function fillCircle(cx, cy, radius, rgb, alpha = 1) {
    const x0 = Math.max(0, Math.floor(cx - radius - 1.5));
    const x1 = Math.min(w - 1, Math.ceil(cx + radius + 1.5));
    const y0 = Math.max(0, Math.floor(cy - radius - 1.5));
    const y1 = Math.min(h - 1, Math.ceil(cy + radius + 1.5));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x - cx, y - cy);
        const cov = Math.max(0, Math.min(1, radius + 0.6 - d));
        if (cov > 0) blend(x, y, rgb[0], rgb[1], rgb[2], alpha * cov);
      }
    }
  }
  function drawSegment(x0, y0, x1, y1, thickness, rgb, alpha = 1) {
    const half = thickness / 2;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1) - half - 2));
    const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + half + 2));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1) - half - 2));
    const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + half + 2));
    const dx = x1 - x0, dy = y1 - y0;
    const lenSq = dx * dx + dy * dy;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        let t = lenSq > 0 ? ((x - x0) * dx + (y - y0) * dy) / lenSq : 0;
        t = Math.max(0, Math.min(1, t));
        const px = x0 + t * dx, py = y0 + t * dy;
        const d = Math.hypot(x - px, y - py);
        const cov = Math.max(0, Math.min(1, half + 0.7 - d));
        if (cov > 0) blend(x, y, rgb[0], rgb[1], rgb[2], alpha * cov);
      }
    }
  }
  return { buf, blend, hline, fillCircle, drawSegment };
}

/**
 * 2x 레티나 꺾은선 그래프 PNG 버퍼 생성
 * @param {Array<{p:number}|{price:number}|number>} points
 * @param {{width?:number, height?:number, scale?:number, bg?:string}} opts
 * @returns {Buffer}
 */
export function renderLineChartPng(points, opts = {}) {
  const logicalW = opts.width || 228;
  const logicalH = opts.height || 58;
  const scale = opts.scale || 2;
  const W = logicalW * scale;
  const H = logicalH * scale;
  const bg = opts.bg || '#FAFBF7';

  const vals = (points || [])
    .map((x) => (typeof x === 'number' ? x : Number(x && (x.p ?? x.price))))
    .filter((v) => Number.isFinite(v) && v > 0);

  const canvas = createCanvas(W, H, bg);
  const padL = 10 * scale;
  const padR = 10 * scale;
  const padT = 9 * scale;
  const padB = 9 * scale;
  const iw = W - padL - padR;
  const ih = H - padT - padB;

  // Subtle horizontal gridlines (top, mid, bottom)
  const gridRgb = hexToRgb('#E4E8DD');
  canvas.hline(padL, W - padR, padT, gridRgb, 0.75);
  canvas.hline(padL, W - padR, padT + ih / 2, gridRgb, 0.9, 4 * scale);
  canvas.hline(padL, W - padR, padT + ih, gridRgb, 0.95);

  if (!vals.length) {
    return encodePng(W, H, canvas.buf);
  }

  const series = vals.length === 1 ? [vals[0], vals[0]] : vals.slice(-16);
  const lo = Math.min(...series);
  const hi = Math.max(...series);
  const flat = hi === lo;
  const first = series[0];
  const last = series[series.length - 1];
  const strokeHex = last < first ? '#2F6B00' : last > first ? '#B3261E' : '#52606D';
  const strokeRgb = hexToRgb(strokeHex);
  const whiteRgb = [255, 255, 255];

  const span = flat ? 1 : (hi - lo);
  const yLo = flat ? lo - 1 : lo - span * 0.1;
  const yHi = flat ? hi + 1 : hi + span * 0.1;

  const coords = series.map((v, i) => {
    const x = padL + (i / (series.length - 1)) * iw;
    const y = flat ? (padT + ih * 0.5) : (padT + ih - ((v - yLo) / (yHi - yLo)) * ih);
    return [x, y];
  });

  // Soft vertical area fill under polyline
  const baseY = padT + ih;
  for (let i = 0; i < coords.length - 1; i++) {
    const [x0, y0] = coords[i];
    const [x1, y1] = coords[i + 1];
    const sx0 = Math.max(0, Math.round(x0));
    const sx1 = Math.min(W - 1, Math.round(x1));
    const dx = Math.max(1, x1 - x0);
    for (let x = sx0; x <= sx1; x++) {
      const t = Math.max(0, Math.min(1, (x - x0) / dx));
      const topY = y0 + (y1 - y0) * t;
      const yStart = Math.max(0, Math.ceil(topY));
      const yEnd = Math.min(H - 1, Math.floor(baseY));
      const colH = Math.max(1, baseY - topY);
      for (let y = yStart; y <= yEnd; y++) {
        const prog = (y - topY) / colH;
        const a = 0.18 * (1 - prog) + 0.02 * prog;
        canvas.blend(x, y, strokeRgb[0], strokeRgb[1], strokeRgb[2], a);
      }
    }
  }

  // Crisp anti-aliased polyline
  const lineW = 2.3 * scale;
  for (let i = 0; i < coords.length - 1; i++) {
    canvas.drawSegment(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1], lineW, strokeRgb, 1);
  }

  // Data dots (intermediate points if <= 10, start & end always)
  if (coords.length <= 10) {
    for (let i = 0; i < coords.length - 1; i++) {
      canvas.fillCircle(coords[i][0], coords[i][1], 3.1 * scale, strokeRgb, 1);
      canvas.fillCircle(coords[i][0], coords[i][1], 1.7 * scale, whiteRgb, 1);
    }
  } else {
    canvas.fillCircle(coords[0][0], coords[0][1], 3.0 * scale, strokeRgb, 1);
    canvas.fillCircle(coords[0][0], coords[0][1], 1.6 * scale, whiteRgb, 1);
  }

  // Highlight latest point with crisp white halo
  const end = coords[coords.length - 1];
  canvas.fillCircle(end[0], end[1], 5.0 * scale, whiteRgb, 1);
  canvas.fillCircle(end[0], end[1], 3.6 * scale, strokeRgb, 1);

  return encodePng(W, H, canvas.buf);
}
