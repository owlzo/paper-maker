import { computed, reactive, ref, shallowReactive, shallowRef } from 'vue'
import { filesOf } from './catalog.ts'
import type { Entry } from './types'
import type { MinerUProvider } from './preferences'

type Destination = { provider: MinerUProvider; base: string }
type Limits = { parseDailyLimit: number; parseInterval: number }
export type ParseJob = Destination & {
  id: string
  order: number
  state: 'waiting' | 'running' | 'done' | 'failed'
  fromReader: boolean
  replace: boolean
  attempt: number
  batchId?: string
  error?: string
}
export type ParseProgress = { stage: string; message: string; batchId?: string }
export interface Ledger {
  paused: boolean
  reason: string
  day: string
  used: number
  limitedDay: string
  lastStart: number
  cooldown: number
}
export interface Journal {
  read(): Promise<{ jobs: ParseJob[]; ledger?: Ledger }>
  save(ledger: Ledger, changed: ParseJob[], removed: string[]): Promise<void>
}
type Services = {
  journal: Journal
  now(): number
  config(): Destination | null
  limits(): Limits
  exists(id: string): boolean
  parsed(id: string): boolean
  run(job: ParseJob, onProgress: (event: ParseProgress) => void, signal: AbortSignal): Promise<void>
}

export function selectPdfs(entries: Entry[], parsed: Set<string>, jobs: Map<string, ParseJob>, includeExtras = false) {
  const skipped = { noPdf: 0, parsed: 0, queued: 0, duplicate: 0, tooLarge: 0 }
  const files: { id: string; name: string; title: string; size: number }[] = []
  const seen = new Set<string>()
  let extra = 0
  for (const entry of entries) {
    if (entry.trashedAt || entry.mergedInto) continue
    const pdfs = filesOf(entry).filter(file => file.kind === 'pdf')
    if (!pdfs.length) { skipped.noPdf++; continue }
    extra += pdfs.length - 1
    for (const file of includeExtras ? pdfs : pdfs.slice(0, 1)) {
      const id = file.blobId
      if (file.size > 100 * 1024 * 1024) { skipped.tooLarge++; continue }
      if (parsed.has(id)) { skipped.parsed++; continue }
      const task = jobs.get(id)
      if (task && (task.state === 'waiting' || task.state === 'running')) { skipped.queued++; continue }
      if (seen.has(id) || (file.digest && seen.has(file.digest))) { skipped.duplicate++; continue }
      seen.add(id)
      if (file.digest) seen.add(file.digest)
      files.push({ id, name: file.name, title: entry.title, size: file.size })
    }
  }
  return { files, skipped, extra }
}

export function localDay(now: number) {
  const date = new Date(now)
  return [date.getFullYear(), date.getMonth()+1, date.getDate()].join('-')
}
function nextDay(now: number) {
  const date = new Date(now)
  return date.setHours(24, 0, 0, 0)
}
export function sameDestination(job: Destination, config: Destination | null) {
  return job.base === config?.base && job.provider === config.provider
}

function failure(job: ParseJob, message: string, ledger: Ledger, now: number): ParseJob {
  const again: ParseJob = { ...job, state: 'waiting' }
  if (message.includes('-60018') && job.provider === 'cloud') {
    ledger.limitedDay = localDay(now)
    return again
  }
  if (/HTTP (401|403)|A0202|A0211|Token|密钥|系统凭据|认证失败|未收到 MinerU v4|重定向|请求参数有误/.test(message)) {
    ledger.paused = true
    ledger.reason = '请在设置中检查 MinerU 地址与凭据，再继续解析。'
    return again
  }
  const busy = /HTTP 429|请求过于频繁/.test(message)
  const offline = /无法连接|HTTP 5\d\d|结果中断|下载 MinerU 结果压缩包失败/.test(message)
  if (busy || offline) {
    if (job.attempt < 3) {
      ledger.cooldown = now + (busy ? 60_000 : 30_000) * 2 ** job.attempt
      return { ...again, attempt: job.attempt + 1 }
    }
    ledger.paused = true
    ledger.reason = '服务持续不可用，已暂停提交。请检查连接后继续。'
    return { ...again, attempt: 0 }
  }
  if (/磁盘|保存失败|存储空间|database|disk (?:is )?full/i.test(message)) {
    ledger.paused = true
    ledger.reason = '无法保存解析结果，请检查本机存储空间。'
  }
  // A failed or expired remote task must be resubmitted explicitly. A
  // download/decoding failure may still be retried with the original task ID.
  const batchId = /-60012|-60013|云端解析失败/.test(message) ? undefined : job.batchId
  return { ...job, batchId, state: 'failed', error: message.slice(0, 200) }
}

export function createParseQueue(io: Services) {
  const jobs = shallowReactive(new Map<string, ParseJob>())
  const ledger = reactive<Ledger>({ paused: false, reason: '', day: '', used: 0, limitedDay: '', lastStart: 0, cooldown: 0 })
  const ready = ref(false)
  const error = ref('')
  const progress = shallowRef<ParseProgress>()
  const running = ref('')
  let order = 0
  let controller: AbortController | undefined
  let writes = Promise.resolve()

  // Persist only the changed rows, in order. A submission cannot leave the
  // computer before the task and its daily reservation have been committed.
  function update(changed: ParseJob[] = [], removed: string[] = []) {
    for (const id of removed) jobs.delete(id)
    for (const job of changed) jobs.set(job.id, job)
    const snapshot = { ...ledger }
    writes = writes.then(() => io.journal.save(snapshot, changed, removed)).catch(() => {
      error.value = '无法保存队列，已暂停提交。请检查本机存储后重新打开应用。'
    })
    return writes
  }

  async function init() {
    try {
      const saved = await io.journal.read()
      if (saved.ledger) Object.assign(ledger, saved.ledger)
      const changed: ParseJob[] = []
      const removed: string[] = []
      for (const row of saved.jobs.sort((a,b) => a.order-b.order)) {
        order = Math.max(row.order, order)
        // A reader from a previous session is no longer waiting for focus.
        row.fromReader = false
        if (!io.exists(row.id) || (row.state === 'done' && !io.parsed(row.id))) {
          removed.push(row.id)
          continue
        }
        if (row.state === 'running') {
          // Never blindly resubmit a task interrupted during an upload.
          if (!row.replace && io.parsed(row.id)) changed.push({ ...row, state: 'done', batchId: undefined })
          else if (row.batchId) changed.push({ ...row, state: 'waiting' })
          else changed.push({ ...row, state: 'failed', error: '上次解析中断，请确认后重试。' })
        }
        jobs.set(row.id, row)
      }
      if (changed.length || removed.length) await update(changed, removed)
      ready.value = true
    } catch { error.value = '无法读取本地解析队列。请重新打开应用。' }
  }

  function enqueue(ids: string[], fromReader = false, replace = false) {
    const service = io.config()
    if (!service || !ready.value || error.value) return 0
    const changed: ParseJob[] = []
    for (const id of new Set(ids)) {
      const prev = jobs.get(id)
      if (prev?.state === 'running' || prev?.state === 'waiting' || !io.exists(id) || (!replace && io.parsed(id))) continue
      changed.push({
        id, state: 'waiting', order: ++order, fromReader, replace, attempt: 0,
        base: service.base, provider: service.provider,
        batchId: prev?.state === 'failed' && sameDestination(prev, service) ? prev.batchId : undefined,
      })
    }
    if (changed.length) void update(changed)
    return changed.length
  }

  const next = computed(() => {
    let first: ParseJob | undefined
    for (const job of jobs.values()) {
      if (job.state !== 'waiting') continue
      if (job.fromReader) return job
      first ||= job
    }
    return first
  })
  function due(now: number) {
    const job = next.value
    if (!ready.value || error.value || running.value || !job) return { reason: 'idle' }
    if (ledger.paused) return { reason: 'paused' }
    if (!sameDestination(job, io.config())) return { reason: 'settings' }
    if (ledger.cooldown > now) return { reason: 'cooldown', time: ledger.cooldown }
    const { parseDailyLimit, parseInterval } = io.limits()
    if (job.provider === 'cloud') {
      const day = localDay(now)
      if (ledger.limitedDay === day || (!job.batchId && ledger.day === day && ledger.used >= parseDailyLimit)) {
        return { reason: 'tomorrow', time: nextDay(now) }
      }
    }
    const time = ledger.lastStart + parseInterval * 1000
    if (!job.batchId && ledger.lastStart && time > now) return { reason: 'interval', time }
    return { reason: 'ready', time: now }
  }

  async function pump() {
    const now = io.now()
    const job = next.value
    if (!job || running.value || !ready.value || error.value) return
    if (!io.exists(job.id) || (!job.replace && io.parsed(job.id))) {
      await update([], [job.id])
      return
    }
    if (due(now).reason !== 'ready') return
    const control = controller = new AbortController()
    const day = localDay(now)
    const reserve = job.provider === 'cloud' && !job.batchId
    if (ledger.day !== day) { ledger.day = day; ledger.used = 0 }
    if (reserve) ledger.used++
    if (!job.batchId) ledger.lastStart = now
    running.value = job.id
    progress.value = { stage: 'starting', message: job.batchId ? '正在接续云端任务…' : '正在准备 PDF…' }
    let current: ParseJob = { ...job, state: 'running' }
    const stillRunning = () => !control.signal.aborted && jobs.get(job.id) === current
    try {
      await update([current])
      if (!stillRunning() || error.value || ledger.paused || !sameDestination(current, io.config()) ||
          !io.exists(job.id) || (!job.replace && io.parsed(job.id))) {
        if (reserve) ledger.used--
        await update(stillRunning() ? [job] : [])
        return
      }
      await io.run(current, event => {
        if (!stillRunning()) return
        progress.value = event
        if (event.stage === 'submitted' && event.batchId && /^[\w-]{1,160}$/.test(event.batchId)) {
          current = { ...current, batchId: event.batchId }
          void update([current])
        }
      }, control.signal)
      if (stillRunning()) await update([{ ...current, state: 'done', batchId: undefined }])
    } catch (e) {
      if (!stillRunning()) return
      const message = typeof e === 'string' ? e : e instanceof Error ? e.message : '解析失败，请重试。'
      await update([failure(current, message, ledger, io.now())])
    } finally {
      controller = undefined
      progress.value = undefined
      running.value = ''
    }
  }

  function pause(value: boolean) {
    ledger.paused = value
    if (!value) ledger.reason = ''
    void update()
  }
  function remove(ids: string[]) {
    const allow = ids.filter(id => id !== running.value || progress.value?.stage !== 'saving')
    if (allow.includes(running.value)) controller?.abort()
    if (allow.length && allow.length === jobs.size && !running.value) {
      ledger.paused = false
      ledger.reason = ''
    }
    if (allow.length) void update([], allow)
  }
  function retry(ids: string[]) {
    const changed: ParseJob[] = []
    for (const id of ids) {
      const job = jobs.get(id)
      if (job?.state === 'failed') changed.push({ ...job, state: 'waiting', error: undefined, attempt: 0 })
    }
    if (changed.length) void update(changed)
  }
  return { jobs, ledger, ready, error, progress, running, next, due, init, enqueue, pump, pause, remove, retry }
}
