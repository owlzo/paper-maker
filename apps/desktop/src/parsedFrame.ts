import type { ParsedDocument, ParsedImageAsset } from './mineru'

export function encodeParsedFrame(blobId: string, doc: ParsedDocument, assets: ParsedImageAsset[], replace: boolean) {
  const images = assets.map(({ name, mime, bytes }) => ({ name, mime, length: bytes.byteLength }))
  const meta = new TextEncoder().encode(JSON.stringify({ blobId, replace, doc, images }))
  if (meta.byteLength > 32 * 1024 * 1024) throw Error('解析正文超过 32 MB 上限')
  const length = assets.reduce((n, image) => n + image.bytes.byteLength, 0)
  if (length > 64 * 1024 * 1024) throw Error('解析图片超过 64 MB 上限')
  const frame = new Uint8Array(4 + meta.byteLength + length)
  new DataView(frame.buffer).setUint32(0, meta.byteLength, true)
  frame.set(meta, 4)
  let offset = 4 + meta.byteLength
  for (const asset of assets) {
    frame.set(asset.bytes, offset)
    offset += asset.bytes.byteLength
  }
  return frame
}
