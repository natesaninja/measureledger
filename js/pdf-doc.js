/** Small offline PDF writer. Standard fonts and JPEG images only. No network. */

const SIZES = {
  letter: [612, 792],
  a4: [595.28, 841.89],
};

export function pageSize(name) {
  return SIZES[name] || SIZES.letter;
}

/** WinAnsi literal. Characters outside Latin-1 become a question mark. */
export function pdfLiteral(value) {
  let out = '';
  for (const ch of String(value ?? '')) {
    const c = ch.codePointAt(0);
    if (c === 40 || c === 41 || c === 92) out += '\\' + ch;
    else if (c === 10) out += '\\n';
    else if (c === 13) out += '\\r';
    else if (c >= 32 && c < 127) out += ch;
    else if (c <= 255) out += '\\' + c.toString(8).padStart(3, '0');
    else out += '?';
  }
  return out;
}

/** Width and component count from a JPEG SOF marker. */
export function jpegInfo(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u.length < 4 || u[0] !== 0xff || u[1] !== 0xd8) throw new Error('Not a JPEG');
  let i = 2;
  const sof = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  while (i + 9 < u.length) {
    if (u[i] !== 0xff) { i++; continue; }
    const marker = u[i + 1];
    if (marker === 0xd8) { i += 2; continue; }
    if (marker === 0xd9) break;
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const len = (u[i + 2] << 8) | u[i + 3];
    if (sof.has(marker)) {
      return { width: (u[i + 7] << 8) | u[i + 8], height: (u[i + 5] << 8) | u[i + 6], components: u[i + 9] };
    }
    i += 2 + len;
  }
  throw new Error('JPEG size not found');
}

const num = n => (Math.round(n * 100) / 100).toFixed(2);

export class PdfDoc {
  constructor(sizeName = 'letter') {
    const [w, h] = pageSize(sizeName);
    this.w = w;
    this.h = h;
    this.sizeName = SIZES[sizeName] ? sizeName : 'letter';
    this.margin = 48;
    this.pages = [];
    this.newPage();
  }

  newPage() {
    this.cur = { ops: [], images: [] };
    this.pages.push(this.cur);
    this.y = this.h - this.margin;
    return this;
  }

  /** Start a new page when the next block would pass the bottom margin. */
  need(height) {
    if (this.y - height < this.margin && this.y < this.h - this.margin - 1) this.newPage();
    return this;
  }

  gap(n) { this.y -= n; return this; }

  text(value, size = 11, { bold = false, x, color = '0 0 0' } = {}) {
    this.need(size + 3);
    const font = bold ? 'F2' : 'F1';
    const at = x == null ? this.margin : x;
    this.cur.ops.push(`BT /${font} ${size} Tf ${color} rg ${num(at)} ${num(this.y)} Td (${pdfLiteral(value)}) Tj ET`);
    this.y -= size + 4;
    return this;
  }

  /** Wrap on spaces. Long words are split so a line cannot run past the margin. */
  paragraph(value, size = 11, { bold = false } = {}) {
    const width = this.w - this.margin * 2;
    const max = Math.max(8, Math.floor(width / (size * 0.5)));
    for (const block of String(value ?? '').split('\n')) {
      const words = block.split(/\s+/).filter(Boolean);
      if (!words.length) { this.gap(size * 0.4); continue; }
      let line = '';
      for (const word of words) {
        const piece = word.length > max ? word.slice(0, max) : word;
        const next = line ? `${line} ${piece}` : piece;
        if (next.length > max && line) { this.text(line, size, { bold }); line = piece; }
        else line = next;
      }
      if (line) this.text(line, size, { bold });
    }
    return this;
  }

  rule() {
    this.need(8);
    this.cur.ops.push(`0.75 w 0.7 0.7 0.7 RG ${num(this.margin)} ${num(this.y)} m ${num(this.w - this.margin)} ${num(this.y)} l S`);
    this.y -= 8;
    return this;
  }

  line(x1, y1, x2, y2, width = 1.25, dashed = false) {
    const dash = dashed ? '[4 3] 0 d ' : '';
    const reset = dashed ? ' [] 0 d' : '';
    this.cur.ops.push(`${dash}${width} w 0 0 0 RG ${num(x1)} ${num(y1)} m ${num(x2)} ${num(y2)} l S${reset}`);
    return this;
  }

  fill(x, y, w, h, color = '0.24 0.81 0.53') {
    this.cur.ops.push(`${color} rg ${num(x)} ${num(y)} ${num(w)} ${num(h)} re f`);
    return this;
  }

  /**
   * Place a JPEG. `box` is { x, y, w, h } in PDF points, y at the bottom.
   * Returns the fitted height.
   */
  image(jpeg, box) {
    const info = jpegInfo(jpeg);
    const data = jpeg instanceof Uint8Array ? jpeg : new Uint8Array(jpeg);
    const name = `Im${this.cur.images.length + 1}`;
    this.cur.images.push({ name, data, ...info });
    const scale = Math.min(box.w / info.width, box.h / info.height);
    const w = info.width * scale;
    const h = info.height * scale;
    const x = box.x + (box.w - w) / 2;
    this.cur.ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(box.y)} cm /${name} Do Q`);
    return h;
  }

  bytes() {
    const parts = [];
    let pos = 0;
    const writeStr = s => { const b = new TextEncoder().encode(s); parts.push(b); pos += b.length; };
    const writeBytes = b => { parts.push(b); pos += b.length; };
    writeStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

    const offsets = [0];
    const objects = this._buildObjects();
    for (const obj of objects) {
      offsets.push(pos);
      if (typeof obj === 'string') writeStr(obj);
      else { writeStr(obj.head); writeBytes(obj.body); writeStr(obj.tail); }
    }
    const xrefAt = pos;
    let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i++) xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    writeStr(xref);
    writeStr(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);
    const out = new Uint8Array(pos);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }

  _buildObjects() {
    const objs = [];
    const idOf = () => objs.length + 1;
    const catalogId = idOf(); objs.push('');
    const pagesId = idOf(); objs.push('');
    const font1 = idOf(); objs.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`);
    const font2 = idOf(); objs.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>`);
    const pageIds = [];
    for (const page of this.pages) {
      const stream = page.ops.join('\n');
      const streamBytes = new TextEncoder().encode(stream);
      const contentId = idOf();
      objs.push({ head: `<< /Length ${streamBytes.length} >>\nstream\n`, body: streamBytes, tail: `\nendstream` });
      const imageRefs = [];
      for (const img of page.images) {
        const imageId = idOf();
        const cs = img.components === 1 ? '/DeviceGray' : img.components === 4 ? '/DeviceCMYK' : '/DeviceRGB';
        objs.push({
          head: `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.data.length} >>\nstream\n`,
          body: img.data,
          tail: `\nendstream`,
        });
        imageRefs.push(`/${img.name} ${imageId} 0 R`);
      }
      const pageId = idOf();
      pageIds.push(pageId);
      const xobj = imageRefs.length ? ` /XObject << ${imageRefs.join(' ')} >>` : '';
      objs.push(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${num(this.w)} ${num(this.h)}] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${font1} 0 R /F2 ${font2} 0 R >>${xobj} >> >>`);
    }
    objs[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objs[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
    return objs.map((body, i) => {
      const n = i + 1;
      if (typeof body === 'string') return `${n} 0 obj\n${body}\nendobj\n`;
      return { head: `${n} 0 obj\n${body.head}`, body: body.body, tail: `${body.tail}\nendobj\n` };
    });
  }
}

export function pdfPageCount(bytes) {
  const text = new TextDecoder('latin1').decode(bytes);
  return (text.match(/\/Type \/Page(?!s)/g) || []).length;
}
