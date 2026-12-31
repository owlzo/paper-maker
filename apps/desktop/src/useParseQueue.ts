import { Channel, invoke } from '@tauri-apps/api/core'
import { openDB } from 'idb'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef, watch, watchEffect } from 'vue'
import { fileTab, filesOf } from './catalog'
import { native, useLibrary } from './library'
import { createParseQueue, localDay, sameDestination, type Journal, type ParseJob, type ParseProgress } from './parseQueue'
import { commitParsedFrame, indexParsed, parsedIds } from './parsedStore'
import { activeMinerU, preferences } from './settings'
import type { Attachment, Entry } from './types'

function openJournal(): Journal {
  const db = openDB('pm-mineru-queue', 1, {
    upgrade(db) {
      db.createObjectStore('jobs', { keyPath: 'id' })
      db.createObjectStore('settings')
    },
  })
  return {
    async read() {
      const tx = (await db).transaction(['jobs', 'settings'], 'readonly')
      const [jobs, ledger] = await Promise.all([tx.objectStore('jobs').getAll(), tx.objectStore('settings').get('ledger')])
      return { jobs, ledger }
    },
    async save(ledger, changed, removed) {
      const tx = (await db).transaction(['jobs', 'settings'], 'readwrite')
      const jobs = tx.objectStore('jobs')
      await Promise.all([
        ...removed.map(id => jobs.delete(id)), ...changed.map(job => jobs.put(job)),
        tx.objectStore('settings').put(ledger, 'ledger'), tx.done,
      ])
    },
  }
}

// ZIP decoding, Markdown segmentation and binary framing all happen off the
// reading/editing thread. Only one worker and one result are live at a time.
function decode(bytes: ArrayBuffer, job: ParseJob, signal: AbortSignal) {
  return new Promise<Uint8Array>((resolve, reject) => {
    const worker = new Worker(new URL('./parse.worker.ts', import.meta.url), { type: 'module' })
    function dispose() {
      worker.terminate()
      signal.removeEventListener('abort', abort)
    }
    function abort() { dispose(); reject(new Error('已取消 MinerU 解析')) }
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }) => {
      dispose()
      if (data.frame) resolve(data.frame)
      else reject(new Error(data.error || '无法读取解析结果'))
    }
    worker.onerror = () => { dispose(); reject(new Error('解析结果处理失败')) }
    worker.postMessage({ id: job.id, replace: job.replace, bytes,
      source: job.provider === 'cloud' ? 'mineru-cloud' : 'mineru-local' }, [bytes])
  })
}

export const useParseQueue = defineStore('parseQueue', () => {
  const lib = useLibrary()
  const files = computed(() => {
    const index = new Map<string, { file: Attachment; work: Entry }>()
    for (const work of lib.items) {
      for (const file of filesOf(work)) if (file.kind === 'pdf') index.set(file.blobId, { file, work })
    }
    return index
  })
  const panel = ref<'review' | 'queue' | ''>('')
  const selection = shallowRef<Entry[]>([])
  const added = ref(0)
  const requestedResult = shallowRef<{id: string}>()
  const now = ref(Date.now())
  let journal: Journal
  const q = createParseQueue({
    now: Date.now, config: () => activeMinerU.value, limits: () => preferences.value,
    exists: id => files.value.has(id), parsed: id => parsedIds.has(id),
    journal: {
      async read() {
        if (lib.items.length) await indexParsed()
        journal = openJournal()
        return journal.read()
      },
      save: (...args) => journal.save(...args),
    },
    async run(job, progress, signal) {
      const config = activeMinerU.value
      const item = files.value.get(job.id)
      if (!config || !sameDestination(job, config) || !item) throw Error('文献或服务地址已更改')
      const taskId = crypto.randomUUID()
      const onProgress = new Channel<ParseProgress>()
      onProgress.onmessage = progress
      const cancel = () => { void invoke('cancel_mineru', { taskId }).catch(() => {}) }
      signal.addEventListener('abort', cancel, { once: true })
      let raw: ArrayBuffer
      try {
        raw = await invoke<ArrayBuffer>('mineru_parse', {
          ...config, taskId, blobId: job.id, filename: item.file.name, onProgress, resumeBatchId: job.batchId || null,
        })
      } finally { signal.removeEventListener('abort', cancel) }
      if (signal.aborted || !files.value.has(job.id)) return
      progress({ stage: 'decoding', message: '正在整理文字和插图…' })
      const frame = await decode(raw, job, signal)
      if (signal.aborted || !files.value.has(job.id)) return
      progress({ stage: 'saving', message: '正在保存到本地文献库…' })
      try { await commitParsedFrame(job.id, frame, job.fromReader) }
      catch { throw Error('解析结果保存失败，请检查本机空间或文件大小。') }
    },
  })

  const summary = computed(() => {
    const counts = { done: 0, failed: 0, waiting: 0, running: 0 }
    for (const job of q.jobs.values()) counts[job.state]++
    return counts
  })
  const pending = computed(() => summary.value.running + summary.value.waiting)
  const today = computed(() => q.ledger.day === localDay(now.value) ? q.ledger.used : 0)
  const due = computed(() => q.due(now.value))
  const status = computed(() => {
    if (q.error.value) return '队列异常'
    if (q.ledger.paused && pending.value) return q.running.value ? '本篇后暂停' : '已暂停'
    if (q.running.value) return '正在解析'
    if (!pending.value) return summary.value.failed ? '有任务失败' : '解析完成'
    switch (due.value.reason) {
      case 'tomorrow': return '明日继续'
      case 'settings': return '检查设置'
      case 'cooldown': return '等待重试'
      default: return '等待解析'
    }
  })
  const retryTime = computed(() => due.value.time ?
    new Date(due.value.time).toLocaleTimeString('zh-CN', {hour12: false}) : '')
  const queueLabel = computed(() => {
    if (q.error.value) return q.error.value
    if (q.running.value) return q.progress.value?.message || '正在解析…'
    if (!pending.value) return summary.value.failed ? '部分文件解析失败，可单独重试。' : '解析结果已保存到文献库。'
    switch (due.value.reason) {
      case 'settings': return activeMinerU.value ? '服务地址已更改。恢复原来的地址，或移除旧任务后重新选择。' : '请先在设置中配置 MinerU。'
      case 'tomorrow': return '已达今日提交上限，明天自动继续。'
      case 'cooldown': return '服务繁忙或连接中断，将于 ' + retryTime.value + ' 重试。'
      case 'paused': return q.ledger.reason || '队列已暂停。'
      case 'interval': return '下一份将于 ' + retryTime.value + ' 开始。'
      default: return '准备开始解析…'
    }
  })

  function review(entries: Entry[]) {
    selection.value = entries.slice()
    panel.value = 'review'
  }
  function submit(ids: string[]) {
    const n = q.enqueue(ids)
    if (n) {
      added.value++
      lib.notify('已加入 ' + n + ' 份 PDF，可在解析队列中查看')
    }
    panel.value = ''
    selection.value = []
  }
  async function openFile(id: string) {
    const entry = files.value.get(id)
    if (entry) {
      panel.value = ''
      await lib.open(fileTab(entry.work, entry.file))
      requestedResult.value = { id }
    }
  }
  if (native) {
    watch(() => lib.ready, ready => { if (ready) void q.init() }, { immediate: true })
    // Only schedule the next wake-up, never a polling loop on an idle library.
    watchEffect(cleanup => {
      if (!q.ready.value || q.running.value || !q.next.value || q.error.value) return
      const { time } = q.due(now.value)
      if (time == null) return
      const timer = window.setTimeout(() => {
        now.value = Date.now()
        void q.pump()
      }, Math.max(0, time - Date.now()))
      cleanup(() => window.clearTimeout(timer))
    })
    watch(files, index => {
      const missing = [...q.jobs.keys()].filter(id => !index.has(id))
      if (missing.length) q.remove(missing)
    })
    watch([panel, q.running], () => { now.value = Date.now() })
    const wake = () => {
      now.value = Date.now()
      if (!document.hidden && q.next.value) void q.pump()
    }
    document.addEventListener('visibilitychange', wake)
    onScopeDispose(() => document.removeEventListener('visibilitychange', wake))
  }
  return { ...q, files, panel, selection, added, requestedResult, summary, pending, today, status, queueLabel, review, submit, openFile }
})
