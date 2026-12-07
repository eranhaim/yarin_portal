import type { Response } from 'express'
import { strToU8, zipSync } from 'fflate'
import { attachmentHeader } from '../storage.ts'
import type { Worksheet, WorksheetAnswers, WorksheetField } from './content.ts'

// A Word file (.docx, right to left) from a task's worksheet: the title, the questions, and under each one the
// customer's answer (the export of the in-portal document, PDF tasks 29 and 37) or an empty box to write in.

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const FONT = '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>'

function run(text: string, options: { bold?: boolean; size?: number; color?: string; italic?: boolean } = {}): string {
  const size = (options.size ?? 11) * 2
  const props = [FONT, options.bold ? '<w:b/><w:bCs/>' : '', options.italic ? '<w:i/><w:iCs/>' : '', options.color ? `<w:color w:val="${options.color}"/>` : '', `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`, '<w:rtl/>'].join('')
  return `<w:r><w:rPr>${props}</w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r>`
}

function para(content: string, options: { after?: number; before?: number } = {}): string {
  return `<w:p><w:pPr><w:bidi/><w:spacing w:before="${options.before ?? 0}" w:after="${options.after ?? 120}"/></w:pPr>${content}</w:p>`
}

const BORDER = '<w:top w:val="single" w:sz="6" w:color="B7C2CF"/><w:left w:val="single" w:sz="6" w:color="B7C2CF"/><w:bottom w:val="single" w:sz="6" w:color="B7C2CF"/><w:right w:val="single" w:sz="6" w:color="B7C2CF"/><w:insideH w:val="single" w:sz="4" w:color="B7C2CF"/><w:insideV w:val="single" w:sz="4" w:color="B7C2CF"/>'

/** A table, right to left. The first row may be a header. */
function table(rows: string[][], header: boolean, minHeight = 420): string {
  const cols = Math.max(1, ...rows.map((r) => r.length))
  const width = Math.floor(9600 / cols)
  const grid = Array.from({ length: cols }, () => `<w:gridCol w:w="${width}"/>`).join('')
  const body = rows
    .map((cells, i) => {
      const head = header && i === 0
      const tds = Array.from({ length: cols }, (_, j) => {
        const text = cells[j] ?? ''
        const shade = head ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF2F6"/>' : ''
        return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${shade}</w:tcPr>${para(text ? run(text, { bold: head, size: 10 }) : '', { after: 0 })}</w:tc>`
      }).join('')
      return `<w:tr><w:trPr><w:trHeight w:val="${head ? 300 : minHeight}"/></w:trPr>${tds}</w:tr>`
    })
    .join('')
  return `<w:tbl><w:tblPr><w:bidiVisual/><w:tblW w:w="9600" w:type="dxa"/><w:tblBorders>${BORDER}</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl>${para('', { after: 160 })}`
}

/** A text box with the answer, one paragraph per line. */
function box(text: string, minHeight: number): string {
  const lines = text.split(/\r?\n/)
  const width = 9600
  const content = lines.map((line) => para(line ? run(line) : '', { after: 40 })).join('')
  return `<w:tbl><w:tblPr><w:bidiVisual/><w:tblW w:w="${width}" w:type="dxa"/><w:tblBorders>${BORDER}</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="${width}"/></w:tblGrid><w:tr><w:trPr><w:trHeight w:val="${text ? 300 : minHeight}"/></w:trPr><w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${content}</w:tc></w:tr></w:tbl>${para('', { after: 160 })}`
}

const asText = (value: WorksheetAnswers[string] | undefined) => (value == null || Array.isArray(value) ? '' : String(value))
const asRows = (value: WorksheetAnswers[string] | undefined): unknown[] => (Array.isArray(value) ? value : [])

function answerSpace(field: WorksheetField, value: WorksheetAnswers[string] | undefined): string {
  const rows = Math.max(1, Math.min(30, field.rows || 0))
  switch (field.type) {
    case 'long':
      return box(asText(value), 1700)
    case 'short':
    case 'number':
      return box(asText(value), 480)
    case 'list': {
      const items = asRows(value).map((v) => String(v ?? ''))
      const count = Math.max(items.length, field.rows ? rows : 5)
      return table(Array.from({ length: count }, (_, i) => [`${i + 1}.`, items[i] ?? '']), false, 420)
    }
    case 'table': {
      const columns = field.columns.length ? field.columns : ['', '']
      const filled = asRows(value).map((row) => (Array.isArray(row) ? row.map((c) => String(c ?? '')) : []))
      const count = Math.max(filled.length, field.rows ? rows : 5)
      return table([columns, ...Array.from({ length: count }, (_, i) => columns.map((_, j) => filled[i]?.[j] ?? ''))], true, 480)
    }
    case 'choice':
    case 'checklist': {
      const picked = new Set(Array.isArray(value) ? value.map(String) : value == null ? [] : [String(value)])
      return field.options.map((o) => para(run(`${picked.has(o) ? '☒' : '☐'}  ${o}`), { after: 60 })).join('') + para('', { after: 120 })
    }
    default:
      return box(asText(value), 600)
  }
}

/** The document. With `answers`, the customer's answers fill the boxes (an export); without, the boxes are empty. */
export function worksheetDocx(title: string, worksheet: Worksheet, options: { answers?: WorksheetAnswers; byline?: string } = {}): Uint8Array {
  const answers = options.answers ?? {}
  const parts: string[] = [
    para(run('סקיל אורגני · מסמך עבודה', { size: 10, color: '8A6A1F', bold: true }), { after: 60 }),
    para(run(title, { size: 18, bold: true }), { after: 160 }),
  ]
  if (options.byline) parts.push(para(run(options.byline, { size: 10, color: '647285' }), { after: 160 }))
  if (worksheet.intro) parts.push(para(run(worksheet.intro, { size: 11, color: '384353' }), { after: 200 }))
  if (!options.answers) parts.push(para(run('ממלאים את הקובץ על העסק שלכם, שומרים, ומעלים אותו בשלב „ממלאים ומגישים” במשימה.', { size: 10, italic: true, color: '647285' }), { after: 240 }))
  for (const section of worksheet.sections) {
    parts.push(para(run(section.title, { size: 14, bold: true }), { before: 240, after: 80 }))
    if (section.description) parts.push(para(run(section.description, { size: 10, color: '647285' }), { after: 120 }))
    for (const field of section.fields) {
      parts.push(para(run(field.label, { bold: true }), { before: 120, after: 40 }))
      if (field.help) parts.push(para(run(field.help, { size: 9, italic: true, color: '647285' }), { after: 60 }))
      parts.push(answerSpace(field, answers[field.id]))
    }
  }
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${parts.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/><w:bidi/></w:sectPr></w:body></w:document>`
  return zipSync({
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    'word/document.xml': strToU8(document),
  })
}

export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

/** Sends a Word file as a download, named after the task. */
export function sendDocx(res: Response, title: string, file: Uint8Array): void {
  const name = `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'מסמך עבודה'}.docx`
  res.set({ 'Content-Type': DOCX_TYPE, 'Content-Disposition': attachmentHeader(name), 'Cache-Control': 'no-store' })
  res.send(Buffer.from(file))
}
