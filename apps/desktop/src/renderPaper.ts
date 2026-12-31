import { invoke } from '@tauri-apps/api/core'
import type { JSONContent } from '@tiptap/vue-3'
import { createTypesetter } from './typesetting'
import { assetsOf } from './paperElements'
import { imagePayload } from './figures'
import { askForPdfTools, needsPdfSetup, pdfSetup, SetupDeferred } from './pdfSetup'

const queue = createTypesetter(async key => {
  const [tex, ids] = JSON.parse(key) as [string, string[]]
  const images = await imagePayload(ids)
  return new Uint8Array(await invoke<ArrayBuffer>('compile_paper', { tex, images }))
})

export const discardProof = queue.discard

export async function renderPaper(tex: string, doc: JSONContent, current = () => true, purpose: 'preview' | 'proof' = 'proof') {
  // Replacing a figure can leave the template text and filename unchanged.
  const key = JSON.stringify([tex, assetsOf(doc)])
  // An edit made during preparation takes the place of the earlier request.
  if (pdfSetup.value && !await pdfSetup.value.result) throw new SetupDeferred()
  try {
    return await queue(key, current)
  } catch (e) {
    if (!needsPdfSetup(e)) throw e
    if (!current()) return
    if (!await askForPdfTools(e.status, e.profile, purpose)) throw new SetupDeferred()
    try {
      return await queue(key, current)
    } catch (retryError) {
      if (needsPdfSetup(retryError)) throw new Error('本稿仍缺少排版资源，请检查字体或在「设置 → 写作与引用」重新准备')
      throw retryError
    }
  }
}
