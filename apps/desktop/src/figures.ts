import { openDB } from 'idb'
import { assetName, exampleAsset, isAsset, maxAssetSize, maxFigures, maxImagesSize } from './paperElements'
import attentionUrl from './attention-example.png?url'

// A draft stores only immutable keys. Copies and undo states can safely reuse
// the same bytes, independently of the source file and its original path.
function database() {
  return openDB('paper-maker.figures', 1, {
    upgrade(db) { db.createObjectStore('images') },
  })
}
let connection: ReturnType<typeof database> | undefined
function store() {
  return connection ??= database().catch(e => { connection = undefined; throw e })
}

export async function readFigure(id: string) {
  if (!isAsset(id)) throw Error('图片编号无效')
  if (id === exampleAsset) {
    const res = await fetch(attentionUrl)
    if (!res.ok) throw Error('未能读取示例图片')
    return res.blob()
  }
  const bytes = await (await store()).get('images', id)
  if (!(bytes instanceof ArrayBuffer)) throw Error('找不到本地图片，请点击图片重新选择')
  return new Blob([bytes], { type: id.endsWith('.jpg') ? 'image/jpeg' : 'image/png' })
}

export async function inspectFigure(file: File) {
  if (!file.size || file.size > maxAssetSize) throw Error('请选择不超过 4 MB 的 PNG 或 JPEG 图片')
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer())
  const format = [137,80,78,71,13,10,26,10].every((v,i) => head[i] === v) ? 'png'
    : head[0] === 255 && head[1] === 216 && head[2] === 255 ? 'jpg' : ''
  if (!format) throw Error('仅支持 PNG 或 JPEG 图片')
  const img = new Image()
  img.src = URL.createObjectURL(file)
  try {
    await img.decode()
    const { naturalWidth: w, naturalHeight: h } = img
    if (w > 8192 || h > 8192 || w * h > 16_000_000) throw Error('请使用 1600 万像素以内、长边不超过 8192 像素的图片')
    return { format, label: w + ' × ' + h }
  } catch (e) {
    if (e instanceof DOMException) throw Error('无法读取这张图片，请换一张重试')
    throw e
  } finally { URL.revokeObjectURL(img.src) }
}

export async function saveFigure(file: File, format: string, existing: string[]) {
  if (existing.length >= maxFigures) throw Error('每篇论文最多可插入 24 张图片')
  const db = await store()
  const sizes = await Promise.all(existing.map(async id => (await readFigure(id)).size))
  if (sizes.reduce((sum, size) => sum + size, file.size) > maxImagesSize) throw Error('每篇论文的图片合计不能超过 16 MB')
  const key = crypto.randomUUID().replaceAll('-', '') + '.' + format
  await db.add('images', await file.arrayBuffer(), key)
  return key
}

function asBase64(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(Error('无法读取插图'))
    reader.readAsDataURL(file)
  })
}
export async function imagePayload(ids: string[]) {
  if (ids.length > maxFigures) throw Error('每篇论文最多可排版 24 张图片')
  const images = []
  let size = 0
  for (const id of ids) {
    const image = await readFigure(id)
    size += image.size
    if (size > maxImagesSize) throw Error('排版图片合计不能超过 16 MB')
    images.push(await asBase64(image))
  }
  return images
}

export async function packagePaper(ext: 'md' | 'tex', text: string, ids: string[]) {
  const { zipSync, strToU8 } = await import('fflate')
  const files: Record<string, Uint8Array> = { ['paper.' + ext]: strToU8(text) }
  for (const [index, id] of ids.entries()) {
    files[assetName(id, index + 1)] = new Uint8Array(await (await readFigure(id)).arrayBuffer())
  }
  return zipSync(files, { level: 0 })
}
