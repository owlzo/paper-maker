import type { Entry } from './types'

// The local web preview has no access to the desktop SQLite library.
// Only pair files that are present with entries from the local arXiv manifest.
const manifests = import.meta.glob<Entry[]>('../../../output/pdf/AI 论文/papers.json', { eager:true, import:'default' })
const pdfs = import.meta.glob<string>('../../../output/pdf/AI 论文/*.pdf', { eager:true, query:'?url', import:'default' })
export const previewPapers = Object.values(manifests).flat().flatMap(paper => {
  const url = pdfs['../../../output/pdf/AI 论文/' + paper.name]
  return url ? [{...paper, url}] : []
})
