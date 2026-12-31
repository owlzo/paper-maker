import { invoke, isTauri } from '@tauri-apps/api/core'
import { openDB } from 'idb'
import { reactive, shallowReactive, shallowRef } from 'vue'
import { encodeParsedFrame } from './parsedFrame'
import type { ParsedDocument, ParsedImageAsset } from './mineru'

export interface ChatTurn {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: number
  contextLabels?: string[]
  generative?: boolean
  stopped?: boolean
}

export interface ChatSession {
  docId: string
  messages: ChatTurn[]
  updatedAt: number
}

export interface LoadedParsed {
  blobId: string
  doc: ParsedDocument
  translations: Record<string, Record<string, string>>
  imageUrls: Record<string, string>
}

const native = isTauri()
const browserParsedDb = native ? undefined : openDB('pm-parsed', 1, {
  upgrade(db) {
    db.createObjectStore('docs')
    db.createObjectStore('images')
    db.createObjectStore('translations')
    db.createObjectStore('chats')
  },
})

const cache = reactive<Record<string, LoadedParsed>>({})
const inflight = new Map<string, Promise<LoadedParsed | null>>()

function releaseUrls(entry?: LoadedParsed) {
  if (!entry) return
  for (const url of Object.values(entry.imageUrls)) URL.revokeObjectURL(url)
}

// The library needs only the keys. Background jobs never create object URLs
// or load the rest of the collection into the reader's document cache.
export const parsedIds = shallowReactive(new Set<string>())
export const parsedCommit = shallowRef<{ id: string; fromReader: boolean }>()
export async function indexParsed() {
  if (!native) return
  const ids = await invoke<string[]>('list_parsed_ids')
  for (const id of ids) parsedIds.add(id)
}

export async function commitParsedFrame(id: string, frame: Uint8Array, fromReader: boolean) {
  const saved = await invoke<boolean>('save_parsed_bundle', frame)
  await inflight.get(id)
  if (saved) {
    releaseUrls(cache[id])
    delete cache[id]
  }
  parsedIds.add(id)
  parsedCommit.value = { id, fromReader }
}

async function hydrateImageUrls(
  blobId: string,
  images: { name: string; mime: string }[],
): Promise<Record<string, string>> {
  const urls: Record<string, string> = {}
  if (!images.length) return urls
  for (const { name, mime } of images) {
    try {
      const bytes = native
        ? await invoke<ArrayBuffer>('read_parsed_image', { blobId, name })
        : (await (await browserParsedDb!).get('images', `${blobId}::${name}`))?.bytes
      if (bytes) {
        urls[name] = URL.createObjectURL(new Blob([bytes], { type: mime }))
      }
    } catch { /* Missing image degrades gracefully to alt caption. */ }
  }
  return urls
}

export function getParsed(blobId: string): LoadedParsed | undefined {
  return cache[blobId]
}

export async function loadParsed(blobId: string): Promise<LoadedParsed | null> {
  if (!blobId) return null
  if (cache[blobId]) return cache[blobId]
  const pending = inflight.get(blobId)
  if (pending) return pending
  const job = (async () => {
    try {
      if (native) {
        const raw = await invoke<{
          doc: ParsedDocument
          images: { name: string; mime: string }[]
          translations: Record<string, Record<string, string>>
        } | null>('load_parsed', { blobId })
        if (!raw?.doc?.blocks?.length) return null
        const imageUrls = await hydrateImageUrls(blobId, raw.images || [])
        const loaded: LoadedParsed = {
          blobId,
          doc: raw.doc,
          translations: raw.translations || {},
          imageUrls,
        }
        cache[blobId] = loaded
        parsedIds.add(blobId)
        return loaded
      }
      const db = await browserParsedDb!
      const record = await db.get('docs', blobId) as { doc: ParsedDocument; images: { name: string; mime: string }[] } | undefined
      if (!record?.doc?.blocks?.length) return null
      const translations = (await db.get('translations', blobId) as Record<string, Record<string, string>> | undefined) || {}
      const imageUrls = await hydrateImageUrls(blobId, record.images || [])
      const loaded: LoadedParsed = { blobId, doc: record.doc, translations, imageUrls }
      cache[blobId] = loaded
      return loaded
    } catch {
      return null
    } finally {
      inflight.delete(blobId)
    }
  })()
  inflight.set(blobId, job)
  return job
}

export async function storeParsed(
  blobId: string,
  doc: ParsedDocument,
  images: ParsedImageAsset[],
  replace = false,
): Promise<LoadedParsed> {
  const plainDoc: ParsedDocument = JSON.parse(JSON.stringify(doc))
  const conflict = '本篇已有解析结果，请重新打开文献后确认是否替换。'
  if (native) {
    const saved = await invoke<boolean>('save_parsed_bundle', encodeParsedFrame(blobId, plainDoc, images, replace))
    if (!saved) throw Error(conflict)
  } else {
    const db = await browserParsedDb!
    const tx = db.transaction(['docs', 'images', 'translations'], 'readwrite')
    const previous = await tx.objectStore('docs').get(blobId)
    if (previous && !replace) throw Error(conflict)
    for (const image of previous?.images || []) {
      await tx.objectStore('images').delete(`${blobId}::${image.name}`)
    }
    const meta = images.map(({ name, mime }) => ({ name, mime }))
    await tx.objectStore('docs').put({ doc: plainDoc, images: meta }, blobId)
    await tx.objectStore('translations').delete(blobId)
    for (const asset of images) {
      const copy = new Uint8Array(asset.bytes)
      await tx.objectStore('images').put({ mime: asset.mime, bytes: copy.buffer }, `${blobId}::${asset.name}`)
    }
    await tx.done
  }
  releaseUrls(cache[blobId])
  parsedIds.add(blobId)
  const imageUrls: Record<string, string> = {}
  for (const asset of images) {
    const copy = new Uint8Array(asset.bytes)
    imageUrls[asset.name] = URL.createObjectURL(new Blob([copy], { type: asset.mime }))
  }
  const loaded: LoadedParsed = { blobId, doc: plainDoc, translations: {}, imageUrls }
  cache[blobId] = loaded
  return loaded
}

export async function removeParsed(blobId: string): Promise<void> {
  if (native) {
    await invoke('delete_parsed', { blobId })
  } else {
    const db = await browserParsedDb!
    const tx = db.transaction(['docs', 'images', 'translations'], 'readwrite')
    const previous = await tx.objectStore('docs').get(blobId)
    for (const image of previous?.images || []) {
      await tx.objectStore('images').delete(`${blobId}::${image.name}`)
    }
    await tx.objectStore('docs').delete(blobId)
    await tx.objectStore('translations').delete(blobId)
    await tx.done
  }
  releaseUrls(cache[blobId])
  delete cache[blobId]
  parsedIds.delete(blobId)
}

export async function saveBlockTranslations(
  blobId: string,
  lang: string,
  entries: [string, string][],
): Promise<void> {
  if (!entries.length) return
  const loaded = cache[blobId]
  if (native) {
    await invoke('save_block_translations', { blobId, lang, entries })
  } else {
    const db = await browserParsedDb!
    const existing = (await db.get('translations', blobId) as Record<string, Record<string, string>> | undefined) || {}
    if (!existing[lang]) existing[lang] = {}
    for (const [id, text] of entries) existing[lang][id] = text
    await db.put('translations', existing, blobId)
  }
  if (loaded && cache[blobId] === loaded) {
    if (!loaded.translations[lang]) loaded.translations[lang] = {}
    for (const [id, text] of entries) loaded.translations[lang][id] = text
  }
}

export async function loadChatSession(docId: string): Promise<ChatSession | null> {
  if (!docId) return null
  try {
    if (native) {
      const data = await invoke<ChatSession | null>('load_chat_session', { docId })
      return data && Array.isArray(data.messages) ? data : null
    }
    const db = await browserParsedDb!
    const data = await db.get('chats', docId) as ChatSession | undefined
    return data && Array.isArray(data.messages) ? data : null
  } catch {
    return null
  }
}

export async function saveChatSession(docId: string, session: ChatSession): Promise<void> {
  if (!docId) return
  const plain: ChatSession = JSON.parse(JSON.stringify(session))
  if (native) {
    await invoke('save_chat_session', { docId, data: plain })
  } else {
    const db = await browserParsedDb!
    await db.put('chats', plain, docId)
  }
}
