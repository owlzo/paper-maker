import { parseMinerUPayload, type ParseSource } from './mineru'
import { encodeParsedFrame } from './parsedFrame'

self.onmessage = ({ data }: MessageEvent<{ bytes: ArrayBuffer; source: ParseSource; id: string; replace: boolean }>) => {
  try {
    const { doc, images } = parseMinerUPayload(new Uint8Array(data.bytes), data.source)
    const frame = encodeParsedFrame(data.id, doc, images, data.replace)
    self.postMessage({ frame }, { transfer: [frame.buffer] })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : '无法读取解析结果' })
  }
}
