// Writes small, real PDF files for tests: Helvetica text at given places. No library needed, and pdf.js reads them.

export interface PdfLine {
  text: string
  /** Points from the left edge. */
  x?: number
  /** Points from the top edge. */
  top: number
  size?: number
}

const WIDTH = 595
const HEIGHT = 842

const escapeText = (text: string): string => text.replace(/[\\()]/g, (ch) => `\\${ch}`)

export function buildPdf(pages: readonly (readonly PdfLine[])[]): Buffer {
  const fontId = 3
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    ...pages.flatMap((lines, i) => {
      const content = lines
        .map((l) => `BT /F1 ${l.size ?? 11} Tf 1 0 0 1 ${l.x ?? 72} ${HEIGHT - l.top} Tm (${escapeText(l.text)}) Tj ET`)
        .join('\n')
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${WIDTH} ${HEIGHT}] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
        `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
      ]
    }),
  ]
  let body = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const at = Buffer.byteLength(body, 'latin1')
    body += `${i + 1} 0 obj\n${object}\nendobj\n`
    return at
  })
  const xref = Buffer.byteLength(body, 'latin1')
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  body += offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body, 'latin1')
}

/** Lines laid out down the page, `gap` points apart; an empty string leaves a paragraph space. */
export function textPage(lines: readonly string[], opts: { header?: string; footer?: string; start?: number } = {}): PdfLine[] {
  const placed: PdfLine[] = []
  let top = opts.start ?? 100
  for (const text of lines) {
    if (text === '') {
      top += 14
      continue
    }
    placed.push({ text, top })
    top += 14
  }
  if (opts.header) placed.unshift({ text: opts.header, top: 36 })
  if (opts.footer) placed.push({ text: opts.footer, top: 815 })
  return placed
}
