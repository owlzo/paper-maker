import { preferences } from './settings.ts'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { openDB } from 'idb'
import retiredIds from './retired-ids.json'
import type { Entry, Attachment } from './types'
import type { Draft } from './paper'
import { DraftStore, type DraftInfo } from './drafts'
import { catalogIndex, combine, fileProblem, filesOf, fileTab, foldersOf, place, setFiles, sha256,
  type LibrarySearch, type MetaField } from './catalog.ts'
export { matches } from './catalog.ts'

export const sampleId = 'draft:sample'
export function isManuscript(id: string) {
  return id.startsWith('draft:')
}

export const native = isTauri()
const browserDb = native ? undefined : openDB('pm-library', 1, {
  upgrade(db) {
    db.createObjectStore('entries', {keyPath:'id'})
    db.createObjectStore('files')
  },
})

export function fileSize(n: number) {
  if (n === 0) return '0 KB'
  if (n < 1024 ** 2) return Math.ceil(n / 1024) + ' KB'
  return (n / (1024 ** 2)).toFixed(1) + ' MB'
}

async function saveItems(items: Entry[], attachment?: {blobId: string; bytes: ArrayBuffer}) {
  const records = items.map(({url, ...record}) => record)
  if (native) {
    if (!attachment) return invoke<void>('save_entries', {items:records})
    const meta = new TextEncoder().encode(JSON.stringify({work:records[0],blobId:attachment.blobId}))
    const frame = new Uint8Array(4 + meta.byteLength + attachment.bytes.byteLength)
    new DataView(frame.buffer).setUint32(0,meta.byteLength,true)
    frame.set(meta,4)
    frame.set(new Uint8Array(attachment.bytes),4+meta.byteLength)
    return invoke<void>('save_file', frame)
  }
  const tx = (await browserDb!).transaction(['entries','files'], 'readwrite')
  // Nested Vue proxies such as tags and attachments cannot be cloned by IndexedDB.
  const plain: Entry[] = JSON.parse(JSON.stringify(records))
  const writes = plain.map(record => tx.objectStore('entries').put(record))
  if (attachment) writes.push(tx.objectStore('files').add(attachment.bytes,attachment.blobId))
  await Promise.all([...writes,tx.done])
}

type LegacyFile = { id:string; size:number; pendingFile:Attachment['kind'] }
function recovered({id,size,pendingFile:kind}:LegacyFile):Entry {
  const title='待整理附件 · '+id.slice(0,8)
  return {id,kind,size,title,inferredTitle:true,name:title+'.'+kind,year:'',author:'',project:'待整理附件',summary:'',modified:0,unread:true,star:false}
}

export const useLibrary = defineStore('library', () => {
  const rows = ref<Entry[]>([])
  const items = computed(()=>rows.value.filter(i=>!i.mergedInto && !i.trashedAt))
  const bin = computed(()=>rows.value.filter(i=>!i.mergedInto && i.trashedAt))
  const references = computed(()=>catalogIndex(rows.value.filter(i=>!i.mergedInto)))
  const previewUrls = new Map<string,string>()
  const openUrls = ref(new Map<string,string>())
  const fileIndex = computed(()=>{
    const index = new Map<string,{work:Entry; file:Attachment}>()
    for (const work of items.value) {
      for (const file of work.attachments || []) index.set(fileTab(work,file),{work,file})
    }
    return index
  })
  function workFor(id: string) {
    return references.value.get(id) || fileIndex.value.get(id)?.work
  }
  function viewFor(id:string) {
    const work = workFor(id)
    if (!work || work.trashedAt) return
    const file = fileIndex.value.get(id)?.file
    const url = openUrls.value.get(id) || previewUrls.get(file?.blobId || work.blobId || work.id)
    return { ...work, ...file, id, url }
  }
  async function readFile(id:string):Promise<ArrayBuffer> {
    const url = previewUrls.get(id)
    if (url) {
      const result = await fetch(url)
      if (!result.ok) throw Error('找不到文件')
      return result.arrayBuffer()
    }
    const data = native ? await invoke<ArrayBuffer>('read_blob', {id}) : await (await browserDb!).get('files',id)
    if (!data) throw Error('找不到文件')
    return data
  }
  const hashes = new Map<string,string>()
  async function digest(file:Attachment) {
    const value = file.digest || hashes.get(file.blobId)
    if (value) return value
    const digest = await sha256(await readFile(file.blobId))
    hashes.set(file.blobId,digest)
    return digest
  }
  const message = ref('')
  let timer: number
  function notify(text:string) {
    message.value = text
    clearTimeout(timer)
    timer = window.setTimeout(()=>{message.value=''}, 3600)
  }
  function local<T>(key:string, initial:T) {
    const value = ref<T>(initial)
    try {
      const stored = localStorage.getItem('pm.'+key)
      if (stored) value.value = JSON.parse(stored)
    } catch { notify('部分本地设置无法读取') }
    watch(value, current=>{
      try {localStorage.setItem('pm.'+key,JSON.stringify(current))}
      catch {notify('存储空间不足，本次更改未保存')}
    }, {deep:true})
    return value
  }
  const notes = local<Record<string,string>>('notes',{})
  const searches = local<(LibrarySearch & {name:string})[]>('library.searches',[])
  const folders = local<string[]>('folders',[])
  const drafts = ref<DraftInfo[]>([])
  const trash = ref<DraftInfo[]>([])
  const projects = computed(()=>[...new Set([...items.value.flatMap(foldersOf), ...folders.value, ...drafts.value.map(s=>s.project), '未分类'])])
  const active = ref('library')
  const docId = ref('')
  const current = computed(()=>viewFor(docId.value))
  const currentWork = computed(()=> workFor(docId.value))
  const tabs = ref<string[]>([])
  const recentlyClosed = ref<string[]>([])
  const canReopen = computed(() => recentlyClosed.value.length > 0)
  const draftTabs = local<string[] | null>('writing.tabs', null)
  const lastDraft = local('writing.last', '')
  const pending = ref<{ target: string; source: string }>()
  const activeDraft = computed(() => drafts.value.find(d => d.id === active.value))
  let store: DraftStore | undefined
  // A failed write must not discard the in-memory copy when switching tabs.
  const unsaved = new Map<string, Draft>()
  const scrollPositions = new Map<string, number>()

  function draftStore() {
    if (!store) throw Error('无法访问论文存储，请检查本地存储权限')
    return store
  }
  function initDrafts() {
    try {
      store = new DraftStore(localStorage)
      const all = store.list()
      drafts.value = all.filter(d => !d.deleted)
      trash.value = all.filter(d => d.deleted)
      if (store.warning) notify(store.warning)
      const restored = Array.isArray(draftTabs.value) ? draftTabs.value : ['draft:legacy']
      tabs.value = restored.filter(id => drafts.value.some(d => d.id === id))
    } catch (e) {
      notify(e instanceof Error ? e.message : '无法读取本地论文')
    }
  }
  watch(() => tabs.value.filter(id => isManuscript(id) && id !== sampleId), ids => {
    if (store && ids.join() !== draftTabs.value?.join()) draftTabs.value = ids
  })
  function loadDraft(id: string) {
    return unsaved.get(id) ?? draftStore().load(id)
  }
  function saveDraft(id: string, draft: Draft) {
    if (!drafts.value.some(d => d.id === id)) return
    try {
      draftStore().save(id, draft)
      unsaved.delete(id)
    } catch (e) {
      unsaved.set(id, draft)
      if (active.value !== id) notify('论文未保存，请重新打开并导出备份')
      throw e
    }
  }
  function addDraft(name: string, project: string, draft: Draft) {
    const info = draftStore().create(name, project, draft)
    if (!projects.value.includes(info.project)) folders.value.push(info.project)
    drafts.value.unshift(info)
    return info
  }
  function copyDraft(id: string) {
    if (unsaved.has(id)) throw Error('请先保存这篇论文再复制')
    const copy = draftStore().duplicate(id)
    drafts.value.unshift(copy)
    open(copy.id)
  }
  function updateDraft(id: string, patch: Partial<Pick<DraftInfo,'name'|'project'|'deleted'>>) {
    if (patch.deleted && unsaved.has(id)) throw Error('这篇论文还有未保存的内容，请先保存')
    const result = draftStore().update(id, patch)
    if (result.deleted) {
      drafts.value = drafts.value.filter(d => d.id !== id)
      trash.value.unshift(result)
      scrollPositions.delete(id)
      if (tabs.value.includes(id)) close(id)
      recentlyClosed.value = recentlyClosed.value.filter(tab => tab !== id)
      if (lastDraft.value === id) lastDraft.value = ''
    } else {
      const current = drafts.value.find(d => d.id === id)
      if (current) Object.assign(current, result)
      else {
        trash.value = trash.value.filter(d => d.id !== id)
        drafts.value.unshift(result)
        open(id)
      }
    }
    return result
  }
  const location = ref('当前浏览器的本地存储')
  const ready = ref(false)
  async function init() {
    initDrafts()
    let pendingFiles=0
    try {
      if (native) location.value = await invoke<string>('storage_path')
      if (native) {
        const data = await invoke<(Entry|LegacyFile)[]>('entries')
        rows.value=data.map(item=>{
          if (!('pendingFile' in item)) return item
          pendingFiles++
          return recovered(item)
        })
      } else {
        const db = await browserDb!
        const byId = new Map<string,Entry>()
        if (import.meta.env.MODE !== 'desktop') {
          const { previewPapers } = await import('./previewPapers')
          for (const {url,...paper} of previewPapers) {
            if (url) previewUrls.set(paper.id,url)
            byId.set(paper.id,paper)
          }
        }
        const tx=db.transaction(['entries','files'],'readonly')
        const [saved,keys]:[Entry[],IDBValidKey[]]=await Promise.all([tx.objectStore('entries').getAll(),tx.objectStore('files').getAllKeys()])
        const stored = new Set(keys)
        const claimed = new Set<string>()
        for (const item of saved) {
          // Old demo attachments lived only in the application bundle.
          if (retiredIds.includes(item.id) && !stored.has(item.id)) {
            await db.delete('entries',item.id)
            continue
          }
          byId.set(item.id, item)
          for(const file of filesOf(item)) claimed.add(file.blobId)
        }
        for (const id of stored) {
          if (typeof id!=='string' || claimed.has(id) || byId.has(id)) continue
          const data: ArrayBuffer | undefined=await db.get('files',id)
          if (!data?.byteLength) continue
          const pdf=new TextDecoder().decode(data.slice(0,1024)).includes('%PDF-')
          byId.set(id,recovered({id,size:data.byteLength,pendingFile:pdf?'pdf':'csv'}))
          pendingFiles++
        }
        rows.value = [...byId.values()]
      }
      const first = items.value.find(s=>s.kind==='pdf')
      if (!preferences.value.startInLibrary && first && !request) await open(first.id, false)
      ready.value = true
      if (pendingFiles) notify('已找回 '+pendingFiles+' 个旧版附件，见「待整理附件」')
    } catch { notify('本地资料库打开失败，请检查存储权限后重试') }
  }
  // Keep all storage mutations ordered, and publish the Vue changes only after commit.
  let queue: Promise<void> = Promise.resolve()
  function serial<T>(job:()=>Promise<T>):Promise<T> {
    const run = queue.then(job)
    queue = run.then(()=>{},()=>{})
    return run
  }
  async function commit(updates: Entry[], attachment?:{blobId:string;bytes:ArrayBuffer}) {
    if (!ready.value) throw Error('本地资料库未就绪')
    if (!updates.length) return
    await saveItems(updates, attachment)
    const byId = new Map(rows.value.map(item=>[item.id,item]))
    const added: Entry[] = []
    for (const {url,...record} of updates) {
      const existing = byId.get(record.id)
      if (existing) Object.assign(existing,record)
      else added.push(record)
    }
    if (added.length) rows.value.push(...added)
  }
  function saveAll(updates: Entry[]) {
    return serial(()=>commit(updates))
  }
  function change(list:Entry[], update:(item:Entry)=>Entry) {
    return serial(()=>commit(list.map(item=>update(references.value.get(item.id) || item))))
  }
  function edit(item: Entry) { return saveAll([item]) }
  async function toggleStar(item:Entry) {
    try {await change([item], current=>({...current, star:!current.star}))}
    catch {notify('星标未保存，请检查存储空间')}
  }
  async function addToFolder(list:Entry[], folder:string) {
    await change(list, item=>place(item,[...foldersOf(item),folder]))
    notify('已将 ' + list.length + ' 条文献加入「' + folder + '」')
  }
  async function removeFromFolder(list:Entry[], folder:string) {
    await change(list, item=>place(item,foldersOf(item).filter(p=>p!==folder)))
    if (!folders.value.includes(folder)) folders.value.push(folder)
    notify('已移出「'+folder+'」，文献和附件均已保留')
  }
  function discardTabs(ids: Set<string>) {
    const old = tabs.value.filter(id=>ids.has(id))
    if (ids.has(active.value)) open('library')
    for (const id of old) close(id)
    recentlyClosed.value = recentlyClosed.value.filter(id=>!ids.has(id))
  }
  async function recycle(list:Entry[], restore = false) {
    const ids = new Set(list.flatMap(i=>[i.id,...filesOf(i).map(f=>fileTab(i,f))]))
    await change(list,item=>({...item,trashedAt:restore ? undefined : Date.now()}))
    if (!restore) discardTabs(ids)
    notify('已' + (restore?'恢复 ':'移入文献回收站 ') + list.length + ' 条')
  }
  async function merge(a:Entry,b:Entry,prefer:MetaField[]) {
    await serial(async()=>{
      const primary = references.value.get(a.id), other = references.value.get(b.id)
      if (!primary || !other || primary.id === other.id || primary.trashedAt || other.trashedAt) throw Error('文献状态已更改，请重新选择')
      const combined = combine(primary,other,prefer,true)
      const note = notes.value[other.id]?.trim()
      if (note) combined.extracts!.push({origin:'合并前笔记 · '+other.name,text:note})
      const closed = new Set([other.id,...filesOf(other).map(f=>fileTab(other,f))])
      await commit([combined,{...other,mergedInto:primary.id}])
      discardTabs(closed)
    })
    notify('已合并，旧稿引用、文件夹、标签和附件均已保留')
  }
  function attach(work: Entry, name: string, kind: Attachment['kind'], bytes: ArrayBuffer) {
    return serial(async()=>{
      const problem = fileProblem(bytes,kind)
      if (problem) throw Error(problem)
      const hash = await sha256(bytes)
      const files = filesOf(work)
      for (const file of files) {
        if (file.size === bytes.byteLength && await digest(file) === hash) {
          await commit([work])
          return {work, reused:true}
        }
      }
      const blobId = crypto.randomUUID()
      const updated = setFiles(work,[...files,{blobId,name,kind,size:bytes.byteLength,digest:hash}])
      await commit([updated],{blobId,bytes})
      return {work:updated,reused:false}
    })
  }
  async function preferFile(work:Entry, file:Attachment) {
    const ids = new Set(filesOf(work).map(f=>fileTab(work,f)))
    await change([work], w=>setFiles(w,[file,...filesOf(w).filter(f=>f.blobId !== file.blobId)]))
    discardTabs(ids)
    notify('已设为首选附件')
  }
  let request = 0
  async function open(id:string, markRead=true) {
    const serial = ++request
    if (isManuscript(id)) {
      if (id !== sampleId) {
        if (!drafts.value.some(d => d.id === id)) { notify('找不到这篇论文'); return }
        lastDraft.value = id
      }
    } else if (id !== 'library') {
      const work = workFor(id)
      if (work && !fileIndex.value.has(id)) id = work.id
      const item = viewFor(id)
      if (!item) {notify('在文献库中找不到此条目');return}
      if (!item.url && item.kind!=='record') {
        try {
          const bytes = await readFile(item.blobId || item.id)
          const url = URL.createObjectURL(new Blob([bytes],{type:item.kind === 'pdf' ? 'application/pdf' : 'text/csv'}))
          if (serial!==request) {URL.revokeObjectURL(url);return}
          openUrls.value.set(id,url)
        } catch {if (serial === request) notify('读取文件失败，请检查本地资料库');return}
      }
      docId.value = id
      if (markRead && preferences.value.markRead && item.unread && work) change([work], w=>({...w,unread:false})).catch(()=>notify('阅读状态未保存'))
    }
    if (id!=='library' && !tabs.value.includes(id)) {
      recentlyClosed.value = recentlyClosed.value.filter(tab => tab !== id)
      const firstPaper = tabs.value.findIndex(isManuscript)
      if (isManuscript(id) || firstPaper < 0) tabs.value.push(id)
      else tabs.value.splice(firstPaper,0,id)
    }
    if (pending.value?.target !== id) pending.value = undefined
    active.value = id
  }
  function close(id: string, scope: 'one' | 'others' | 'right' | 'all' = 'one') {
    const index = tabs.value.indexOf(id)
    if (scope !== 'all' && index < 0) return
    const closed = new Set(tabs.value.filter((tab, i) => {
      if (scope === 'all') return true
      if (scope === 'others') return tab !== id
      if (scope === 'right') return i > index
      return tab === id
    }))
    if (!closed.size) return
    // Apply the whole change before switching views, including cancelling stale file reads.
    request++
    const kept = tabs.value.filter(tab => !closed.has(tab))
    tabs.value = kept
    if (closed.has(docId.value)) docId.value = ''
    if (pending.value && closed.has(pending.value.target)) pending.value = undefined
    const history = [...recentlyClosed.value, ...closed].filter(tab => tab !== active.value)
    if (closed.has(active.value)) history.push(active.value)
    recentlyClosed.value = history.slice(-20)
    if (closed.has(active.value) || (scope === 'others' && active.value !== id)) {
      const adjacent = kept[index - 1] || kept[index]
      const neighbor = isManuscript(id) && !isManuscript(adjacent || '')
        ? kept.find(isManuscript) || adjacent : adjacent
      const next = scope === 'one' ? neighbor : scope === 'all' ? 'library' : id
      open(next || 'library')
    }
    for (const id of closed) {
      const url = openUrls.value.get(id)
      if (url) URL.revokeObjectURL(url)
      openUrls.value.delete(id)
    }
  }
  function reopen() {
    const id = recentlyClosed.value.at(-1)
    if (id) return open(id)
  }
  function cite(source: string, target: string) {
    if (!drafts.value.some(d => d.id === target)) return
    pending.value = { source, target }
    open(target)
  }
  return {
    items, bin, notes, folders, projects, searches, active, current, currentWork, docId, tabs, pending, location, message, ready,
    init, edit, toggleStar, open, close, canReopen, reopen, cite, notify, saveAll, change, references, workFor, viewFor,
    addToFolder, removeFromFolder, recycle, merge, attach, preferFile, digest, readFile,
    drafts, trash, activeDraft, lastDraft, addDraft, loadDraft, saveDraft, copyDraft, updateDraft, scrollPositions,
  }
})
