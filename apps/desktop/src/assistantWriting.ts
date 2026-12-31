import type { JSONContent } from '@tiptap/vue-3'
import type { Token, Tokens } from 'marked'
import type { Entry } from './types'
import { chatTokens, plainText, tableCells } from './chatMarkdown.ts'
import { isTable } from './table.ts'
import { newElementId } from './crossReferences.ts'

export type ChatItem = Pick<Entry, 'id' | 'name' | 'title' | 'summary'> & {
  kind: Entry['kind'] | 'draft' | 'library'
}

export type WritingField = '标题' | '摘要' | '关键词'
export interface WritingContext {
  field?: WritingField
  text: string
  selection: boolean
  protected: boolean
  anchor: symbol
  insert: '追加到文末' | '插入下方' | '插入光标处' | `插入${WritingField}`
  editable: boolean
  paper: () => string
}

export interface WriteRequest {
  blocks: JSONContent[]
  mode: 'insert' | 'replace' | 'append'
  anchor?: symbol
}

export function selectedRecords(records: Entry[], limit: number) {
  const parts: string[] = []
  let length = 0
  for (const item of records) {
    // Do not include notes, local file names, paths, tags or attachment data.
    const text = [item.inferredTitle ? '' : item.title, item.author, item.year, item.summary].filter(Boolean).join('\n')
    if (!text) continue
    parts.push(text)
    length += text.length + 2
    if (length > limit) break
  }
  return parts.join('\n\n')
}

type Mark = 'bold' | 'italic'
// The visible excerpt already has Markdown syntax removed. Preserve it
// literally, including punctuation that would start another Markdown block.
export function textBlocks(text: string): JSONContent[] {
  return text.trim().split(/\r?\n+/).filter(line => line.trim()).map(line => ({
    type:'paragraph', content:[{type:'text', text:line}],
  }))
}

function inline(tokens: Token[], marks: Mark[] = []): JSONContent[] {
  const content: JSONContent[] = []
  for (const token of tokens) {
    if (token.type === 'br' || /^<br\s*\/?>$/i.test(token.raw)) {
      content.push({type:'hardBreak'})
    } else if (token.type === 'strong' || token.type === 'em') {
      const mark = token.type === 'strong' ? 'bold' : 'italic'
      content.push(...inline(token.tokens ?? [], marks.includes(mark) ? marks : [...marks, mark]))
    } else if ('tokens' in token && token.tokens) {
      content.push(...inline(token.tokens, marks))
    } else {
      const value = token.type === 'text' ? plainText(token.text)
        : ['codespan','escape','image','sub','sup'].includes(token.type) && 'text' in token ? token.text
        : token.raw
      const text = value.replace(/\s*\n\s*/g, ' ')
      if (text) content.push({type:'text', text, ...(marks.length ? {marks:marks.map(type => ({type}))} : {})})
    }
  }
  return content
}

// Never parse a model response as editor JSON, DOM or executable HTML.
// The model cannot create links, citation IDs, attachments or arbitrary nodes.
export function draftBlocks(markdown: string): JSONContent[] {
  const blocks: JSONContent[] = []
  const source = markdown.replace(/\r\n?/g,'\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'').trim()
  if (!source) return blocks
  const paragraph = (text: string) => {
    if (text.trim()) blocks.push({type:'paragraph',content:[{type:'text',text}]})
  }
  function append(tokens: Token[]) {
    for (const token of tokens) {
      switch (token.type) {
        case 'space': case 'hr': case 'def': break
        case 'heading':
        case 'paragraph':
        case 'text': {
          const content = inline(token.tokens || [token])
          if (content.length) blocks.push(token.type === 'heading'
            ? {type:'heading',attrs:{level:2},content} : {type:'paragraph',content})
          break
        }
        case 'blockquote': append(token.tokens ?? []); break
        case 'list':
          token.items.forEach((item: {tokens:Token[]}, i:number) => {
            const index = blocks.length
            append(item.tokens)
            const first = blocks[index]
            if (first?.type === 'paragraph') {
              const label = token.ordered ? (Number(token.start) + i) + '. ' : '• '
              first.content!.unshift({type:'text',text:label})
            }
          })
          break
        case 'table': {
          const cells = tableCells(token as Tokens.Table)
          if (isTable(cells)) blocks.push({type:'dataTable',attrs:{uid:newElementId(),cells,caption:''}})
          else for (const row of cells as string[][]) paragraph(row.join(' | '))
          break
        }
        case 'code':
          if (token.lang?.trim().toLowerCase() !== 'paper-ui') {
            for (const line of token.text.split('\n')) paragraph(line)
          }
          break
        default: paragraph(token.raw.trim())
      }
    }
  }
  append(chatTokens(source))
  return blocks
}
