// Flat, serialisable layout tokens shared by the editor, the instant preview,
// the layout workbench and (for a safe subset) the LaTeX export.
// Values are keyed by dotted paths such as "body.fontSize" so a draft only
// stores the properties the user changed; everything else comes from the
// selected built-in template defaults.
export type LayoutValue = number | string | boolean
export type LayoutTokens = Record<string, LayoutValue>

export interface LayoutField {
  key: string
  group: string
  label: string
  type: 'number' | 'select' | 'text' | 'toggle'
  min?: number
  max?: number
  step?: number
  unit?: string
  options?: { value: string; label: string }[]
}

const alignOptions = [
  { value: 'left', label: '左对齐' },
  { value: 'center', label: '居中' },
  { value: 'justify', label: '两端对齐' },
]
const fontOptions = [
  { value: '"Times New Roman", "Songti SC", "STSong", "SimSun", serif', label: 'Times New Roman / 宋体' },
  { value: 'Georgia, "Songti SC", "STSong", "SimSun", serif', label: 'Georgia / 宋体' },
  { value: '"Palatino Linotype", "Songti SC", "STSong", "SimSun", serif', label: 'Palatino / 宋体' },
  { value: '"Arial", "Microsoft YaHei", sans-serif', label: 'Arial / 雅黑' },
]

const headingFields = (level: number, group: string): LayoutField[] => [
  { key: `h${level}.fontSize`, group, label: `H${level} 字号`, type: 'number', min: 6, max: 40, step: 0.5, unit: 'pt' },
  { key: `h${level}.fontWeight`, group, label: `H${level} 字重`, type: 'number', min: 300, max: 900, step: 100, unit: '' },
  { key: `h${level}.italic`, group, label: `H${level} 斜体`, type: 'toggle' },
  { key: `h${level}.marginTop`, group, label: `H${level} 段前`, type: 'number', min: 0, max: 60, step: 0.5, unit: 'pt' },
  { key: `h${level}.marginBottom`, group, label: `H${level} 段后`, type: 'number', min: 0, max: 60, step: 0.5, unit: 'pt' },
  { key: `h${level}.align`, group, label: `H${level} 对齐`, type: 'select', options: alignOptions },
]

export const LAYOUT_FIELDS: LayoutField[] = [
  { key: 'page.marginTop', group: '页面', label: '上边距', type: 'number', min: 0, max: 120, step: 1, unit: 'pt' },
  { key: 'page.marginBottom', group: '页面', label: '下边距', type: 'number', min: 0, max: 120, step: 1, unit: 'pt' },
  { key: 'page.marginLeft', group: '页面', label: '左边距', type: 'number', min: 0, max: 120, step: 1, unit: 'pt' },
  { key: 'page.marginRight', group: '页面', label: '右边距', type: 'number', min: 0, max: 120, step: 1, unit: 'pt' },
  { key: 'page.columnGap', group: '页面', label: '双栏栏距', type: 'number', min: 0, max: 60, step: 1, unit: 'pt' },
  { key: 'body.fontFamily', group: '正文', label: '正文字体', type: 'select', options: fontOptions },
  { key: 'body.fontSize', group: '正文', label: '正文字号', type: 'number', min: 6, max: 24, step: 0.5, unit: 'pt' },
  { key: 'body.lineHeight', group: '正文', label: '行距', type: 'number', min: 1, max: 3, step: 0.05, unit: '倍' },
  { key: 'body.paragraphSpacing', group: '正文', label: '段间距', type: 'number', min: 0, max: 36, step: 0.5, unit: 'pt' },
  { key: 'body.firstLineIndent', group: '正文', label: '首行缩进', type: 'number', min: 0, max: 48, step: 0.5, unit: 'pt' },
  { key: 'body.align', group: '正文', label: '正文对齐', type: 'select', options: alignOptions },
  { key: 'title.fontSize', group: '题名与作者', label: '题目字号', type: 'number', min: 10, max: 48, step: 0.5, unit: 'pt' },
  { key: 'title.fontWeight', group: '题名与作者', label: '题目字重', type: 'number', min: 300, max: 900, step: 100, unit: '' },
  { key: 'title.italic', group: '题名与作者', label: '题目斜体', type: 'toggle' },
  { key: 'title.align', group: '题名与作者', label: '题目对齐', type: 'select', options: alignOptions },
  { key: 'title.marginBottom', group: '题名与作者', label: '题目段后', type: 'number', min: 0, max: 60, step: 1, unit: 'pt' },
  { key: 'author.fontSize', group: '题名与作者', label: '作者字号', type: 'number', min: 6, max: 24, step: 0.5, unit: 'pt' },
  { key: 'author.align', group: '题名与作者', label: '作者对齐', type: 'select', options: alignOptions },
  { key: 'author.italic', group: '题名与作者', label: '作者斜体', type: 'toggle' },
  { key: 'author.marginBottom', group: '题名与作者', label: '作者段后', type: 'number', min: 0, max: 60, step: 1, unit: 'pt' },
  { key: 'abstract.fontSize', group: '摘要与关键词', label: '摘要字号', type: 'number', min: 6, max: 20, step: 0.5, unit: 'pt' },
  { key: 'abstract.lineHeight', group: '摘要与关键词', label: '摘要行距', type: 'number', min: 1, max: 3, step: 0.05, unit: '倍' },
  { key: 'abstract.marginBottom', group: '摘要与关键词', label: '摘要段后', type: 'number', min: 0, max: 60, step: 1, unit: 'pt' },
  ...headingFields(1, '章节标题'),
  ...headingFields(2, '章节标题'),
  ...headingFields(3, '章节标题'),
  ...headingFields(4, '章节标题'),
  ...headingFields(5, '章节标题'),
  ...headingFields(6, '章节标题'),
  { key: 'caption.fontSize', group: '图表与参考文献', label: '图表题注字号', type: 'number', min: 6, max: 20, step: 0.5, unit: 'pt' },
  { key: 'table.fontSize', group: '图表与参考文献', label: '表格字号', type: 'number', min: 6, max: 20, step: 0.5, unit: 'pt' },
  { key: 'refs.fontSize', group: '图表与参考文献', label: '参考文献字号', type: 'number', min: 6, max: 20, step: 0.5, unit: 'pt' },
  { key: 'refs.lineHeight', group: '图表与参考文献', label: '参考文献行距', type: 'number', min: 1, max: 3, step: 0.05, unit: '倍' },
]

export const LAYOUT_GROUPS = [...new Set(LAYOUT_FIELDS.map(field => field.group))]
const FIELDS_BY_KEY = new Map(LAYOUT_FIELDS.map(field => [field.key, field]))

const BASE: LayoutTokens = {
  'page.marginTop': 36, 'page.marginBottom': 45, 'page.marginLeft': 54, 'page.marginRight': 54, 'page.columnGap': 24,
  'body.fontFamily': fontOptions[0].value, 'body.fontSize': 12, 'body.lineHeight': 1.95,
  'body.paragraphSpacing': 6.5, 'body.firstLineIndent': 0, 'body.align': 'justify',
  'title.fontSize': 24, 'title.fontWeight': 700, 'title.italic': false, 'title.align': 'left', 'title.marginBottom': 12,
  'author.fontSize': 13, 'author.align': 'left', 'author.italic': false, 'author.marginBottom': 18,
  'abstract.fontSize': 11.5, 'abstract.lineHeight': 1.5, 'abstract.marginBottom': 18,
  'h1.fontSize': 18, 'h1.fontWeight': 700, 'h1.italic': false, 'h1.marginTop': 15, 'h1.marginBottom': 4.2, 'h1.align': 'left',
  'h2.fontSize': 15.2, 'h2.fontWeight': 700, 'h2.italic': false, 'h2.marginTop': 15, 'h2.marginBottom': 4.2, 'h2.align': 'left',
  'h3.fontSize': 13.4, 'h3.fontWeight': 700, 'h3.italic': false, 'h3.marginTop': 13.2, 'h3.marginBottom': 4.2, 'h3.align': 'left',
  'h4.fontSize': 12, 'h4.fontWeight': 700, 'h4.italic': false, 'h4.marginTop': 13.2, 'h4.marginBottom': 4.2, 'h4.align': 'left',
  'h5.fontSize': 11.4, 'h5.fontWeight': 700, 'h5.italic': false, 'h5.marginTop': 13.2, 'h5.marginBottom': 4.2, 'h5.align': 'left',
  'h6.fontSize': 10.8, 'h6.fontWeight': 700, 'h6.italic': true, 'h6.marginTop': 13.2, 'h6.marginBottom': 4.2, 'h6.align': 'left',
  'caption.fontSize': 10.8, 'table.fontSize': 10.8, 'refs.fontSize': 11.25, 'refs.lineHeight': 1.55,
}

// Built-in template characteristics that differ from the generic A4 baseline.
const TEMPLATE_OVERRIDES: Record<string, Partial<LayoutTokens>> = {
  review: { 'body.lineHeight': 2, 'body.align': 'left', 'title.align': 'center', 'author.align': 'center' },
  elsevier: { 'body.lineHeight': 1.7, 'title.align': 'center', 'author.align': 'center' },
  'elsevier-5p': { 'body.lineHeight': 1.53, 'body.fontSize': 11, 'title.align': 'center', 'author.align': 'center', 'h2.align': 'center' },
  'ieee-journal': { 'body.lineHeight': 1.53, 'body.fontSize': 11, 'title.align': 'center', 'author.align': 'center', 'h2.align': 'center' },
  ieee: { 'body.lineHeight': 1.53, 'body.fontSize': 11, 'title.align': 'center', 'author.align': 'center', 'h2.align': 'center' },
  acm: { 'body.lineHeight': 1.53, 'body.fontSize': 11, 'title.align': 'center', 'author.align': 'center', 'h2.align': 'left' },
  lncs: {
    'body.lineHeight': 1.55, 'body.paragraphSpacing': 0, 'body.firstLineIndent': 18,
    'page.marginLeft': 90, 'page.marginRight': 90, 'title.align': 'center', 'author.align': 'center',
  },
}

export function layoutDefaults(template: string): LayoutTokens {
  const overrides: Partial<LayoutTokens> = TEMPLATE_OVERRIDES[template] ?? {}
  const result: LayoutTokens = { ...BASE }
  for (const [key, value] of Object.entries(overrides)) if (value !== undefined) result[key] = value
  return result
}

export function isValidLayoutValue(field: LayoutField, value: unknown): value is LayoutValue {
  if (field.type === 'number') {
    return typeof value === 'number' && Number.isFinite(value)
      && value >= (field.min ?? -Infinity) && value <= (field.max ?? Infinity)
  }
  if (field.type === 'toggle') return typeof value === 'boolean'
  if (typeof value !== 'string' || value.length > 160) return false
  if (field.type === 'select') return !!field.options?.some(option => option.value === value)
  return true
}

// Keep only known keys with valid values from an untrusted draft record.
export function savedLayout(value: unknown): LayoutTokens {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: LayoutTokens = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const field = FIELDS_BY_KEY.get(key)
    if (field && isValidLayoutValue(field, item)) out[key] = item
  }
  return out
}

const px = (pt: number) => (pt * 4 / 3).toFixed(2) + 'px'
// InstantPaper lays out in container query units; 1 cqw = 8.8px at the 880px
// preview width. Converting keeps the same physical size at 100% zoom.
const cqw = (pt: number) => (pt * 4 / 3 / 8.8).toFixed(3) + 'cqw'

function cssVars(overrides: LayoutTokens, unit: (pt: number) => string) {
  const vars: Record<string, string> = {}
  const set = (key: string, name: string, transform: (v: LayoutValue) => string) => {
    const value = overrides[key]
    if (value !== undefined) vars[name] = transform(value)
  }
  const num = (key: string, name: string) => set(key, name, value => unit(value as number))
  const raw = (key: string, name: string) => set(key, name, value => String(value))
  const flag = (key: string, name: string, yes: string, no: string) => set(key, name, value => value ? yes : no)

  num('page.marginTop', '--pm-page-mt'); num('page.marginBottom', '--pm-page-mb')
  num('page.marginLeft', '--pm-page-ml'); num('page.marginRight', '--pm-page-mr')
  num('page.columnGap', '--pm-column-gap')
  raw('body.fontFamily', '--pm-body-font'); num('body.fontSize', '--pm-body-size')
  raw('body.lineHeight', '--pm-body-lh'); num('body.paragraphSpacing', '--pm-para-gap')
  num('body.firstLineIndent', '--pm-first-indent'); raw('body.align', '--pm-body-align')
  num('title.fontSize', '--pm-title-size'); raw('title.fontWeight', '--pm-title-weight')
  flag('title.italic', '--pm-title-style', 'italic', 'normal'); raw('title.align', '--pm-title-align')
  num('title.marginBottom', '--pm-title-mb')
  num('author.fontSize', '--pm-author-size'); raw('author.align', '--pm-author-align')
  flag('author.italic', '--pm-author-style', 'italic', 'normal'); num('author.marginBottom', '--pm-author-mb')
  num('abstract.fontSize', '--pm-abstract-size'); raw('abstract.lineHeight', '--pm-abstract-lh')
  num('abstract.marginBottom', '--pm-abstract-mb')
  for (let level = 1; level <= 6; level++) {
    num(`h${level}.fontSize`, `--pm-h${level}-size`); raw(`h${level}.fontWeight`, `--pm-h${level}-weight`)
    flag(`h${level}.italic`, `--pm-h${level}-style`, 'italic', 'normal')
    num(`h${level}.marginTop`, `--pm-h${level}-mt`); num(`h${level}.marginBottom`, `--pm-h${level}-mb`)
    raw(`h${level}.align`, `--pm-h${level}-align`)
  }
  num('caption.fontSize', '--pm-caption-size'); num('table.fontSize', '--pm-table-size')
  num('refs.fontSize', '--pm-ref-size'); raw('refs.lineHeight', '--pm-ref-lh')
  return vars
}

// CSS custom properties for the editor sheet (physical px units).
export function editorVars(overrides: LayoutTokens): Record<string, string> {
  return cssVars(overrides, px)
}

// CSS custom properties for the instant preview (container query units).
export function previewVars(overrides: LayoutTokens): Record<string, string> {
  return cssVars(overrides, cqw)
}

// Full token set actually in effect: template defaults plus user overrides.
export function effectiveLayout(template: string, overrides: LayoutTokens): LayoutTokens {
  return { ...layoutDefaults(template), ...savedLayout(overrides) }
}

// Only line spacing, paragraph spacing and first-line indent are safe to
// override in every bundled document class. Other fields stay editor/preview
// only and the workbench says so.
export function latexLayoutPreamble(overrides: LayoutTokens): string[] {
  const lines: string[] = []
  const number = (key: string) => {
    const value = overrides[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined
  }
  const lineHeight = number('body.lineHeight')
  if (lineHeight !== undefined) lines.push('\\linespread{' + lineHeight.toFixed(2) + '}')
  const indent = number('body.firstLineIndent')
  if (indent !== undefined) lines.push('\\setlength{\\parindent}{' + indent.toFixed(2) + 'pt}')
  const spacing = number('body.paragraphSpacing')
  if (spacing !== undefined) lines.push('\\setlength{\\parskip}{' + spacing.toFixed(2) + 'pt}')
  return lines
}

export interface LayoutPreset {
  id: string
  name: string
  base: string
  tokens: LayoutTokens
  createdAt: number
}

const PRESET_KEY = 'paper-maker.layout-presets.v1'

export function listLayoutPresets(): LayoutPreset[] {
  try {
    const raw = localStorage.getItem(PRESET_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is LayoutPreset =>
      item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.base === 'string'
      && typeof item.createdAt === 'number' && !!item.tokens && typeof item.tokens === 'object')
      .map(item => ({ ...item, tokens: savedLayout(item.tokens) }))
  } catch { return [] }
}

function writePresets(presets: LayoutPreset[]) {
  localStorage.setItem(PRESET_KEY, JSON.stringify(presets))
}

export function saveLayoutPreset(name: string, base: string, tokens: LayoutTokens): LayoutPreset {
  const trimmed = name.trim()
  if (!trimmed) throw Error('请填写模板名称')
  if (trimmed.length > 40) throw Error('模板名称最多 40 个字符')
  const presets = listLayoutPresets()
  if (presets.some(item => item.name === trimmed)) throw Error('已有同名模板，请换一个名称')
  const preset: LayoutPreset = {
    id: 'layout:' + (crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2)),
    name: trimmed, base, tokens: { ...tokens }, createdAt: Date.now(),
  }
  writePresets([preset, ...presets])
  return preset
}

export function deleteLayoutPreset(id: string) {
  writePresets(listLayoutPresets().filter(item => item.id !== id))
}
