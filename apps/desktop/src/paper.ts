import { elementTex, exampleAsset, kinds, type ElementKind } from './paperElements.ts'
import { exampleEquation } from './equation.ts'
import { chineseLabels, crossReference, crossTargets, resolveCrossReference } from './crossReferences.ts'
import type { JSONContent } from '@tiptap/vue-3'
import type { Source, Style, formatCitations } from './citations'
import type { Entry } from './types'
import { category } from './catalog.ts'
import { sampleWorks } from './samplePapers.ts'
import { structuredAuthors } from './metadata.ts'
import { latexLayoutPreamble, savedLayout, type LayoutTokens } from './layoutTokens.ts'
import plain from '../src-tauri/src/templates/plain.tex?raw'
import review from '../src-tauri/src/templates/review.tex?raw'
import ieee from '../src-tauri/src/templates/ieee.tex?raw'
import journal from '../src-tauri/src/templates/ieee-journal.tex?raw'
import elsevier from '../src-tauri/src/templates/elsevier.tex?raw'
import fiveP from '../src-tauri/src/templates/elsevier-5p.tex?raw'
import lncs from '../src-tauri/src/templates/lncs.tex?raw'
import acm from '../src-tauri/src/templates/acm.tex?raw'
import acmCjk from '../src-tauri/src/templates/acm-cjk.tex?raw'
import cjkPreamble from '../src-tauri/src/templates/cjk.tex?raw'

function layout(name: string, columns: 1 | 2, header: string, bst: string, detail: string) {
  return { name, columns, header, bst, detail }
}

export function sectionTex(level: number, text: string, plain: boolean) {
  const clamped = Math.min(6, Math.max(1, level))
  // Map editor heading levels to LaTeX's five sectioning commands. H2 is the
  // historical top-level section; H1 shares it because the built-in classes
  // have no numbered command above \section.
  const command = ['section', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'][clamped - 1]
  return '\\' + command + (plain ? '*' : '') + '{' + text + '}'
}

// Pair each immutable preamble with its own bibliography backend. Generic
// manuscripts instead use the same ordered CSL runs as the editor.
export const layouts = {
  plain: layout('通用单栏', 1, plain, '', 'A4 · 11 pt · 无编号小节'),
  review: layout('审稿单栏', 1, review, '', 'A4 · 12 pt · 双倍行距，保留作者信息'),
  elsevier: layout('Elsevier 预印本', 1, elsevier, 'elsarticle-num', '12 pt · 单栏，摘要上下分隔线'),
  'elsevier-5p': layout('Elsevier 5p', 2, fiveP, 'elsarticle-num', '紧凑双栏，摘要横跨两栏'),
  'ieee-journal': layout('IEEE 期刊', 2, journal, 'IEEEtran', '期刊双栏，作者单位移至首页脚注'),
  ieee: layout('IEEE 会议', 2, ieee, 'IEEEtran', '会议双栏，标题下方列出作者与单位'),
  acm: layout('ACM SIGCONF', 2, acm, 'ACM-Reference-Format', '双栏试排，未含出版信息，投稿前需补全作者资料'),
  lncs: layout('Springer LNCS', 1, lncs, 'splncs04', '论文集单栏，摘要内缩，关键词在摘要末尾'),
}
export type Template = keyof typeof layouts
export const templateIds = Object.keys(layouts) as Template[]
export function savedTemplate(value: unknown): Template {
  return typeof value === 'string' && Object.hasOwn(layouts, value) ? value as Template : 'plain'
}

export interface FrontMatter {
  authors: string
  affiliation: string
  abstract: string
  keywords: string
}

export interface Draft {
  title: string
  style: Style
  template: Template
  front: FrontMatter
  doc: JSONContent
  cursor?: number
  layout?: LayoutTokens
}

export function source(item: Entry): Source {
  const arxiv = item.arxiv || item.summary?.match(/arXiv:\s*(\d{4}\.\d{4,5}(?:v\d+)?)/i)?.[1]
  const { id, author, year, journal, journalAbbr, volume, issue, pageRange, doi, workType, conference,
    bookTitle, publisher, pmid, isbn, source, authorData } = item
  return { id, title: item.title || item.name, author, year, arxiv, journal, journalAbbr, volume, issue, pageRange,
    doi, workType, conference, bookTitle, publisher, pmid, isbn, source, authorData }
}

export function citationNode(item: Entry): JSONContent {
  return { type: 'citation', attrs: source(item) }
}

export function blankDraft(): Draft {
  return {
    title: '', style: 'ieee', template: 'plain',
    front: { authors: '', affiliation: '', abstract: '', keywords: '' },
    doc: { type: 'doc', content: [{ type: 'paragraph' }] },
  }
}

// The example only references records already in this library. Its storage is separate.
export function hasExample(library: Map<string, Entry>) {
  return sampleWorks(library).every(Boolean)
}

export function exampleDraft(library: Map<string, Entry>): Draft {
  const works = sampleWorks(library)
  if (works.some(item => !item)) throw Error('需要文献库中的六篇 AI 论文')
  const equation = '00000000000000000000000000000001'
  const figure = '00000000000000000000000000000002'
  const table = '00000000000000000000000000000003'
  const paragraph = (...items: (string | number | JSONContent)[]): JSONContent => ({
    type: 'paragraph',
    content: items.map(value => typeof value === 'number' ? citationNode(works[value]!) :
      typeof value === 'string' ? { type: 'text', text: value } : value),
  })
  const heading = (text: string): JSONContent => ({
    type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }],
  })
  return {
    title: 'How Neural Models Use Context and Evidence',
    style: 'ieee', template: 'ieee',
    front: {
      authors: 'Paper Maker',
      affiliation: 'Machine Learning Reading Group',
      abstract: 'A model can draw on neighboring words, retrieved passages, or feedback from a verifier. These sources of information enter the learning process at different stages. We examine six studies in language and vision and ask what evidence each experiment provides about the way a model uses its inputs.',
      keywords: 'self-attention, retrieval, residual learning, diffusion models, reinforcement learning',
    },
    doc: { type: 'doc', content: [
      heading('Context in Language Models'),
      paragraph('The word “bank” can refer to a financial institution or the edge of a river. In the sentence “She walked down to the bank to watch the boats,” the final noun helps resolve an ambiguity several words earlier. How does a model make that information available at the position of the ambiguous word?'),
      paragraph('In the Transformer ', 0, ', self-attention lets each position in the encoder combine information from other positions in the sequence. The weight assigned to a position depends on the query and key vectors for that particular input. An encoder can therefore build different representations of the same word in different sentences.'),
      paragraph('Scaled dot-product attention combines a query matrix Q, a key matrix K, and a value matrix V. In ', crossReference(equation), ', dividing the scores by the square root of the key dimension limits their magnitude before normalization.'),
      { type: 'equation', attrs: { uid: equation, value: exampleEquation } },
      paragraph('To illustrate the normalization step, we assign four words scores of 2, 1, 0, and -1. ', crossReference(figure), ' shows the resulting weights. These illustrative scores were chosen by hand.'),
      { type: 'figure', attrs: { uid: figure, asset: exampleAsset, width: 95, caption: 'Attention weights for four illustrative scores.' } },
      paragraph('BERT ', 1, ' uses a masked language modeling objective to train a bidirectional encoder. A useful reading exercise is to mask the word “bank” and then remove the phrase about boats. Comparing the resulting predictions helps isolate the contribution of the right context. A change in the prediction would still leave open which internal features carried the relevant information.'),
      paragraph('Some questions require information beyond the input sentence. A reader might ask how many examples a study used for training. The answer may appear only in a table in the appendix. Retrieval-augmented generation ', 2, ' gives the generator access to passages from an external collection.'),
      paragraph('This design suggests a simple diagnostic. First check whether any retrieved passage contains the correct count. Then check whether the answer attributes that count to the right split. A passage that reports both training and validation sizes can expose an error even when retrieval succeeds.'),
      heading('Learning from Images'),
      paragraph('Residual networks ', 3, ' provide a second example of how architecture affects the flow of information. A residual block adds a learned correction to the signal carried by a shortcut. When the dimensions match, the shortcut can carry the input directly to the next block. The original experiments compare training errors across networks of different depths.'),
      paragraph('Denoising diffusion probabilistic models ', 4, ' use a sequence of noisy images to define a generative task. The forward process gradually obscures the image with noise. During training, a model sees a corrupted image and a time step and learns to estimate the noise. At sampling time, repeated reverse steps turn an initial draw of noise into an image.'),
      paragraph('Consider a photograph of a bird on a branch. A classifier can earn credit for identifying the species while ignoring much of the background. A generative model must also account for variation in the pose, the lighting, and the surrounding scene. A single convincing sample tells us little about how often the model reproduces the same pose.'),
      paragraph('The choice of evaluation follows from this difference. Classification experiments can count incorrect labels on a held-out set. A study of image generation also needs to examine variation across samples. Keeping the sampling procedure fixed makes comparisons across model checkpoints easier to interpret.'),
      heading('Feedback for Reasoning'),
      paragraph('DeepSeek-R1 ', 5, ' examines how reinforcement learning can shape reasoning behavior. For a problem with a verifiable numerical answer, a program can supply a reward by checking the final result. That reward alone provides limited evidence about the validity of each intermediate step.'),
      paragraph('Suppose two systems solve the same set of arithmetic problems. One generates a single response per question. The other generates several responses and selects the most frequent answer. A comparison of their final scores should report the number of attempts and the budget available to each system. Otherwise the effect of extra sampling is difficult to separate from the effect of training.'),
      heading('Tracing Claims to Evidence'),
      paragraph('We compare the inputs and evaluation criteria for three tasks in ', crossReference(table), '. The distinction becomes useful when a diagram and an experiment appear to support the same claim.'),
      { type: 'dataTable', attrs: { uid: table, caption: 'Evidence available for each task.', cells: [
        ['Task', 'Input', 'Evaluation'],
        ['Retrieval', 'Query', 'Passage recall'],
        ['Classification', 'Image', 'Label accuracy'],
        ['Reasoning', 'Problem', 'Answer check'],
      ] } },
      paragraph('For example, the Transformer architecture diagram ', 0, ' shows a path by which information can travel between positions. To assess how a particular architectural choice affects translation quality, we turn to the ablation results and check which settings changed between runs. Reading the two together connects a proposed mechanism to a testable prediction.'),
        ] },
  }
}

const escapes: Record<string,string> = {
  '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '#': '\\#', '&': '\\&',
  '%': '\\%', '$': '\\$', '_': '\\_', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}',
  '<': '\\textless{}', '>': '\\textgreater{}',
  '“': '``', '”': "''", '‘': '`', '’': "'",
  'Ł': '{\\L}', 'ł': '{\\l}', 'ø': '{\\o}', 'Ø': '{\\O}', 'ß': '{\\ss}',
}
const accents: Record<string, string> = {
  '\u0300':'`', '\u0301':"'", '\u0302':'^', '\u0303':'~', '\u0308':'"', '\u030a':'r',
  '\u030c':'v', '\u0327':'c', '\u0306':'u', '\u030b':'H',
}

// No user field can contribute commands, comments, line-oriented BibTeX or filenames.
function escapeText(value: string): string {
  return value.normalize('NFC').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .replace(/[\\{}#&%$_^~<>\u00c0-\u024f‘’“”]/g, s => {
      if (escapes[s]) return escapes[s]
      const [letter, mark] = s.normalize('NFD')
      const accent = accents[mark]
      return accent ? '{\\' + accent + (/[a-z]/.test(accent) ? ' ' : '') + letter + '}' : s
    })
}

function authors(raw: string) {
  return raw.split(/\s*(?:;|；|、|\band\b|&)\s*/i).filter(Boolean).map(name => {
    const literal = /[\p{Script=Han}\p{Script=Hangul}]|(?:^|\s)(?:team|group|consortium)$|^DeepSeek-AI$/iu.test(name)
    if (literal) return '{' + escapeText(name) + '}'
    const last = name.lastIndexOf(' ')
    // Explicit family names keep hyphenated given names intact in traditional BibTeX.
    const formatted = !name.includes(',') && last > 0 && !/et al\.?$/i.test(name)
      ? name.slice(last + 1) + ', ' + name.slice(0, last) : name
    return escapeText(formatted)
  }).join(' and ')
}

function bibItem(s: Source, key: string, bst: string, extra?: Entry) {
  const type = category(s)
  const conference = type === 'paper-conference'
  const bibType = conference ? 'inproceedings' : type === 'chapter' ? 'incollection' :
    type === 'book' ? 'book' : type === 'article-journal' ? 'article' : type === 'thesis' ? 'phdthesis' :
    type === 'report' ? 'techreport' : 'misc'
  const number = s.arxiv || s.id.replace(/^arxiv-/, '')
  const journal = s.journal?.trim() || s.journalAbbr?.trim()
  const fields = ['title = {{' + escapeText(s.title) + '}}']
  if (s.author?.trim() && s.author !== '—') {
    const value = s.authorData ? structuredAuthors(s).map(person => {
      if (person.literal) return '{' + escapeText(person.literal) + '}'
      return escapeText([[person['non-dropping-particle'],person.family].filter(Boolean).join(' '),
        person.suffix, [person.given,person['dropping-particle']].filter(Boolean).join(' ')].filter(Boolean).join(', '))
    }).join(' and ') : authors(s.author.trim())
    fields.push('author = {' + value + '}')
  }
  if (s.year?.trim() && s.year !== '—') fields.push('year = {' + escapeText(s.year) + '}')
  if (s.publisher && !(s.arxiv && s.publisher === 'arXiv')) {
    const field = type === 'report' ? 'institution' : type === 'thesis' ? 'school' : 'publisher'
    fields.push(field + ' = {' + escapeText(s.publisher) + '}')
  }
  if (s.isbn) fields.push('isbn = {' + escapeText(s.isbn) + '}')
  if (s.pmid) fields.push('pmid = {' + escapeText(s.pmid) + '}')
  if (conference || type === 'chapter' || type === 'article-journal') {
    if (type === 'article-journal' && journal) fields.push('journal = {' + escapeText(journal) + '}')
    if ((conference || type === 'chapter') && (s.bookTitle || s.conference)) fields.push('booktitle = {' + escapeText(s.bookTitle || s.conference!) + '}')
    if (conference && s.conference) fields.push('eventtitle = {' + escapeText(s.conference) + '}')
    if (s.volume?.trim()) fields.push('volume = {' + escapeText(s.volume.trim()) + '}')
    if (s.issue?.trim()) fields.push('number = {' + escapeText(s.issue.trim()) + '}')
    if (s.pageRange?.trim()) {
      const pages = s.pageRange.trim().replace(/\s*(?:--?|[–—])\s*/g, '--')
      fields.push('pages = {' + escapeText(pages) + '}')
    }
  } else if (/^\d{4}\.\d{4,5}(?:v\d+)?$/.test(number)) {
    fields.push('howpublished = {arXiv}', 'url = {https://arxiv.org/abs/' + number + '}')
  }
  if (s.source && !fields.some(field => field.startsWith('url = '))) fields.push('url = {' + escapeText(s.source) + '}')
  if (extra?.tags?.length) fields.push('keywords = {' + escapeText(extra.tags.join(', ')) + '}')
  if (extra?.summary) fields.push('abstract = {' + escapeText(extra.summary) + '}')
  if (s.doi?.trim()) {
    const doi = escapeText(s.doi.trim())
    // IEEEtran.bst 1.14 ignores the DOI field. Keep it for reimport and print it via note.
    fields.push('doi = {' + doi + '}')
    if (bst === 'IEEEtran') fields.push('note = {doi: ' + doi + '}')
  }
  return '@' + bibType + '{' + key + ',\n  ' + fields.join(',\n  ') + '\n}'
}

export function exportBibTeX(items: Entry[]) {
  const used = new Set<string>()
  return items.map((item,i) => {
    const seed = (item.citekey || item.id).replace(/[^\p{L}\p{N}_:./+\-]/gu,'') || 'pm' + (i+1)
    let key = seed
    for (let n = 2; used.has(key); n++) key = seed + '-' + n
    used.add(key)
    return bibItem(source(item), key, '', item)
  }).join('\n\n') + '\n'
}

type References = ReturnType<typeof formatCitations>
function cslText(parts: References[number]['parts']): string {
  return parts.map(part => {
    let text = escapeText(part.text).replace(/https?:\/\/\S+/g, url => url.replace(/[/.-]/g, '$&\\allowbreak{}'))
    if (part.italic) text = '\\textit{' + text + '}'
    if (part.bold) text = '\\textbf{' + text + '}'
    if (part.superscript) text = '\\textsuperscript{' + text + '}'
    return text
  }).join('')
}

export function paperTex(draft: Draft, sources: Source[], bibliography: References) {
  const { template } = draft
  const { header, bst } = layouts[template]
  const labels = new Map(bibliography.map(item => [item.id, item.inline]))
  const keys = new Map(sources.map((s,i) => [s.id, 'pm' + (i+1)]))
  const targets = crossTargets(draft)
  let figure = 0
  function body(node: JSONContent): string {
    if (node.type === 'crossReference') return resolveCrossReference(node, targets).tex
    if (kinds.includes(node.type as ElementKind)) return elementTex(node, node.type === 'figure' ? ++figure : figure, escapeText)
    if (node.type === 'citation') {
      const key = keys.get(node.attrs?.id)
      if (!key) throw Error('有引用未关联到题录，请检查正文。')
      if (!bst) {
        const inline = labels.get(node.attrs?.id)
        if (!inline) throw Error('缺少引用样式数据，请检查正文。')
        return cslText(inline)
      }
      return '\\cite{' + key + '}'
    }
    if (node.type === 'hardBreak') return '\\newline{}'
    if (node.type === 'text') {
      let text = escapeText(node.text || '')
      for (const mark of node.marks || []) {
        if (mark.type === 'bold') text = '\\textbf{' + text + '}'
        if (mark.type === 'italic') text = '\\textit{' + text + '}'
      }
      return text
    }
    const text = (node.content || []).map(body).join(node.type === 'doc' ? '\n\n' : '')
    if (node.type === 'heading') return sectionTex(Number(node.attrs?.level) || 2, text, template === 'plain')
    return text
  }
  const out: string[] = []
  if (bst && sources.length) {
    out.push('\\begin{filecontents*}{references.bib}',
      ...sources.map(s => bibItem(s, keys.get(s.id)!, bst)), '\\end{filecontents*}')
  }
  const title = escapeText(draft.title.trim() || 'Untitled')
  const names = escapeText(draft.front.authors.trim())
  const affiliation = escapeText(draft.front.affiliation.trim())
  const abstract = escapeText(draft.front.abstract.trim())
  const keywords = draft.front.keywords.trim()
  const terms = keywords.split(/[,，;；、]/).map(s => escapeText(s.trim())).filter(Boolean)
  const documentText = body(draft.doc)
  const chinese = chineseLabels(draft)
  const isElsevier = template === 'elsevier' || template === 'elsevier-5p'
  // User layout overrides are a bounded, validated subset of lengths that is
  // emitted before \begin{document} so they apply to every bundled class.
  const layoutPreamble = latexLayoutPreamble(savedLayout(draft.layout))
  if (layoutPreamble.length) out.push(...layoutPreamble)
  if (isElsevier) out.push('\\begin{document}', '\\begin{frontmatter}')
  out.push('\\title{' + title + '}')
  if (isElsevier) {
    out.push('\\author{' + names + '}')
    if (affiliation) out.push('\\address{' + affiliation + '}')
  } else if (template === 'acm') {
    out.push('\\author{' + names + '}', '\\affiliation{\\institution{' + affiliation + '}\\country{}}',
      '\\begin{document}')
    if (abstract) out.push('\\begin{abstract}', abstract, '\\end{abstract}')
    if (keywords) out.push('\\keywords{' + escapeText(keywords) + '}')
    out.push('\\maketitle')
  } else {
    let author = names
    if (template === 'ieee') {
      author = (names ? '\\IEEEauthorblockN{' + names + '}' : '')
        + (affiliation ? '\\IEEEauthorblockA{' + affiliation + '}' : '')
    } else if (template === 'ieee-journal') {
      if (affiliation) author += '\\thanks{' + affiliation + '}'
    } else if (!bst && affiliation) {
      author += names ? '\\pmaffiliation{' + affiliation + '}' : affiliation
    }
    out.push('\\author{' + author + '}')
    if (template === 'lncs') out.push('\\institute{' + affiliation + '}')
    out.push('\\begin{document}', '\\maketitle')
  }
  if (template === 'lncs') {
    if (abstract || keywords) {
      out.push('\\begin{abstract}', abstract)
      if (terms.length) out.push('\\keywords{' + terms.join(' \\and ') + '}')
      out.push('\\end{abstract}')
    }
  } else if (template !== 'acm') {
    if (chinese) out.push('\\pmchineselabels')
    if (abstract) {
      out.push('\\begin{abstract}', abstract, '\\end{abstract}')
    }
    if (isElsevier) {
      if (terms.length) out.push('\\begin{keyword}', terms.join(' \\sep '), '\\end{keyword}')
      out.push('\\end{frontmatter}')
    } else if (keywords && bst) {
      out.push('\\begin{IEEEkeywords}', escapeText(keywords), '\\end{IEEEkeywords}')
    } else if (keywords) {
      out.push('\\textbf{' + (chinese ? '关键词' : 'Keywords') + '} ' + escapeText(keywords), '')
    }
  }
  out.push(documentText)
  if (sources.length && bst) {
    out.push('\\bibliographystyle{' + bst + '}', '\\bibliography{references}')
  } else if (sources.length) {
    out.push('\\section*{' + (chinese ? '参考文献' : 'References') + '}',
      ...bibliography.map(work => '\\pmreference{' + cslText(work.parts) + '}'))
  }
  out.push('\\end{document}', '')
  const content = out.join('\n')
  const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u.test(content)
  const fonts = template === 'acm' ? acmCjk : cjkPreamble
  return header + (cjk ? fonts : '') + content
}
