<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { ArrowUp, Check, ChevronDown, Copy, FileText, Languages, Settings2, Sparkles, X } from 'lucide-vue-next'
import { activeModel as model, modelRevision, preferences } from './settings'
import { messagesFor } from './preferences'
import type { Entry } from './types'

const props = defineProps<{
  item: Entry
  mode: 'ask' | 'translate'
  page: number
  context: string
  selected: boolean
}>()
const emit = defineEmits<{ close: []; settings: [] }>()
const native = isTauri()
const problem = ref('')
const sending = ref(false)
const history = ref<{ role: 'user' | 'assistant'; content: string }[]>([])
const question = ref('')
const result = ref('')
const original = ref(false)
const stream = ref<HTMLElement>()
const copied = ref('')
const translating = computed(() => props.mode === 'translate')
const excerpt = computed(() => props.context.trim().slice(0, preferences.value.limit))
const clipped = computed(() => props.context.trim().length > excerpt.value.length)
const scope = computed(() => {
  if (props.selected) return '选中段落'
  if (props.item.kind === 'pdf') return '第 ' + props.page + ' 页'
  return props.item.kind === 'csv' ? '表格预览' : '题录摘要'
})
const host = computed(() => model.value ? new URL(model.value.base).host : '')
const title = computed(() => translating.value ? '翻译' : 'AI 助手')
const needsKey = computed(() => native && preferences.value.auth === 'session' && !model.value)

// Never append results from an old connection to a new conversation.
let generation = 0
watch([() => modelRevision.value, () => preferences.value.limit,
  () => translating.value ? preferences.value.translation : preferences.value.reply,
  () => !translating.value && preferences.value.history], () => {
  generation++
  sending.value = false
  history.value = []
  result.value = problem.value = copied.value = ''
})
onBeforeUnmount(() => { generation++ })

async function submit() {
  const text = question.value.trim()
  if (!native || !model.value || sending.value || !excerpt.value || (!translating.value && !text)) return
  sending.value = true
  original.value = false
  problem.value = ''
  const ticket = ++generation
  const messages = messagesFor(preferences.value, excerpt.value, translating.value ? undefined : text, history.value)
  try {
    const answer = await invoke<string>('chat', { ...model.value, messages })
    if (ticket !== generation) return
    if (translating.value) result.value = answer
    else {
      history.value.push({ role: 'user', content: text }, { role: 'assistant', content: answer })
      question.value = ''
    }
    await nextTick()
    if (stream.value) stream.value.scrollTop = translating.value ? 0 : stream.value.scrollHeight
  } catch (error) {
    if (ticket !== generation) return
    problem.value = typeof error === 'string' ? error : '请求失败，请检查接口设置。'
  } finally {
    if (ticket === generation) sending.value = false
  }
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    copied.value = text
    setTimeout(() => { if (copied.value === text) copied.value = '' }, 1500)
  } catch {
    problem.value = '无法使用剪贴板，请选中文字后复制。'
  }
}
</script>

<template>
  <aside class="pm-assistant" :aria-label="title">
    <header>
      <Languages v-if="translating" />
      <Sparkles v-else />
      <strong>{{ title }}</strong>
      <button title="模型设置" aria-label="模型设置" aria-haspopup="dialog" @click="emit('settings')"><Settings2 /></button>
      <button title="关闭" aria-label="关闭" @click="emit('close')"><X /></button>
    </header>

    <button class="pm-chat-source" :aria-expanded="original" :title="original ? '收起原文' : '查看原文'" @click="original = !original">
      <FileText />
      <span><b>{{ item.name }}</b><small>{{ scope }} · {{ clipped ? '前 ' : '' }}{{ excerpt.length }} 字</small></span>
      <ChevronDown />
    </button>
    <div ref="stream" class="pm-chat-scroll" aria-live="polite">
      <section v-if="original">
        <div class="pm-chat-label">原文<button v-if="excerpt" title="复制原文" aria-label="复制原文" @click="copy(excerpt)"><Check v-if="copied === excerpt" /><Copy v-else /></button></div>
        <p>{{ excerpt || '没有可提取的文字。' }}</p>
      </section>
      <section v-if="translating && result">
        <div class="pm-chat-label">
          {{ preferences.translation }}译文
          <button title="复制译文" aria-label="复制译文" @click="copy(result)"><Check v-if="copied === result" /><Copy v-else /></button>
        </div>
        <p>{{ result }}</p>
      </section>
      <section v-else-if="!history.length && !original">
        <template v-if="translating && !model">
          <div class="pm-chat-label">翻译为{{ preferences.translation }}</div>
          <small>{{ native ? '请先配置模型，再发送原文进行翻译。' : '可在桌面版接入自己的模型翻译原文。' }}</small>
        </template>
        <template v-if="!translating && item.summary">
          <div class="pm-chat-label">文献摘要 · 本地</div>
          <p>{{ item.summary }}</p>
        </template>
        <template v-if="excerpt && (translating || excerpt !== item.summary)">
          <div class="pm-chat-label">{{ selected ? '选中原文' : '原文摘录' }}</div>
          <p class="pm-chat-quote">{{ excerpt.slice(0, 320) }}{{ excerpt.length > 320 ? '…' : '' }}</p>
          <button v-if="excerpt.length > 320" class="pm-chat-more" @click="original = true">展开原文 <ChevronDown /></button>
        </template>
      </section>
      <section v-for="(message, i) of history" :key="i">
        <div class="pm-chat-label">{{ message.role === 'user' ? '你' : model?.model }}</div>
        <p>{{ message.content }}</p>
      </section>
      <small v-if="!excerpt">没有可提取的文字。请选中一段文本后重新打开。</small>
    </div>
    <footer v-if="model">
      <small :title="model.base">{{ model.model }} · {{ host }}</small>
      <small>将发送{{ scope }}{{ clipped ? '前 ' : '' }}{{ excerpt.length }} 字{{ translating ? '' : preferences.history ? '及本次对话' : '及当前问题' }}。</small>
      <button v-if="translating" class="pm-chat-primary" :disabled="sending || !excerpt" @click="submit">
        <Languages />{{ sending ? '翻译中…' : result ? '重新翻译' : '翻译为' + preferences.translation }}
      </button>
      <form v-else class="pm-chat-question" @submit.prevent="submit">
        <textarea v-model="question" aria-label="输入问题" :readonly="sending" rows="3" :placeholder="sending ? '等待模型回复…' : '针对这段文字提问'"
          @keydown.ctrl.enter.prevent="submit" @keydown.meta.enter.prevent="submit" />
        <button class="pm-chat-primary" title="发送问题" aria-label="发送问题" :disabled="sending || !excerpt || !question.trim()"><ArrowUp /></button>
      </form>
    </footer>
    <footer v-else>
      <small>{{ needsKey ? '请重新填写本次运行的 API 密钥。' : native ? '本地预览 · 未连接模型' : '浏览器仅展示本地内容。桌面版支持自定义模型接口。' }}</small>
      <button v-if="native" class="pm-chat-primary" @click="emit('settings')"><Settings2 />{{ needsKey ? '填写密钥' : '配置模型' }}</button>
    </footer>
    <p v-if="problem" class="pm-chat-error" role="alert">{{ problem }}</p>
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
  width: min(340px, 32vw);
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
.pm-assistant :is(header, button, .pm-chat-label) { display: flex; align-items: center; gap: 8px }
.pm-assistant header {
  height: 51px;
  flex: none;
  padding: 0 12px 0 18px;
  border-bottom: 1px solid var(--edge);
  background: #141617;
}
.pm-assistant header > svg { color: var(--accent) }
.pm-assistant strong { flex: 1; font-size: 15px; font-weight: 550 }
.pm-assistant svg { flex: none; width: 17px; height: 17px; stroke-width: 1.75 }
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
  min-height: 34px;
  padding: 0 14px;
  font-weight: 550;
  color: #17191a;
  background: var(--accent);
}
.pm-assistant button.pm-chat-primary:hover:enabled { background: #d0fa49 }
.pm-assistant small { display: block; color: var(--soft); font-size: 12px; line-height: 1.65 }
.pm-assistant button.pm-chat-source {
  flex: none;
  justify-content: flex-start;
  text-align: left;
  gap: 10px;
  padding: 15px 18px;
  border-bottom: 1px solid var(--edge);
  border-radius: 0;
}
.pm-chat-source > svg { color: var(--soft) }
.pm-chat-source[aria-expanded="true"] svg:last-child { transform: rotate(180deg) }
.pm-chat-source span { flex: 1; min-width: 0 }
.pm-chat-source b { display: block; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.pm-chat-source small { margin-top: 3px }
.pm-chat-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
  padding: 17px 18px;
  scrollbar-color: #565a5c transparent;
  overscroll-behavior: contain;
}
.pm-chat-scroll section + section { margin-top: 20px; padding-top: 17px; border-top: 1px solid var(--edge) }
.pm-assistant .pm-chat-label { justify-content: space-between; font-size: 13px; line-height: 1.65; color: var(--accent); margin-bottom: 8px }
.pm-chat-label button { color: var(--soft) }
.pm-chat-label svg { width: 15px; height: 15px }
.pm-assistant p { white-space: pre-wrap; margin: 0; line-height: 1.85; user-select: text; -webkit-user-select: text }
.pm-chat-scroll :is(p + .pm-chat-label, small + p) { margin-top: 16px }
.pm-chat-quote { border-left: 2px solid #595f5f; padding-left: 12px; color: #d0d3d1; font-size: 13px }
.pm-assistant button.pm-chat-more { margin-top: 6px; padding: 0; font-size: 12px; color: var(--soft) }
.pm-assistant footer { flex: none; padding: 14px 18px 18px; border-top: 1px solid var(--edge) }
.pm-assistant footer small[title] { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #e8eae9 }
.pm-assistant footer > button, .pm-chat-question { width: 100%; margin-top: 12px }
.pm-chat-question {
  background: #232627;
  color: inherit;
  border: 1px solid #494e50;
  border-radius: 5px;
}
.pm-chat-question { display: flex; align-items: flex-end; gap: 6px; padding: 8px }
.pm-chat-question:focus-within { border-color: #83945d }
.pm-chat-question textarea {
  flex: 1;
  min-width: 0;
  background: transparent;
  color: inherit;
  padding: 0;
  border: none;
  font: inherit;
  line-height: 1.6;
  resize: none;
  outline: none;
}
.pm-chat-question button.pm-chat-primary { min-height: 29px; padding: 0 }
.pm-assistant .pm-chat-error { padding: 8px 18px 15px; color: #f5ae95; font-size: 13px }
</style>
