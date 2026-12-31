import type { JSONContent } from '@tiptap/vue-3'
import { equationTex, isEquation } from './equation.ts'
import { isTable, isTableStyle, tableStyleOf, type TableStyle } from './table.ts'

export const kinds = ['equation', 'inlineEquation', 'figure', 'dataTable'] as const
export type ElementKind = typeof kinds[number]
export type InsertKind = Exclude<ElementKind, 'inlineEquation'>
export type PaperElement = JSONContent & { type: ElementKind; attrs: Record<string, any> }
export const names = { equation: '公式', inlineEquation: '行内公式', figure: '图片', dataTable: '表格' }
export const exampleAsset = 'attention-example.png'
export const maxFigures = 24
export const maxAssetSize = 4 * 1024 * 1024
export const maxImagesSize = 16 * 1024 * 1024

export function isElementId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)
}
export function elementKey(kind: InsertKind, id: string) {
  if (!isElementId(id)) throw Error('无效的交叉引用编号')
  return ({ figure: 'pmfig-', dataTable: 'pmtab-', equation: 'pmeq-' })[kind] + id
}

export function isAsset(id: unknown): id is string {
  return typeof id === 'string' && (id === exampleAsset || /^[a-f0-9]{32}\.(png|jpg)$/.test(id))
}
export function isElement(node: JSONContent): node is PaperElement {
  const a = node?.attrs
  if (!a || node.content?.length || node.text != null || (a.uid != null && !isElementId(a.uid))) return false
  if (node.type === 'equation' || node.type === 'inlineEquation') return isEquation(a.value)
  if (typeof a.caption !== 'string' || a.caption.length > 500) return false
  if (node.type === 'figure') return isAsset(a.asset) && Number.isInteger(a.width) && a.width >= 10 && a.width <= 100
  if (a.style != null && !isTableStyle(a.style)) return false
  return node.type === 'dataTable' && isTable(a.cells)
}
export function assetsOf(doc: JSONContent): string[] {
  return (doc.content ?? []).filter(n => n.type === 'figure').map(n => {
    if (!isElement(n)) throw Error('图片记录无效，请重新选图')
    return n.attrs.asset as string
  })
}
export function assetName(id: string, index: number) {
  if (!isAsset(id)) throw Error('论文插图无效')
  return 'pm-image-' + index + (id.endsWith('.jpg') ? '.jpg' : '.png')
}

export function elementTex(node: JSONContent, figure: number, escape: (s: string) => string) {
  if (!isElement(node)) throw Error('公式或图表内容不完整，请检查后再导出')
  const a = node.attrs
  const label = node.type !== 'inlineEquation' && a.uid ? '\\label{' + elementKey(node.type, a.uid) + '}\n' : ''
  switch (node.type) {
    case 'inlineEquation': return '\\(' + equationTex(a.value) + '\\)'
    case 'equation': return '\\begin{equation}\n' + label + equationTex(a.value) + '\n\\end{equation}'
    case 'figure': return [
      '\\begin{figure}[htbp]', '\\centering',
      '\\includegraphics[width=' + (a.width / 100).toFixed(2) + '\\linewidth]{' + assetName(a.asset, figure) + '}',
      '\\caption{' + escape(a.caption) + '}', label + '\\end{figure}',
    ].join('\n')
    case 'dataTable': {
      const cells = a.cells as string[][]
      const cols = cells[0].length
      const style: TableStyle = tableStyleOf(a.style)
      const spec = ('p{\\dimexpr\\linewidth/' + cols + '-2\\tabcolsep\\relax}').repeat(cols)
      const rows = cells.map((row, i) => row.map(cell =>
        i || !style.headerBold ? escape(cell) : '\\textbf{' + escape(cell) + '}').join(' & ') + ' \\\\')
      const pt = (value: number) => value.toFixed(2) + 'pt'
      // booktabs rules take no width argument. Put the user's weights in
      // \heavyrulewidth / \lightrulewidth (or \arrayrulewidth) inside the
      // table group so \toprule, \midrule and \bottomrule honour them.
      // grid/rule use \hline; a zero inner weight omits the separator.
      const hline = (weight: number) => weight > 0
        ? '\\hline\\noalign{\\hrule height ' + pt(weight) + '}' : ''
      const lines = style.lines === 'three'
        ? {
            setup: ['\\setlength{\\heavyrulewidth}{' + pt(style.outer) + '}',
              '\\setlength{\\lightrulewidth}{' + pt(style.inner) + '}'],
            top: '\\toprule',
            head: style.inner > 0 ? '\\midrule' : '',
            between: '',
            bottom: '\\bottomrule',
          }
        : {
            setup: [],
            top: hline(style.outer),
            head: hline(style.inner),
            between: hline(style.inner),
            bottom: hline(style.outer),
          }
      const between = lines.between ? '\n' + lines.between + '\n' : '\n'
      const body = rows.slice(1).join(between)
      return [
        '\\begin{table}[htbp]', '\\centering', '\\caption{' + escape(a.caption) + '}', label + '\\small',
        ...lines.setup,
        '\\begin{tabular}{' + spec + '}',
        lines.top, rows[0], lines.head, body, lines.bottom,
        '\\end{tabular}', '\\end{table}',
      ].filter(line => line !== '').join('\n')
    }
  }
}

const mdText = (s: string) => s.replace(/([\\|*\[\]_<>\x60])/g, '\\$1').replace(/[\r\n]/g, ' ')
export function elementMarkdown(node: PaperElement, figure: number, label = '') {
  const a = node.attrs
  const caption = [label, mdText(a.caption ?? '')].filter(Boolean).join('. ')
  switch (node.type) {
    case 'inlineEquation': return '$' + equationTex(a.value) + '$'
    case 'equation': return '$$\n' + equationTex(a.value) + (label ? '\\tag{' + label.slice(1,-1) + '}' : '') + '\n$$'
    case 'figure': return '![' + caption + '](' + assetName(a.asset, figure) + ')' + (label ? '\n\n' + caption : '')
    case 'dataTable': {
      const rows = (a.cells as string[][]).map(row => '| ' + row.map(mdText).join(' | ') + ' |')
      rows.splice(1, 0, '|' + ' --- |'.repeat(a.cells[0].length))
      return (caption ? caption + '\n\n' : '') + rows.join('\n')
    }
  }
}
