import { strToU8, zipSync } from 'fflate'
import type { Worksheet, WorksheetField } from './content.ts'

// A Word file (.docx, right to left) from a task's worksheet: the title, the questions, and a box to write in under
// each one. Tasks that came without Yarin's own Word file (the personal-route tasks) get one like this.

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

function answerSpace(field: WorksheetField): string {
  const rows = Math.max(1, Math.min(30, field.rows || 0))
  switch (field.type) {
    case 'long':
      return table([['']], false, 1700)
    case 'short':
    case 'number':
      return table([['']], false, 480)
    case 'list':
      return table(Array.from({ length: field.rows ? rows : 5 }, (_, i) => [`${i + 1}.`, '']), false, 420)
    case 'table': {
      const columns = field.columns.length ? field.columns : ['', '']
      return table([columns, ...Array.from({ length: field.rows ? rows : 5 }, () => columns.map(() => ''))], true, 480)
    }
    case 'choice':
    case 'checklist':
      return field.options.map((o) => para(run(`☐  ${o}`), { after: 60 })).join('') + para('', { after: 120 })
    default:
      return table([['']], false, 600)
  }
}

export function worksheetDocx(title: string, worksheet: Worksheet): Uint8Array {
  const parts: string[] = [
    para(run('סקיל אורגני · דף עבודה', { size: 10, color: '8A6A1F', bold: true }), { after: 60 }),
    para(run(title, { size: 18, bold: true }), { after: 160 }),
  ]
  if (worksheet.intro) parts.push(para(run(worksheet.intro, { size: 11, color: '384353' }), { after: 200 }))
  parts.push(para(run('ממלאים את הקובץ על העסק שלכם, שומרים, ומעלים אותו בשלב „ממלאים ומגישים” במשימה.', { size: 10, italic: true, color: '647285' }), { after: 240 }))
  for (const section of worksheet.sections) {
    parts.push(para(run(section.title, { size: 14, bold: true }), { before: 240, after: 80 }))
    if (section.description) parts.push(para(run(section.description, { size: 10, color: '647285' }), { after: 120 }))
    for (const field of section.fields) {
      parts.push(para(run(field.label, { bold: true }), { before: 120, after: 40 }))
      if (field.help) parts.push(para(run(field.help, { size: 9, italic: true, color: '647285' }), { after: 60 }))
      parts.push(answerSpace(field))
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
