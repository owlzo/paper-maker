<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import {
  ArrowLeftRight, BookOpen, Check, ChevronDown, CircleCheck, Copy, Expand, Eye, EyeOff, FilePenLine,
  HardDrive, Languages, LibraryBig, LoaderCircle, Plug, Settings, ShieldCheck, Sparkles, X,
} from 'lucide-vue-next'
import { native, useLibrary } from './library'
import { connectionError, defaults, languages, limits, sortOrders, type Preferences, type SettingsPage } from './preferences'
import { activeModel, chatOptions, preferences, savePreferences } from './settings'
const WritingPreferences = defineAsyncComponent(() => import('./WritingPreferences.vue'))

const props = defineProps<{ initial: SettingsPage; fileCount: number; size: string }>()
const emit = defineEmits<{ cancel: []; saved: []; library: [] }>()
const lib = useLibrary()
const pages = [
  { id: 'ai', name: 'AI 模型', icon: Sparkles },
  { id: 'conversation', name: '翻译与对话', icon: Languages },
  { id: 'library', name: '文献库', icon: LibraryBig },
  { id: 'reader', name: 'PDF 阅读', icon: BookOpen },
  { id: 'writing', name: '写作与引用', icon: FilePenLine },
  { id: 'storage', name: '本地存储', icon: HardDrive },
] as const
const resetFields: Partial<Record<SettingsPage, (keyof Preferences)[]>> = {
  conversation: ['translation','reply','limit','history'],
  library: ['startInLibrary','sort','preserveCollections'],
  reader: ['fitPage','thumbnails','markRead'],
  writing: ['template','style','preview','follow','pdfPreview'],
}
const modal = ref<HTMLDialogElement>()
const panel = ref<HTMLElement>()
const page = ref(props.initial)
const title = computed(() => pages.find(item => item.id === page.value)!.name)
const draft = ref({ ...preferences.value })
const key = ref('')
const remember = ref(draft.value.auth === 'system')
const reveal = ref(false)
const hasCredential = computed(() => draft.value.auth !== 'none' && !key.value)
const missingKey = computed(() => hasCredential.value && draft.value.auth === 'session' && !activeModel.value)
const promote = computed(() => hasCredential.value && draft.value.auth === 'session' && !missingKey.value && remember.value)
const changes = computed(() => promote.value || key.value !== '' || JSON.stringify(draft.value) !== JSON.stringify(preferences.value))
const canClear = computed(() => !!(draft.value.base || draft.value.model || key.value || draft.value.auth !== 'none'))
const removesKey = computed(() => preferences.value.auth === 'system' && connection().auth !== 'system')
const mac = navigator.platform.includes('Mac')
const vault = mac ? '系统钥匙串' : '系统凭据管理器'
const keyPlaceholder = computed(() => {
  if (!native) return '请在桌面版中输入密钥'
  if (missingKey.value) return '请重新填写本次运行的密钥'
  if (hasCredential.value) return draft.value.auth === 'system' ? '已保存在' + vault + '，输入可替换' : '本次运行已填写，输入可替换'
  return '不需要认证的接口可留空'
})
const saving = ref(false)
const testing = ref(false)
const tested = ref(false)
const error = ref('')
const copied = ref(false)
const modelStatus = computed(() => {
  if (tested.value) return '连接成功'
  if (testing.value) return '正在测试'
  if (missingKey.value) return '待填写密钥'
  if (!canClear.value) return '未配置'
  const { base, model, auth } = preferences.value
  const changed = key.value || promote.value || draft.value.base !== base || draft.value.model !== model || draft.value.auth !== auth
  return changed ? '未保存' : '已配置'
})
let attempt = 0
let copyTimer: number | undefined
onMounted(() => {
  modal.value?.showModal()
  focusTab()
})
onBeforeUnmount(() => {
  attempt++
  clearTimeout(copyTimer)
  modal.value?.close()
})
function focusTab() {
  modal.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true })
}
function switchPage(next: SettingsPage) {
  if (saving.value) return
  page.value = next
  reveal.value = false
  error.value = ''
  if (panel.value) panel.value.scrollTop = 0
}
function moveTab(e: KeyboardEvent) {
  const index = pages.findIndex(item => item.id === page.value)
  const direction = ['ArrowDown','ArrowRight'].includes(e.key) ? 1 : ['ArrowUp','ArrowLeft'].includes(e.key) ? -1 : 0
  if (!direction && e.key !== 'Home' && e.key !== 'End') return
  e.preventDefault()
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? pages.length - 1 : (index + direction + pages.length) % pages.length
  switchPage(pages[next].id)
  nextTick(focusTab)
}
function cancel() {
  if (!saving.value) emit('cancel')
}
function clearKey() {
  key.value = ''
  draft.value.auth = 'none'
  remember.value = reveal.value = false
}
function resetPage() {
  if (page.value === 'ai') {
    clearKey()
    draft.value.base = draft.value.model = ''
  } else {
    for (const field of resetFields[page.value] || []) Object.assign(draft.value, { [field]: defaults[field] })
  }
  error.value = ''
}
watch(() => draft.value.base.trim(), (_, before) => {
  // Never silently forward a previously typed key to a different destination.
  if (before) clearKey()
}, { flush: 'sync' })
watch([() => draft.value.base, () => draft.value.model, key, () => draft.value.auth], () => {
  attempt++
  testing.value = tested.value = false
  error.value = ''
}, { flush: 'sync' })
function connection(): Preferences {
  const { base, model, auth } = draft.value
  return { ...draft.value, base: base.trim(), model: model.trim(),
    auth: key.value.trim() ? (remember.value ? 'system' : 'session') : auth }
}
async function invalid(message: string, field = 'base') {
  switchPage('ai')
  error.value = message
  await nextTick()
  modal.value?.querySelector<HTMLInputElement>('#pm-' + field)?.focus()
}
function validate(config: Preferences, testing = false) {
  if (!testing && !config.base && !config.model && !key.value.trim()) return true
  const problem = connectionError(config.base, config.model)
  if (problem) {
    void invalid(problem, problem.includes('模型') ? 'model' : 'base')
    return false
  }
  if (key.value && !key.value.trim()) {
    void invalid('密钥不能只包含空格。', 'key')
    return false
  }
  return true
}
async function testConnection() {
  const config = connection()
  if (!native || saving.value || testing.value || !validate(config, true)) return
  const options = chatOptions(config, key.value)
  if (!options) return invalid('请填写本次运行的密钥，或选择不使用密钥。', 'key')
  const id = ++attempt
  error.value = ''
  tested.value = false
  testing.value = true
  try {
    await invoke<string>('chat', { ...options, messages: [{ role: 'user', content: 'Reply only with OK.' }] })
    if (id === attempt) tested.value = true
  } catch (e) {
    if (id === attempt && page.value === 'ai') error.value = typeof e === 'string' ? e : '连接失败，请检查接口、模型和密钥。'
  } finally {
    if (id === attempt) testing.value = false
  }
}
async function save(openLibrary = false) {
  if (saving.value) return
  const config = connection()
  if (!validate(config)) return
  saving.value = true
  error.value = ''
  try {
    if (promote.value) config.auth = 'system'
    if (changes.value) await savePreferences(config, key.value.trim())
    if (openLibrary) emit('library')
    else emit('saved')
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败，请重试。'
  } finally { saving.value = false }
}
async function copyPath() {
  try {
    await navigator.clipboard.writeText(lib.location)
    copied.value = true
    clearTimeout(copyTimer)
    copyTimer = window.setTimeout(() => { copied.value = false }, 1800)
  } catch { error.value = '无法使用剪贴板，请选中目录路径后复制。' }
}
</script>

<template>
  <dialog ref="modal" class="pm-settings" aria-labelledby="pm-settings-title" @cancel.prevent="cancel" @click.self="cancel"
    @keydown.stop @keydown.meta.enter.prevent="save()" @keydown.ctrl.enter.prevent="save()">
    <form autocomplete="off" novalidate @submit.prevent="save()">
      <aside>
        <h2 id="pm-settings-title"><Settings/>设置</h2>
        <nav role="tablist" aria-label="设置分类" aria-orientation="vertical" @keydown="moveTab">
          <button v-for="item in pages" :id="'pm-settings-'+item.id" :key="item.id" type="button" role="tab"
            :tabindex="page === item.id ? 0 : -1" :aria-selected="page === item.id"
            aria-controls="pm-settings-panel" @click="switchPage(item.id)">
            <component :is="item.icon"/>{{ item.name }}
          </button>
        </nav>
        <div class="shortcut-hint">打开设置 <kbd>{{ mac ? '⌘' : 'Ctrl' }}</kbd><kbd>,</kbd></div>
      </aside>
      <div class="settings-main">
        <header>
          <h3>{{ title }}</h3>
          <span v-if="page === 'ai'" class="state" :class="{ ok: tested }" role="status">
            {{ modelStatus }}
          </span>
          <button type="button" aria-label="关闭设置" class="ico" :disabled="saving" @click="cancel"><X/></button>
        </header>
        <div ref="panel" id="pm-settings-panel" role="tabpanel" :aria-labelledby="'pm-settings-'+page" class="settings-panel" :inert="saving">
          <template v-if="page === 'ai'">
            <p class="description">AI 助手和翻译共用一个兼容 Chat Completions 的接口。</p>
            <div class="model-field">
              <label for="pm-base">接口地址</label>
              <input id="pm-base" v-model="draft.base" inputmode="url" maxlength="2048" placeholder="https://example.com/v1"
                autocomplete="off" autocapitalize="off" :spellcheck="false" aria-describedby="base-hint"/>
              <p id="base-hint">支持 HTTPS 和本机 HTTP，自动补全 <code>/chat/completions</code>。</p>
            </div>
            <div class="model-field">
              <label for="pm-model">模型名称</label>
              <input id="pm-model" v-model="draft.model" maxlength="256" placeholder="输入服务商提供的模型 ID"
                autocomplete="off" autocapitalize="off" :spellcheck="false"/>
            </div>
            <div class="model-field">
              <div class="key-label">
                <label for="pm-key">API 密钥</label>
                <button v-if="hasCredential" class="subtle" type="button" @click="clearKey">{{ missingKey ? '不使用密钥' : '移除密钥' }}</button>
              </div>
              <div class="secret-input">
                <input id="pm-key" v-model="key" :type="reveal ? 'text' : 'password'" :placeholder="keyPlaceholder"
                  :disabled="!native" autocomplete="new-password" autocapitalize="off" :spellcheck="false"/>
                <button v-if="native" type="button" class="ico" :aria-label="reveal ? '隐藏密钥' : '显示密钥'"
                  :disabled="!key" @click="reveal = !reveal"><EyeOff v-if="reveal"/><Eye v-else/></button>
              </div>
              <label class="remember" v-if="native && (!hasCredential || (draft.auth === 'session' && !missingKey))">
                <input v-model="remember" type="checkbox">使用{{ vault }}记住密钥
                <span v-if="!remember">未勾选时仅本次有效</span>
              </label>
              <p v-else-if="native" class="credential"><ShieldCheck/>{{missingKey ? '上次的密钥未保存，使用模型前请重新填写。' : '调用时从' + vault + '读取。'}}</p>
              <p v-else>浏览器仅供预览，密钥、测试和模型调用请使用桌面版。</p>
            </div>
            <div class="test-row">
              <button type="button" class="outlined" :disabled="!native || testing" @click="testConnection">
                <LoaderCircle v-if="testing" class="spin"/><CircleCheck v-else-if="tested"/><Plug v-else/>
                {{ testing ? '测试中…' : tested ? '重新测试' : '测试连接' }}
              </button>
              <p>只发送一条测试消息，不含文献内容，可能产生少量费用。</p>
            </div>
          </template>
          <template v-else-if="page === 'conversation'">
            <p class="description">仅在点击发送或翻译后，才向模型提交当前选区或页面的文字。</p>
            <label class="option-row"><span>翻译目标语言<small>用于阅读器中的「翻译」。</small></span>
              <span class="setting-select"><select v-model="draft.translation" aria-label="翻译目标语言">
                <option v-for="lang in languages" :key="lang">{{ lang }}</option>
              </select><ChevronDown/></span>
            </label>
            <label class="option-row"><span>助手回复语言<small>用于文献问答。</small></span>
              <span class="setting-select"><select v-model="draft.reply" aria-label="助手回复语言">
                <option v-for="lang in languages" :key="lang">{{ lang }}</option>
              </select><ChevronDown/></span>
            </label>
            <label class="option-row"><span>原文长度上限<small>每次发送从开头截取的原文字符数。</small></span>
              <span class="setting-select"><select v-model="draft.limit" aria-label="原文长度上限">
                <option v-for="limit in limits" :key="limit" :value="limit">{{ limit.toLocaleString('en-US') }} 字符</option>
              </select><ChevronDown/></span>
            </label>
            <label class="option-row"><span>附带本次对话<small>关闭后，每次只发送当前问题和原文。</small></span>
              <input type="checkbox" role="switch" aria-label="附带本次对话" v-model="draft.history">
            </label>
          </template>
          <template v-else-if="page === 'library'">
            <p class="description">设置打开应用时的视图和导入文献时的默认选项。</p>
            <label class="option-row"><span>启动时打开<small>下次启动 Paper Maker 时生效。</small></span>
              <span class="setting-select"><select v-model="draft.startInLibrary" aria-label="启动时打开">
                <option :value="false">第一份 PDF</option><option :value="true">文献库</option>
              </select><ChevronDown/></span>
            </label>
            <label class="option-row"><span>文献默认排序<small>可以在文献库中临时切换。</small></span>
              <span class="setting-select"><select v-model="draft.sort" aria-label="文献默认排序">
                <option v-for="order in sortOrders" :key="order">{{order}}</option>
              </select><ChevronDown/></span>
            </label>
            <h4>导入</h4>
            <label class="option-row"><span>保留 Zotero 集合<small>按完整路径保留子集合，导入时可单独调整。</small></span>
              <input type="checkbox" role="switch" aria-label="保留 Zotero 集合" v-model="draft.preserveCollections">
            </label>
          </template>
          <template v-else-if="page === 'reader'">
            <p class="description">阅读偏好适用于当前文献和之后打开的 PDF。</p>
            <fieldset class="fit-options">
              <legend>默认缩放</legend>
              <label v-for="fit in [false,true]" :key="String(fit)">
                <input type="radio" name="fit" v-model="draft.fitPage" :value="fit" :aria-label="fit?'显示整页':'适应页宽'">
                <span class="fit-demo" :class="{full:fit}"><i></i><Expand v-if="fit"/><ArrowLeftRight v-else/></span>
                <span>{{ fit ? '显示整页' : '适应页宽' }}</span>
                <Check class="fit-check" v-if="fit === draft.fitPage"/>
              </label>
            </fieldset>
            <label class="option-row"><span>显示页面缩略图<small>在阅读器底部快速定位到指定页。</small></span>
              <input type="checkbox" role="switch" aria-label="显示页面缩略图" v-model="draft.thumbnails">
            </label>
            <label class="option-row"><span>打开文献时自动标为已读<small>启动时自动打开的文献会保留原阅读状态。</small></span>
              <input type="checkbox" role="switch" aria-label="打开文献时自动标为已读" v-model="draft.markRead">
            </label>
          </template>
          <WritingPreferences v-else-if="page === 'writing'" v-model="draft"/>
          <template v-else>
            <p class="description">{{ native ? '文献与附件副本保存在本机，批注和论文保存在应用的本地存储中。' : '资料保存在当前浏览器中，清除站点数据会删除本地资料。' }}</p>
            <div class="storage-stats">
              <div>文献<strong>{{ lib.items.length }} <small>篇</small></strong></div>
              <div>附件<strong>{{ fileCount }} <small>个</small></strong></div>
              <div>附件大小<strong>{{ size }}</strong></div>
              <div>论文<strong>{{ lib.drafts.length }} <small>篇</small></strong></div>
            </div>
            <h4>{{ native ? '资料库目录' : '存储位置' }}</h4>
            <div class="location">
              <code>{{ lib.location }}</code>
              <button type="button" class="ico" v-if="native" @click="copyPath" :aria-label="copied?'已复制':'复制路径'" :title="copied?'已复制':'复制路径'">
                <Check v-if="copied"/><Copy v-else/>
              </button>
            </div>
            <p>{{ lib.items.filter(item => item.kind === 'record').length }} 条独立题录，{{ lib.bin.length }} 条文献在回收站。以上统计不含回收站。</p>
            <button type="button" class="outlined view-library" @click="save(true)"><LibraryBig/>{{ changes ? '保存并查看文献库' : '查看文献库' }}</button>
          </template>
        </div>
        <div v-if="error" class="settings-message error" role="alert">{{ error }}</div>
        <div v-else-if="removesKey" class="settings-message" role="status">保存后将从{{ vault }}移除原密钥。</div>
        <footer>
          <button v-if="page !== 'storage' && (page !== 'ai' || canClear)" class="subtle reset" type="button" :disabled="saving" @click="resetPage">
            {{ page === 'ai' ? '清除模型配置' : '恢复本页默认值' }}
          </button>
          <button class="outlined" type="button" :disabled="saving" @click="cancel">取消</button>
          <button class="primary" type="submit" :disabled="saving">{{ saving ? '保存中…' : '保存设置' }}</button>
        </footer>
      </div>
    </form>
  </dialog>
</template>

<style src="./settings.css"></style>
