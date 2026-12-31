<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import {
  ArrowDown, ArrowUp, BookmarkPlus, Check, ChevronDown, Copy, FileText, Languages,
  ArrowLeft, ChartNoAxesCombined, ListChecks, PanelsTopLeft, Settings2, SlidersHorizontal, Sparkles, SquareStop, Trash2, X,
  PenLine, Replace, TextCursorInput, WandSparkles, Minimize2,
} from 'lucide-vue-next'
import { activeModel as model, modelRevision, preferences } from './settings'
import { messagesFor, questionForChunks, workspaceMessages, type Message } from './preferences'
import { draftBlocks, selectedRecords, textBlocks, type ChatItem, type WriteRequest, type WritingContext } from './assistantWriting'
import { loadChatSession, saveChatSession, type ChatTurn } from './parsedStore'
import type { ContextChunk } from './mineru'
import type { Entry } from './types'
import ChatMarkdown from './ChatMarkdown.vue'
import { exampleMarkdown, panelExamples } from './panelExamples'

const props = defineProps<{
  item: ChatItem
  writer?: WritingContext
  records: Entry[]
  focusId: number
  destination: string
  mode: 'ask' | 'translate'
  page: number
  context: string
  selected: boolean
  chunks: ContextChunk[]
  hasParsed: boolean
}>()
const emit = defineEmits<{
  close: []
  settings: []
  jump: [blockId: string]
  uncheck: [blockId: string]
  clearChecked: []
  excerpt: [text: string]
  write: [id:string, request:WriteRequest]
  activity: [id:string, busy:boolean]
}>()

const native = isTauri()
const shortcut = navigator.platform.includes('Mac') ? '⌘L' : 'Ctrl+L'
const panelVersion = ref(0)
const problem = ref('')
const sending = ref(false)
watch(sending, busy => emit('activity', props.item.id, busy))
const turns = ref<ChatTurn[]>([])
const question = ref('')
const editor = ref<HTMLTextAreaElement>()
const demo = ref(false)
const sample = ref(0)
const answers = new Map<string,InstanceType<typeof ChatMarkdown>>()
const starters = [
  { name:'调参数', icon:SlidersHorizontal, prompt:'选出这段中最关键的公式，用一个带滑杆的交互面板演示参数怎样影响结果。请标明示例数据，并解释变化原因。' },
  { name:'对比结果', icon:ChartNoAxesCombined, prompt:'用交互图表比较文中的实验结果，标出指标、单位和原文依据。如果数据不足，请说明需要补充哪些内容。' },
  { name:'出题自测', icon:ListChecks, prompt:'请先分步讲解这段的核心思路，再根据原文生成一道可以点击选项、查看解析的交互自测题。' },
]
const result = ref('')
const original = ref(false)
const stream = ref<HTMLElement>()
const following = ref(true)
const streamingId = ref('')
const copied = ref('')
const translating = computed(() => props.mode === 'translate' && !props.hasParsed)
const writing = computed(() => props.item.kind === 'draft')
const library = computed(() => props.item.kind === 'library')
const workspace = computed(() => writing.value || library.value)
const contextMode = ref<'auto'|'draft'|'none'>('auto')
const edit = shallowRef<{turn:string; anchor:symbol; label:string}>()
const picked = shallowRef<{turn:string; text:string}>()
const writeStarters = [
  { name:'润色', icon:WandSparkles, prompt:'请润色这段学术文本，增强逻辑和可读性，保持原意、术语和语言不变。只输出修改后的段落。' },
  { name:'精简', icon:Minimize2, prompt:'请精简这段文字，去掉重复表述，保留关键事实和限定条件。只输出精简后的段落。' },
  { name:'续写', icon:PenLine, prompt:'请沿用原文的语言和学术风格续写下一段，衔接上下文，不虚构实验结果或引用。只输出新增内容。' },
]
const writingSample = 'Self-attention lets each token draw information from the entire sequence. The resulting representation depends on both the token itself and the context in which it appears.'
const localScope = computed(() => library.value
  ? props.records.length ? '勾选的 ' + props.records.length + ' 篇题录' : '勾选题录'
  : props.writer?.selection ? '选中' + (props.writer.field || '正文') : props.writer?.field || '当前段落')
const noSource = computed(() => workspace.value && !excerpt.value)
const insertLabel = computed(() => writing.value ? props.writer?.insert || '插入正文' : props.destination)
const replaceLabel = computed(() => edit.value && edit.value.anchor === props.writer?.anchor ? edit.value.label : '')

const checkedChars = computed(() => props.chunks.reduce((sum, c) => sum + c.markdown.length, 0))
const fallbackText = computed(() => {
  if (workspace.value) {
    if (contextMode.value === 'none') return ''
    if (library.value) return selectedRecords(props.records,preferences.value.limit)
    return (contextMode.value === 'draft' ? props.writer?.paper() : props.writer?.text)?.trim() || ''
  }
  if (props.hasParsed) return props.item.summary?.trim() || props.item.title || props.item.name
  return props.context.trim()
})
const excerpt = computed(() => fallbackText.value.slice(0, preferences.value.limit))
const clipped = computed(() => {
  if (props.chunks.length) return checkedChars.value > Math.max(preferences.value.limit, 12000)
  return fallbackText.value.length > excerpt.value.length
})
const scope = computed(() => {
  if (workspace.value) return noSource.value ? '仅提问' : contextMode.value === 'draft' ? '本篇稿件' : localScope.value
  if (props.chunks.length) return `已选 ${props.chunks.length} 段`
  if (props.hasParsed) return '题录摘要'
  if (props.selected) return '选中段落'
  if (props.item.kind === 'pdf') return '第 ' + props.page + ' 页'
  return props.item.kind === 'csv' ? '表格预览' : '题录摘要'
})
const canSend = computed(() => {
  if (!native || !model.value || sending.value || (writing.value && !props.writer)) return false
  if (translating.value) return !!excerpt.value
  return !!question.value.trim() && (workspace.value || props.chunks.length > 0 || !!excerpt.value)
})
const host = computed(() => model.value ? new URL(model.value.base).host : '')
const title = computed(() => translating.value ? '翻译' : writing.value ? '写作助手' : 'AI 助手')
const needsKey = computed(() => native && preferences.value.auth === 'session' && !model.value)
const contextText = computed(() => props.chunks.length
  ? props.chunks.map(c => `[${c.blockId}] ${c.markdown}`).join('\n\n')
  : excerpt.value)

let generation = 0
let activeRequest: {id:string; stop:()=>void} | undefined
let copyTimer: number | undefined

async function hydrateSession(docId: string) {
  const ticket = generation
  const saved = await loadChatSession(docId)
  if (props.item.id !== docId || ticket !== generation) return
  turns.value = saved?.messages ? saved.messages.slice(-60) : []
  await nextTick()
  revealReply()
}

function persistSession() {
  if (translating.value) return
  const docId = props.item.id
  void saveChatSession(docId, {
    docId,
    messages: turns.value.slice(-60),
    updatedAt: Date.now(),
  }).catch(() => {
    if (docId === props.item.id) problem.value = '本次对话未能保存在本机，请复制需要保留的内容。'
  })
}

onMounted(() => {
  void hydrateSession(props.item.id)
  if (props.focusId) focusInput()
})

onActivated(() => {
  document.addEventListener('selectionchange', readSelection)
  if (following.value) void nextTick(revealReply)
})

onDeactivated(() => {
  document.removeEventListener('selectionchange', readSelection)
  picked.value = undefined
})

function closePanel() {
  // Reset temporary chart controls, retaining questions and pending streams.
  if (!sending.value) panelVersion.value++
  sample.value = 0
  original.value = false
  demo.value = false
  emit('close')
}

function focusInput() {
  demo.value = false
  void nextTick(() => { if (editor.value?.isConnected) editor.value.focus({preventScroll:true}) })
}
watch(() => props.focusId, focusInput)

watch(() => props.item.id, id => {
  stopStreaming()
  generation++
  demo.value = false
  streamingId.value = ''
  sending.value = false
  problem.value = ''
  result.value = ''
  original.value = false
  turns.value = []
  void hydrateSession(id)
})

watch([() => modelRevision.value, translating, () => translating.value ? preferences.value.translation : preferences.value.reply], () => {
  stopStreaming()
  generation++
  demo.value = false
  streamingId.value = ''
  sending.value = false
  result.value = problem.value = copied.value = ''
  original.value = false
  void nextTick(scrollBottom)
})

onBeforeUnmount(() => {
  document.removeEventListener('selectionchange', readSelection)
  if (sending.value) emit('activity', props.item.id, false)
  stopStreaming()
  generation++
  clearTimeout(copyTimer)
})

function stopStreaming() {
  if (!activeRequest) return
  const partial = turns.value.find(t => t.id === streamingId.value)
  if (partial) partial.stopped = true
  const {id,stop} = activeRequest
  activeRequest = undefined
  stop()
  if (native) void invoke('cancel_chat', { requestId: id }).catch(() => {})
}

function clearHistory() {
  stopStreaming()
  generation++
  turns.value = []
  edit.value = undefined
  problem.value = ''
  persistSession()
}

function scrollBottom() {
  if (!stream.value) return
  following.value = true
  stream.value.scrollTop = stream.value.scrollHeight
}

function trackScroll() {
  const el = stream.value
  if (el) following.value = el.scrollHeight - el.clientHeight - el.scrollTop < 36
}

function revealReply() {
  const el = stream.value
  if (!el) return
  // A tall interactive card can replace one line of streaming status. Keep
  // the controls in view instead of landing below them at the last answer.
  const panel = el.querySelector<HTMLElement>('.pm-turn.assistant:last-child .generated-panel')
  if (panel && panel.offsetHeight > el.clientHeight - 28) {
    el.scrollTop += panel.getBoundingClientRect().top - el.getBoundingClientRect().top - 12
    trackScroll()
  } else scrollBottom()
}

async function toggleContext() {
  original.value = !original.value
  await nextTick()
  if (original.value && stream.value) stream.value.scrollTop = 0
  else scrollBottom()
}

async function prefill(text:string) {
  if (sending.value || !model.value || translating.value) return
  demo.value = false
  question.value = question.value.trim() ? question.value.trimEnd() + '\n' + text : text
  await nextTick()
  editor.value?.focus()
  editor.value?.setSelectionRange(question.value.length, question.value.length)
}

function rememberAnswer(id:string, el:unknown) {
  if (el) answers.set(id,el as InstanceType<typeof ChatMarkdown>)
  else answers.delete(id)
}

function turnText(turn:ChatTurn) {
  return answers.get(turn.id)?.asMarkdown() || turn.content
}

function readSelection() {
  picked.value = undefined
  const selection = window.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed || !stream.value?.contains(selection.anchorNode)) return
  const range = selection.getRangeAt(0)
  const node = range.commonAncestorContainer
  const rendered = (node instanceof Element ? node : node.parentElement)?.closest('.chat-markdown')
  const turn = rendered?.parentElement?.dataset.reply
  if (!rendered || !turn || turn === streamingId.value) return
  // Do not collect button labels, formula accessibility text or chart controls.
  for (const element of rendered.querySelectorAll('button,.chat-block,.generated-panel,.katex')) {
    if (range.intersectsNode(element)) return
  }
  const text = selection.toString().trim()
  if (text) picked.value = {turn, text}
}

function writeTurn(turn: ChatTurn, replace = false) {
  const portion = picked.value?.turn === turn.id ? picked.value.text : ''
  if (portion) window.getSelection()?.removeAllRanges()
  write(portion || turnText(turn), replace, !!portion)
}

function write(text:string, replace = false, literal = false) {
  if (writing.value && !props.writer?.editable) return
  try {
    const blocks = literal ? textBlocks(text) : draftBlocks(text)
    if (!blocks.length) { problem.value = '这条回复没有可写入的正文。'; return }
    emit('write',props.item.id,{
      blocks, mode:replace ? 'replace' : writing.value ? 'insert' : 'append',
      anchor:replace ? edit.value?.anchor : undefined,
    })
  } catch {
    problem.value = '无法转换这段内容，请复制需要的文字。'
  }
}

function sendKey(event: KeyboardEvent) {
  if (event.isComposing || event.shiftKey || event.altKey) return
  if (workspace.value || event.metaKey || event.ctrlKey) {
    event.preventDefault()
    if (!event.repeat) void submit()
  }
}

async function submit() {
  const text = question.value.trim()
  if (!canSend.value || !model.value || demo.value) return
  sending.value = true
  original.value = false
  problem.value = ''
  const ticket = ++generation

  if (translating.value) {
    const messages = messagesFor(preferences.value, excerpt.value, undefined, [])
    try {
      const answer = await invoke<string>('chat', { ...model.value, messages })
      if (ticket !== generation) return
      result.value = answer
      await nextTick()
      if (stream.value) stream.value.scrollTop = 0
    } catch (error) {
      if (ticket !== generation) return
      problem.value = typeof error === 'string' ? error : '翻译失败，请检查接口设置。'
    } finally {
      if (ticket === generation) sending.value = false
    }
    return
  }

  const historyMessages: Message[] = turns.value
    .filter(t => t.content.trim().length > 0)
    .slice(-16)
    .map(t => ({ role: t.role, content: preferences.value.generativeUI ? t.content : turnText(t) }))

  const prompt = props.chunks.length ? questionForChunks(preferences.value, props.chunks, text, historyMessages) : null
  const messages = workspace.value
    ? workspaceMessages(preferences.value,writing.value,scope.value,excerpt.value,text,historyMessages)
    : prompt?.messages ?? messagesFor(preferences.value, excerpt.value, text, historyMessages)
  const contextLabels = prompt?.sourceIds ?? [scope.value]

  const userTurn: ChatTurn = {
    id: crypto.randomUUID(),
    role: 'user',
    content: text,
    createdAt: Date.now(),
    contextLabels,
  }
  const assistantTurn = reactive<ChatTurn>({
    id: crypto.randomUUID(),
    role: 'assistant',
    content: '',
    createdAt: Date.now(),
    generative: preferences.value.generativeUI,
    contextLabels,
  })
  streamingId.value = assistantTurn.id
  // Never persist editor positions. After an edit, a move or a tab change a
  // completed suggestion may still be inserted, but cannot replace new text.
  const target = props.writer
  edit.value = target && contextMode.value === 'auto' && !target.protected && !clipped.value && !!excerpt.value
    ? {turn:assistantTurn.id, anchor:target.anchor, label:target.selection ? '替换选区' : '替换' + (target.field || '本段')} : undefined
  if (contextMode.value === 'draft') contextMode.value = 'auto'
  turns.value.push(userTurn, assistantTurn)
  question.value = ''
  await nextTick()
  if (ticket !== generation) return
  scrollBottom()

  const requestId = crypto.randomUUID()
  // Let the reader continue immediately even when the provider has stalled
  // between chunks. The native cancellation can finish independently.
  const stopped = new Promise<never>((_,reject) => {
    activeRequest = { id:requestId, stop:() => reject('已停止生成') }
  })
  const onEvent = new Channel<{ event: 'delta' | 'done'; data?: string }>()
  // A provider may send a separate delta for each glyph. Commit at most
  // once per frame, and never pull the reader down after they scrolled up.
  let pending = ''
  let frame: number | undefined
  function flush() {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
    if (!pending || ticket !== generation) return
    assistantTurn.content += pending
    pending = ''
    void nextTick(() => {
      if (ticket === generation && following.value) revealReply()
    })
  }
  onEvent.onmessage = msg => {
    if (ticket !== generation || requestId !== activeRequest?.id) return
    if (msg.event === 'delta' && msg.data) {
      pending += msg.data
      if (frame === undefined) frame = requestAnimationFrame(flush)
    }
  }

  try {
    const response = invoke<string>('chat_stream', {
      requestId,
      ...model.value,
      messages,
      onEvent,
    })
    const answer = await Promise.race([response,stopped])
    if (ticket !== generation) return
    if (activeRequest?.id !== requestId) throw '已停止生成'
    // IPC can settle before the last channel event arrives. The native
    // result contains the entire message, including any trailing deltas.
    if (answer) {
      pending = ''
      assistantTurn.content = answer
    }
  } catch (error) {
    if (ticket !== generation) return
    flush()
    const msg = typeof error === 'string' ? error : '请求失败，请检查接口设置。'
    if (msg === '已停止生成') {
      assistantTurn.stopped = true
      if (!assistantTurn.content.trim()) {
        turns.value = turns.value.filter(t => t.id !== assistantTurn.id)
      }
    } else {
      if (!assistantTurn.content.trim()) {
        turns.value = turns.value.filter(t => t.id !== assistantTurn.id && t.id !== userTurn.id)
        question.value = text
      } else assistantTurn.stopped = true
      problem.value = msg
    }
  } finally {
    if (activeRequest?.id === requestId) activeRequest = undefined
    flush()
    if (ticket === generation) {
      streamingId.value = ''
      sending.value = false
      persistSession()
      await nextTick()
      if (following.value) revealReply()
    }
  }
}

async function copy(text: string, marker = text) {
  try {
    await navigator.clipboard.writeText(text)
    copied.value = marker
    clearTimeout(copyTimer)
    copyTimer = window.setTimeout(() => { copied.value = '' }, 1500)
  } catch {
    problem.value = '无法使用剪贴板，请选中文字后复制。'
  }
}

function saveToNote(turn: ChatTurn) {
  const refs = turn.contextLabels?.length ? `（${turn.contextLabels.join(', ')}）` : ''
  emit('excerpt', `AI 解答${refs}：\n${turnText(turn).trim()}`)
}
</script>

<template>
  <aside class="pm-assistant" :class="{ 'pm-workspace':workspace }" :aria-label="title">
    <header>
      <Languages v-if="translating" />
      <Sparkles v-else />
      <strong>{{ title }}</strong>
      <button v-if="!translating" type="button" class="pm-demo-switch" :aria-pressed="demo"
        :disabled="sending" @click="demo = !demo">
        <ArrowLeft v-if="demo"/><PanelsTopLeft v-else/>{{ demo ? '返回对话' : writing ? '写作示例' : '交互示例' }}
      </button>
      <button v-if="!demo && !translating && turns.length" type="button" title="清空当前对话" aria-label="清空当前对话" :disabled="sending" @click="clearHistory">
        <Trash2 />
      </button>
      <button type="button" title="模型设置" aria-label="模型设置" aria-haspopup="dialog" @click="emit('settings')"><Settings2 /></button>
      <button type="button" title="关闭" aria-label="关闭" @click="closePanel"><X /></button>
    </header>

    <div v-if="demo && !writing" class="pm-demo-tabs" role="group" aria-label="交互示例类型">
      <button v-for="(item,i) in panelExamples" :key="item.label" type="button"
        :aria-pressed="sample === i" @click="sample = i">{{ item.label }}</button>
    </div>
    <div v-if="demo && writing" class="pm-chat-scroll pm-demo">
      <div class="pm-chat-label">写作示例 · 续写</div>
      <p>Write a short paragraph explaining how self-attention uses context.</p>
      <ChatMarkdown :markdown="writingSample"/>
      <div class="pm-apply">
        <button class="insert-reply" :disabled="!writer?.editable" @mousedown.prevent @click="write(writingSample)"><TextCursorInput/>{{ insertLabel }}</button>
      </div>
      <small>本地示例 · 点击后写入当前稿件，可撤销</small>
    </div>
    <div v-else-if="demo" :key="sample" class="pm-chat-scroll pm-demo">
      <div class="pm-chat-label">提问示例</div>
      <p>{{ panelExamples[sample].question }}</p>
      <ChatMarkdown :markdown="exampleMarkdown(sample)" panels/>
      <small>本地示例 · 无需模型，不发送数据，不计入对话</small>
    </div>
    <div v-show="!demo" class="pm-context-panel">
      <button type="button" class="pm-chat-source" :aria-expanded="original" :title="original ? '收起上下文预览' : '展开上下文预览'" @click="toggleContext">
        <FileText />
        <span>
          <b>{{ item.title || item.name }}</b>
          <small>
            <template v-if="noSource">未附带{{ writing ? '稿件内容' : '文献内容' }}</template>
            <template v-else-if="chunks.length">{{ scope }} · {{ checkedChars }} 字{{ clipped ? '（超限将截断）' : '' }}</template>
            <template v-else>{{ scope }} · {{ clipped ? '前 ' : '' }}{{ excerpt.length }} 字</template>
          </small>
        </span>
        <ChevronDown />
      </button>

      <div v-if="workspace" class="pm-scope" role="group" aria-label="发送范围">
        <button :aria-pressed="contextMode==='auto'" @click="contextMode='auto'">{{ localScope }}</button>
        <button v-if="writing" :aria-pressed="contextMode==='draft'" title="本次附带标题、摘要、关键词和正文，发送后恢复原范围"
          @click="contextMode='draft'">本篇稿件</button>
        <button :aria-pressed="contextMode==='none'" @click="contextMode='none'">{{ writing ? '不附原文' : '不附题录' }}</button>
      </div>

      <div v-if="chunks.length" class="pm-chip-bar">
        <div class="pm-chips">
          <span v-for="chunk in chunks.slice(0, 12)" :key="chunk.blockId" class="pm-chip">
            <button type="button" class="pm-chip-jump" :title="'跳转到 ' + chunk.blockId + ' · ' + chunk.section" @click="emit('jump', chunk.blockId)">
              {{ chunk.blockId }}<template v-if="chunk.page > 0">·p{{ chunk.page }}</template>
            </button>
            <button type="button" class="pm-chip-rm" :aria-label="'移除 ' + chunk.blockId" @click="emit('uncheck', chunk.blockId)"><X /></button>
          </span>
          <span v-if="chunks.length > 12" class="pm-chip-more">+{{ chunks.length - 12 }}</span>
        </div>
        <button type="button" class="pm-clear-chips" @click="emit('clearChecked')">清空</button>
      </div>

    </div>

    <div v-show="!demo" class="pm-chat-body">
    <div ref="stream" class="pm-chat-scroll" aria-live="polite" :aria-busy="sending" @scroll.passive="trackScroll">
      <section v-if="original" class="pm-preview-box">
        <div class="pm-chat-label">
          <span>上下文预览</span>
          <button v-if="contextText" type="button" title="复制上下文" @click="copy(contextText)">
            <Check v-if="copied === contextText" /><Copy v-else />
          </button>
        </div>
        <template v-if="chunks.length">
          <div v-for="chunk in chunks" :key="chunk.blockId" class="pm-ctx-item">
            <small>[{{ chunk.blockId }}<template v-if="chunk.page > 0"> · p.{{ chunk.page }}</template> · {{ chunk.section }}]</small>
            <ChatMarkdown :markdown="chunk.markdown" />
          </div>
        </template>
        <p v-else>{{ excerpt || (workspace ? '本次提问未附带原文。' : '没有可提取的文字。') }}</p>
      </section>

      <section v-if="translating && result">
        <div class="pm-chat-label">
          <span>{{ preferences.translation }}译文</span>
          <button type="button" title="复制译文" aria-label="复制译文" @click="copy(result)"><Check v-if="copied === result" /><Copy v-else /></button>
        </div>
        <ChatMarkdown :markdown="result" />
      </section>

      <section v-else-if="!turns.length && !original" class="pm-empty">
        <template v-if="writing">
          <div class="pm-chat-label">{{ noSource ? '一起写论文' : scope }}</div>
          <p v-if="excerpt" class="pm-chat-quote">{{ excerpt.slice(0, 240) }}{{ excerpt.length > 240 ? '…' : '' }}</p>
          <p class="pm-guide">{{ writer?.protected && contextMode==='auto' ? '这段含引用、公式或图表，只支持插入回复，原文会保留。'
            : '在稿件中放置光标或选中文字，按 ' + shortcut + ' 提问。回复可以直接写入论文，修改后随时撤销。' }}</p>
          <button v-if="!model" type="button" class="pm-chat-more" @click="demo=true">试试插入示例段落 <ArrowUp/></button>
        </template>
        <template v-else-if="library">
          <div class="pm-chat-label">{{ noSource ? '从文献库开始' : '对照已选文献' }}</div>
          <p class="pm-guide">{{ noSource ? '可以直接提问，也可以勾选文献，让 AI 根据题录和摘要对比研究方法、整理综述。' : '可以比较研究方法、整理共同结论。上方可核对即将发送的题录与摘要。' }}</p>
        </template>
        <template v-else-if="translating && !model">
          <div class="pm-chat-label">翻译为{{ preferences.translation }}</div>
          <small>{{ native ? '请先配置模型，再发送原文进行翻译。' : '可在桌面版接入自己的模型翻译原文。' }}</small>
        </template>
        <template v-else-if="hasParsed">
          <div class="pm-chat-label">{{ chunks.length ? '就所选内容提问' : '关于这篇论文' }}</div>
          <p class="pm-guide">
            {{ chunks.length
              ? '可以让 AI 解释公式、对比实验结果。点击回答中的段落编号，回到论文核对原文。'
              : '可以直接围绕摘要提问，也可以在原文旁勾选段落、公式或表格。' }}
          </p>
        </template>
        <template v-else>
          <template v-if="item.summary">
            <div class="pm-chat-label">文献摘要 · 本地</div>
            <p>{{ item.summary }}</p>
          </template>
          <template v-if="excerpt && excerpt !== item.summary">
            <div class="pm-chat-label">{{ selected ? '选中原文' : '原文摘录' }}</div>
            <p class="pm-chat-quote">{{ excerpt.slice(0, 320) }}{{ excerpt.length > 320 ? '…' : '' }}</p>
            <button v-if="excerpt.length > 320" type="button" class="pm-chat-more" @click="original = true">展开原文 <ChevronDown /></button>
          </template>
        </template>
      </section>

      <section v-for="turn in translating ? [] : turns" :key="turn.id" class="pm-turn" :class="turn.role">
        <div class="pm-chat-label">
          <span>
            {{ turn.role === 'user' ? '你' : (model?.model || 'AI 助手') }}
            <small v-if="turn.role === 'user' && turn.contextLabels?.length" class="pm-turn-refs">
              · {{ turn.contextLabels.slice(0, 5).join(', ') }}{{ turn.contextLabels.length > 5 ? ` 等 ${turn.contextLabels.length} 块` : '' }}
            </small>
            <small v-if="turn.stopped" class="pm-turn-stopped">· 已停止</small>
          </span>
          <div v-if="turn.role === 'assistant' && turn.content && streamingId !== turn.id" class="pm-turn-actions">
            <button v-if="!workspace" type="button" title="存入文献批注" @click="saveToNote(turn)"><BookmarkPlus /></button>
            <button type="button" title="复制回复" @click="copy(turnText(turn),turn.id)">
              <Check v-if="copied === turn.id" /><Copy v-else />
            </button>
          </div>
        </div>
        <ChatMarkdown v-if="turn.role === 'user'" :markdown="turn.content"/>
        <div v-else class="pm-answer-body" :data-reply="turn.id">
          <ChatMarkdown v-if="turn.content" :key="panelVersion" :ref="el => rememberAnswer(turn.id,el)"
            :markdown="turn.content" :streaming="streamingId === turn.id"
            :panels="turn.generative === true" :source-ids="turn.contextLabels" :can-follow="!!model && !sending"
            :interactive-refs="!workspace" @jump="emit('jump', $event)" @follow="prefill" />
          <span v-else-if="streamingId === turn.id" class="pm-thinking">正在思考…</span>
          <div v-if="turn.content && !turn.stopped && streamingId !== turn.id" class="pm-apply">
            <button v-if="edit?.turn === turn.id && replaceLabel" class="replace-reply" :disabled="!writer?.editable"
              @mousedown.prevent @click="writeTurn(turn,true)"><Replace/>{{ replaceLabel }}</button>
            <button class="insert-reply" :disabled="writing && !writer?.editable"
              :title="writing ? (writer?.editable ? insertLabel : '返回编辑后写入正文') : destination + ' · 追加到正文末尾'"
              @mousedown.prevent @click="writeTurn(turn)"><TextCursorInput/><span>{{ insertLabel }}</span></button>
            <small v-if="picked?.turn === turn.id" class="pm-picked">仅写入选中的 {{ picked.text.length }} 字</small>
          </div>
        </div>
      </section>
    </div>
    <button v-if="!following && !translating && turns.length" class="pm-chat-bottom" type="button"
      aria-label="回到最新回复" title="回到最新回复" @click="scrollBottom"><ArrowDown /></button>
    </div>

    <footer v-if="!demo && model">
      <small :title="model.base">{{ model.model }} · {{ host }}</small>
      <small>
        发送{{ noSource ? '当前问题' : scope }}{{ !translating && preferences.history && turns.length ? '及对话历史' : '' }}{{ clipped ? '（原文已截断）' : '' }}
      </small>
      <button v-if="translating" type="button" class="pm-chat-primary" :disabled="sending || !excerpt" @click="submit">
        <Languages />{{ sending ? '翻译中…' : result ? '重新翻译' : '翻译为' + preferences.translation }}
      </button>
      <div v-if="writing && excerpt" class="pm-starters pm-writer-starters">
        <button v-for="item in writeStarters" :key="item.name" type="button" :title="item.prompt" :disabled="sending"
          @click="prefill(item.prompt)"><component :is="item.icon"/>{{ item.name }}</button>
      </div>
      <div v-else-if="!workspace && !translating && !turns.length && preferences.generativeUI" class="pm-starters">
        <button v-for="item in starters" :key="item.name" type="button" :title="item.prompt"
          @click="prefill(item.prompt)"><component :is="item.icon"/>{{ item.name }}</button>
      </div>
      <form v-if="!translating" class="pm-chat-question" @submit.prevent="submit">
        <textarea ref="editor" v-model="question" aria-label="输入问题" :readonly="sending" rows="3"
          :placeholder="sending ? '正在回复…' : writing ? '描述想写的内容，或选中正文修改…' : library ? '提问，或勾选文献进行对比…' : chunks.length ? `针对已选的 ${chunks.length} 段提问…` : '输入关于这篇论文的问题…'"
          :title="workspace ? 'Enter 发送，Shift + Enter 换行' : '⌘ / Ctrl + Enter 发送'"
          @keydown.enter="sendKey" />
        <button v-if="sending" type="button" class="pm-chat-stop" title="停止生成" aria-label="停止生成" @click="stopStreaming">
          <SquareStop />
        </button>
        <button v-else type="submit" class="pm-chat-primary" title="发送问题" aria-label="发送问题" :disabled="!canSend">
          <ArrowUp />
        </button>
      </form>
    </footer>
    <footer v-else-if="!demo">
      <small>{{ needsKey ? '请重新填写本次运行的 API 密钥。' : native ? '本地预览 · 未连接模型' : '浏览器仅展示本地内容。桌面版支持自定义模型接口。' }}</small>
      <button v-if="native" type="button" class="pm-chat-primary" @click="emit('settings')"><Settings2 />{{ needsKey ? '填写密钥' : '配置模型' }}</button>
    </footer>
    <p v-if="problem && !demo" class="pm-chat-error" role="alert">{{ problem }}</p>
  </aside>
</template>

<style scoped>
.pm-assistant {
  --edge: #3c4041;
  --soft: #adb2b2;
  --accent: #c2ee32;
  display: flex;
  flex-direction: column;
  flex: none;
  width: clamp(320px, 31vw, 490px);
  height: 100%;
  min-height: 0;
  overflow: hidden;
  border-left: 1px solid var(--edge);
  background: #17191a;
  color: #eef0ef;
  font-size: 14px;
  overflow-wrap: anywhere;
}
.pm-assistant, .pm-assistant * { box-sizing: border-box }
.pm-assistant :is(header, button, .pm-chat-label) { display: flex; align-items: center; gap: 7px }
.pm-assistant header {
  height: 51px;
  flex: none;
  padding: 0 10px 0 16px;
  border-bottom: 1px solid var(--edge);
  background: #141617;
}
.pm-assistant header > svg { color: var(--accent) }
.pm-assistant header strong { flex: 1; font-size: 15px; font-weight: 550 }
.pm-assistant svg { flex: none; width: 16px; height: 16px; stroke-width: 1.75 }
.pm-assistant button {
  justify-content: center;
  min-width: 28px;
  min-height: 28px;
  padding: 0 5px;
  color: inherit;
  cursor: pointer;
  background: none;
  border: none;
  border-radius: 4px;
  font: inherit;
}
.pm-assistant button:hover:enabled { background: #ffffff0e }
.pm-assistant button:disabled { opacity: .48; cursor: default }
.pm-assistant button:focus-visible { outline: 1px solid var(--accent) }
.pm-assistant button.pm-chat-primary {
  min-height: 32px;
  padding: 0 12px;
  font-weight: 550;
  color: #17191a;
  background: var(--accent);
}
.pm-assistant button.pm-chat-primary:hover:enabled { background: #d0fa49 }
.pm-assistant button.pm-chat-stop {
  min-height: 30px;
  padding: 0 8px;
  color: #ffb8a8;
  background: #4e231c;
  border: 1px solid #8a3d31;
}
.pm-assistant button.pm-chat-stop:hover { background: #6b2e24 }
.pm-assistant small { display: block; color: var(--soft); font-size: 12px; line-height: 1.55 }
.pm-assistant button.pm-demo-switch { font-size:12px; color:#c3caca; gap:5px; padding:0 7px; border-radius:6px; background:#222627 }
.pm-assistant button.pm-demo-switch[aria-pressed=true] { color:#d6f481; background:#c2ee3212 }
.pm-demo-switch svg { width:14px; height:14px }
.pm-demo-tabs { display:flex; gap:6px; padding:10px 14px; border-bottom:1px solid #34393a }
.pm-demo-tabs button { flex:1; font-size:13px; color:#aeb5b6; border-radius:6px; min-height:30px }
.pm-demo-tabs button[aria-pressed=true] { color:#f0f4f3; background:#323738 }
.pm-demo > .pm-chat-label { color:#aeb7b9; margin-bottom:2px }
.pm-demo > p { font-size:15px; padding-bottom:14px }
.pm-demo > small { text-align:center; margin-top:14px; color:#9da8a8; font-size:11.5px }

.pm-context-panel { flex: none; border-bottom: 1px solid var(--edge); background: #151718 }
.pm-assistant button.pm-chat-source {
  width: 100%;
  justify-content: flex-start;
  text-align: left;
  gap: 10px;
  padding: 12px 16px;
  border-radius: 0;
}
.pm-chat-source > svg { color: var(--soft) }
.pm-chat-source[aria-expanded="true"] svg:last-child { transform: rotate(180deg) }
.pm-chat-source span { flex: 1; min-width: 0 }
.pm-chat-source b { display: block; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.pm-chat-source small { margin-top: 2px }
.pm-assistant.pm-workspace { width:clamp(328px,28vw,432px) }
.pm-workspace .pm-chat-source { padding-bottom:9px }
.pm-workspace .pm-guide { margin-top:12px; font-size:13px; color:#b3babb }
.pm-workspace .pm-chat-quote { color:#dde0dd; border-color:#818d57; line-height:1.65; font-size:14px }
.pm-scope { display:flex; align-items:center; gap:4px; padding:0 13px 12px }
.pm-assistant .pm-scope button { padding:0 10px; min-height:27px; font-size:12px; border-radius:6px; color:#b8bebe; background:#212425 }
.pm-assistant .pm-scope button[aria-pressed=true] { background:#c2ee3210; color:#d6f481; box-shadow:inset 0 0 0 1px #bbd67540 }
.pm-apply { display:flex; align-items:center; flex-wrap:wrap; gap:8px; margin-top:13px }
.pm-assistant .pm-apply button { min-height:30px; font-size:13px; gap:6px; padding:0 10px; border-radius:6px; max-width:100% }
.pm-apply button span { overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
.pm-apply button svg { width:14px; height:14px }
.pm-apply .pm-picked { color:#d6f481; font-size:12px }
.pm-apply .insert-reply { color:#d4ef82; background:#c2ee3210; border:1px solid #bbd67533 }
.pm-apply .replace-reply { color:#1a2210; background:var(--accent) }
.pm-assistant .replace-reply:hover:enabled { background:#d4f87a }
.pm-apply .replace-reply + .insert-reply { color:#e1e6e4; background:#25292a; border:1px solid #3e4547 }
.pm-workspace .pm-apply .insert-reply:hover:enabled { background:#c2ee3222 }
.pm-workspace .pm-writer-starters { gap:6px; margin:10px 0 }
.pm-workspace .pm-chat-more svg { transform:rotate(45deg); width:14px }
.pm-workspace footer small[title] { margin-bottom:2px; color:#c8cecc }
.pm-workspace .pm-chat-question { border-radius:9px }
@media (max-height:680px) {
  .pm-scope { padding:0 10px 7px }
  .pm-workspace .pm-writer-starters { margin:6px 0 }
}

.pm-chip-bar {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 0 14px 10px;
}
.pm-chips { display: flex; flex-wrap: wrap; gap: 5px; flex: 1; min-width: 0 }
.pm-chip {
  display: inline-flex;
  align-items: center;
  border-radius: 5px;
  border: 1px solid #566628;
  background: #c2ee3214;
  color: #d7f774;
  font: 11.5px ui-monospace, "SF Mono", Consolas, monospace;
}
.pm-chip button { min-width: 0; min-height: 21px; padding: 0 5px; font-size: inherit; color: inherit }
.pm-chip .pm-chip-rm { padding: 0 3px; opacity: .75 }
.pm-chip .pm-chip-rm svg { width: 11px; height: 11px }
.pm-chip .pm-chip-rm:hover { opacity: 1; background: #ffffff15 }
.pm-chip-more { font-size: 11.5px; color: var(--soft); align-self: center; padding: 0 4px }
.pm-clear-chips { min-height: 22px !important; font-size: 11.5px !important; color: var(--soft) !important; flex: none }

.pm-chat-body { flex:1; min-height:0; position:relative; display:flex; flex-direction:column }
.pm-assistant button.pm-chat-bottom { position:absolute; bottom:12px; left:50%; transform:translateX(-50%); z-index:2;
  width:32px; height:32px; border-radius:50%; border:1px solid #454b4f; background:#2b3032; box-shadow:0 2px 10px #0005 }
.pm-assistant button.pm-chat-bottom:hover { background:#393f40 }
.pm-chat-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
  padding: 16px clamp(14px,1.28vw,20px) 22px;
  overflow-anchor: none;
  scrollbar-color: #565a5c transparent;
  overscroll-behavior: contain;
}
.pm-chat-scroll section + section { margin-top: 17px; padding-top: 14px; border-top: 1px solid #303435 }
.pm-assistant .pm-chat-label { justify-content: space-between; font-size: 12.5px; line-height: 1.5; color: var(--accent); margin-bottom: 7px }
.pm-turn.user .pm-chat-label { color: #b8c0c2; margin-bottom:4px }
.pm-turn.user .chat-markdown { color:#f1f3f2 }
.pm-answer-body { min-width:0 }
.pm-chat-label > span { display: flex; align-items: center; gap: 4px; flex-wrap: wrap }
.pm-turn-refs { display: inline !important; color: #8c9598 !important; font-size: 11.5px !important }
.pm-turn-stopped { display: inline !important; color: #e2b483 !important; font-size: 11.5px !important }
.pm-turn-actions { display: flex; gap: 2px }
.pm-turn-actions button { min-width: 24px; min-height: 24px; color: var(--soft) }
.pm-turn-actions svg { width: 14px; height: 14px }
.pm-assistant p { white-space: pre-wrap; margin: 0; line-height: 1.75; user-select: text; -webkit-user-select: text }
.pm-guide { color: #c4cac8; font-size: 13.5px }
.pm-ctx-item { margin-top: 10px; padding: 8px 10px; border-radius: 6px; background: #1d2022; border: 1px solid #2f3335 }
.pm-ctx-item small { color: #a9c462; margin-bottom: 4px }
.pm-ctx-item .chat-markdown { font-size: 13px; color: #cfd4d2; max-height: 220px; overflow-y: auto }
.pm-ctx-item .chat-markdown :deep(> *) { flex:none }
.pm-chat-quote { border-left: 2px solid #595f5f; padding-left: 12px; color: #d0d3d1; font-size: 13px }
.pm-assistant button.pm-chat-more { margin-top: 6px; padding: 0; font-size: 12px; color: var(--soft) }
.pm-thinking { color: #9ea6a8; font-size: 13px }

.pm-assistant footer { flex: none; padding: 12px 16px 16px; border-top: 1px solid var(--edge) }
.pm-assistant footer small[title] { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #e8eae9 }
.pm-assistant footer > button, .pm-chat-question { width: 100%; margin-top: 10px }
.pm-starters { display:flex; flex-wrap:wrap; gap:7px; margin-top:10px }
.pm-starters button { border:1px solid #3a4040; color:#d7dddc; gap:5px; padding:0 8px; font-size:12px; border-radius:7px }
.pm-starters button svg { width:13px; height:13px; color:#c6de86 }
.pm-chat-question {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  padding: 8px;
  background: #232627;
  color: inherit;
  border: 1px solid #494e50;
  border-radius: 6px;
}
.pm-chat-question:focus-within { border-color: #83945d }
.pm-chat-question textarea {
  flex: 1;
  min-width: 0;
  background: transparent;
  color: inherit;
  padding: 0;
  border: none;
  font: inherit;
  line-height: 1.55;
  resize: none;
  outline: none;
}
.pm-chat-question button.pm-chat-primary { min-height: 29px; padding: 0 7px }
.pm-assistant .pm-chat-error { padding: 8px 16px 14px; color: #f5ae95; font-size: 13px; margin: 0 }
@media (max-height: 680px) {
  .pm-assistant footer { padding:8px 12px 10px }
  .pm-chat-question { margin-top:6px }
  .pm-chat-question textarea { height:3.1em }
  .pm-assistant button.pm-chat-source { padding:6px 13px }
  .pm-chat-scroll { padding-top:12px }
}
</style>
