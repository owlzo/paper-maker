export const workTypes = {
  'article-journal': '期刊文章', 'paper-conference': '会议论文', article: '预印本',
  book: '图书', chapter: '图书章节', thesis: '学位论文', report: '报告',
  webpage: '网页', dataset: '数据集', document: '其他',
}
export type WorkType = keyof typeof workTypes

// The first attachment continues to use the old name/kind/size fields. Older
// desktop and browser libraries use the work id itself as their blob key.
export interface Attachment {
  blobId: string
  kind: 'pdf' | 'csv'
  name: string
  size: number
  digest?: string
}
export interface Extract {
  text: string
  page?: string
  origin: string
}

export interface Entry {
  id: string
  name: string
  title: string
  inferredTitle?: boolean // Generated from a filename until a real title is supplied.
  author: string
  year: string
  summary: string
  kind: 'pdf' | 'csv' | 'record'
  project: string
  collections?: string[]
  tags?: string[]
  workType?: WorkType
  url?: string // transient reader URL, never a bibliographic link
  source?: string
  arxiv?: string
  journal?: string
  journalAbbr?: string
  conference?: string
  bookTitle?: string
  publisher?: string
  volume?: string
  issue?: string
  pageRange?: string
  doi?: string
  pmid?: string
  isbn?: string
  citekey?: string
  // JSON text survives the editor's plain string citation attributes.
  authorData?: string
  zoteroKeys?: string[]
  extracts?: Extract[]
  blobId?: string
  digest?: string
  attachments?: Attachment[]
  aliases?: string[]
  mergedInto?: string
  trashedAt?: number
  size: number
  modified: number
  star: boolean
  unread: boolean
}
