import { invoke } from '@tauri-apps/api/core'
import type { JSONContent } from '@tiptap/vue-3'
import { createTypesetter } from './typesetting'
import { assetsOf } from './paperElements'
import { imagePayload } from './figures'

const queue = createTypesetter(async key => {
  const [tex, ids] = JSON.parse(key) as [string, string[]]
  const images = await imagePayload(ids)
  return new Uint8Array(await invoke<ArrayBuffer>('compile_paper', { tex, images }))
})

export function renderPaper(tex: string, doc: JSONContent, current?: () => boolean) {
  // Replacing a figure can leave the template text and filename unchanged.
  return queue(JSON.stringify([tex, assetsOf(doc)]), current)
}
