import papers from '../../../output/pdf/AI 论文/papers.json' with { type: 'json' }
import { filesOf, getArxiv, newWork } from './catalog.ts'
import type { Entry } from './types.ts'
import type { ImportSet } from './zotero.ts'
import type { Plan } from './imports.ts'

// Each import must have fresh IDs. A previous copy might be in Trash, or a
// user might have chosen to keep two independent editions of the same work.
export function sampleRecords(): ImportSet {
  const entries = papers.map(({ title, author, year, summary, arxiv, source, project }) => ({
    work: { ...newWork(project, title, 'article'), author, year, summary, arxiv, source },
    files: [],
  }))
  return { entries, warnings: [] }
}

// Resolve by arXiv ID too, so importing the RIS or a Zotero collection unlocks
// the writing example without renaming a user's existing records.
export function sampleWorks(library: Map<string, Entry>) {
  const byId = new Map<string, Entry>()
  for (const work of library.values()) {
    if (work.trashedAt) continue
    const number = getArxiv(work.arxiv || work.source || work.id.replace(/^arxiv-/, ''))?.split('v')[0]
    if (!number) continue
    const key = 'arxiv-' + number
    const old = byId.get(key)
    if (!old || (old.kind === 'record' && work.kind === 'pdf')) byId.set(key,work)
  }
  return papers.map(paper => byId.get(paper.id))
}

export function missingSamples(plans: Plan[], library: Map<string,Entry>) {
  return plans.flatMap(plan => {
    if (!plan.enabled) return []
    const paper = papers.find(item => item.arxiv === plan.work.arxiv)
    const existing = library.get(plan.target)
    if (!paper || (existing && filesOf(existing).some(file => file.kind === 'pdf'))) return []
    return [{plan, paper}]
  })
}

export async function loadSampleFiles(
  requested: ReturnType<typeof missingSamples>,
  download: (id: string) => Promise<ArrayBuffer>,
  progress: (status: string) => void,
  signal: AbortSignal,
  interval = 3100,
) {
  const warnings: string[] = []
  let next = 0
  // Stop waiting for a slow request immediately. Its late result is discarded.
  const stopped = new Promise<undefined>(resolve => {
    signal.addEventListener('abort', () => resolve(undefined), {once:true})
  })
  for (const [index, {plan, paper}] of requested.entries()) {
    if (signal.aborted) break
    progress('正在从 arXiv 下载 ' + paper.name + ' · ' + (index + 1) + ' / ' + requested.length)
    if (next > Date.now()) await Promise.race([stopped, new Promise(resolve => setTimeout(resolve, next - Date.now()))])
    if (signal.aborted) break
    next = Date.now() + interval
    try {
      const bytes = await Promise.race([stopped, download(paper.arxiv)])
      if (!bytes || signal.aborted) break
      const local = new File([bytes], paper.name, { type: 'application/pdf' })
      plan.files = [{kind:'pdf', name:paper.name, local}]
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      warnings.push(paper.name + ' · ' + reason)
      if (reason.includes('429')) break
    }
  }
  if (requested.some(({plan}) => !plan.files.length)) {
    warnings.push('未下载的论文仍会保留题录。再次导入 AI 示例可补齐缺少的 PDF。')
  }
  return warnings
}
