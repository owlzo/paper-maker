<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import {
  ArrowLeftRight, BookOpen, Check, ChevronDown, CircleCheck, Copy, Expand, Eye, EyeOff, FileCode2, FilePenLine,
  HardDrive, Languages, LibraryBig, LoaderCircle, Plug, Settings, ShieldCheck, Sparkles, X,
} from 'lucide-vue-next'
import { native, useLibrary } from './library'
import tokenPage from './mineru-token-url.txt?raw'
import {
  connectionError, defaults, languages, limits, mineruConnectionError, mineruTokenError, parseIntervals, sortOrders,
  type MinerUProvider, type Preferences, type SettingsPage,
} from './preferences'
import { activeMinerU, activeModel, chatOptions, mineruOptions, preferences, savePreferences } from './settings'
const WritingPreferences = defineAsyncComponent(() => import('./WritingPreferences.vue'))

const props = defineProps<{ initial: SettingsPage; fileCount: number; size: string }>()
const emit = defineEmits<{ cancel: []; saved: []; library: [] }>()
const lib = useLibrary()
const pages = [
  { id: 'ai', name: 'AI 模型', icon: Sparkles },
  { id: 'mineru', name: 'MinerU 解析', icon: FileCode2 },
  { id: 'conversation', name: '翻译与对话', icon: Languages },
  { id: 'library', name: '文献库', icon: LibraryBig },
  { id: 'reader', name: 'PDF 阅读', icon: BookOpen },
  { id: 'writing', name: '写作与引用', icon: FilePenLine },
  { id: 'storage', name: '本地存储', icon: HardDrive },
] as const
const resetFields: Partial<Record<SettingsPage, (keyof Preferences)[]>> = {
  conversation: ['translation','reply','limit','history','generativeUI'],
  library: ['startInLibrary','sort','preserveCollections'],
  reader: ['fitPage','thumbnails','markRead','showTranslations'],
  writing: ['template','style','preview','follow','pdfPreview'],
}
const mineruLanguageOptions = [
  { value: 'auto', label: '自动识别' },
  { value: 'ch', label: '中英混合 (ch)' },
  { value: 'en', label: '英文 (en)' },
  { value: 'japan', label: '日文 (japan)' },
  { value: 'korean', label: '韩文 (korean)' },
] as const
const modal = ref<HTMLDialogElement>()
const panel = ref<HTMLElement>()
const page = ref(props.initial)
const title = computed(() => pages.find(item => item.id === page.value)!.name)
const draft = ref({ ...preferences.value })
const key = ref('')
const remember = ref(draft.value.auth === 'system')
const reveal = ref(false)
const mineruKey = ref('')
const tokenIssue = computed(() => mineruTokenError(draft.value.mineruProvider, mineruKey.value))
const rememberMinerU = ref(draft.value.mineruAuth === 'system')
const revealMinerU = ref(false)
const hasCredential = computed(() => draft.value.auth !== 'none' && !key.value)
const missingKey = computed(() => hasCredential.value && draft.value.auth === 'session' && !activeModel.value)
const promote = computed(() => hasCredential.value && draft.value.auth === 'session' && !missingKey.value && remember.value)
const hasMinerUCredential = computed(() => draft.value.mineruAuth !== 'none' && !mineruKey.value)
const missingMinerUKey = computed(() => hasMinerUCredential.value && draft.value.mineruAuth === 'session' && !activeMinerU.value)
const promoteMinerU = computed(() => hasMinerUCredential.value && draft.value.mineruAuth === 'session' && !missingMinerUKey.value && rememberMinerU.value)
const changes = computed(() => promote.value || promoteMinerU.value || key.value !== '' || mineruKey.value !== '' || JSON.stringify(draft.value) !== JSON.stringify(preferences.value))
const canClear = computed(() => !!(draft.value.base || draft.value.model || key.value || draft.value.auth !== 'none'))
const canClearMinerU = computed(() => !!(draft.value.mineruBase || mineruKey.value || draft.value.mineruAuth !== 'none'))
const removesKey = computed(() =>
  (preferences.value.auth === 'system' && connection().auth !== 'system') ||
  (preferences.value.mineruAuth === 'system' && (connection().mineruAuth !== 'system' || !connection().mineruBase)))
const mac = navigator.platform.includes('Mac')
const vault = mac ? '系统钥匙串' : '系统凭据管理器'
const keyPlaceholder = computed(() => {
  if (!native) return '请在桌面版中输入密钥'
  if (missingKey.value) return '请重新填写本次运行的密钥'
  if (hasCredential.value) return draft.value.auth === 'system' ? '已保存在' + vault + '，输入可替换' : '本次运行已填写，输入可替换'
  return '不需要认证的接口可留空'
})
const mineruKeyPlaceholder = computed(() => {
  if (!native) return '请在桌面版中输入 API Token'
  if (missingMinerUKey.value) return '请重新填写本次运行的 Token'
  if (hasMinerUCredential.value) return draft.value.mineruAuth === 'system' ? '已保存在' + vault + '，输入可替换' : '本次运行已填写，输入可替换'
  return draft.value.mineruProvider === 'cloud' ? '粘贴 mineru.net 的 API Token' : '本地服务无需认证可留空'
})
const saving = ref(false)
const testing = ref(false)
const tested = ref(false)
const testingMinerU = ref(false)
const testedMinerU = ref(false)
const mineruTestNote = ref('')
const error = ref('')
const tokenUrl = tokenPage.trim()
const copied = ref<'library' | 'token-url' | null>(null)
const modelStatus = computed(() => {
  if (tested.value) return '连接成功'
  if (testing.value) return '正在测试'
  if (missingKey.value) return '待填写密钥'
  if (!canClear.value) return '未配置'
  const { base, model, auth } = preferences.value
  const changed = key.value || promote.value || draft.value.base !== base || draft.value.model !== model || draft.value.auth !== auth
  return changed ? '未保存' : '已配置'
})
const mineruStatus = computed(() => {
  if (tokenIssue.value) return '检查 Token'
  if (testedMinerU.value) return '接口可达'
  if (testingMinerU.value) return '正在测试'
  if (missingMinerUKey.value) return '待填写 Token'
  if (!canClearMinerU.value) return '未配置'
  const { mineruProvider, mineruBase, mineruModel, mineruAuth } = preferences.value
  const changed = mineruKey.value || promoteMinerU.value || draft.value.mineruProvider !== mineruProvider ||
    draft.value.mineruBase !== mineruBase || draft.value.mineruModel !== mineruModel || draft.value.mineruAuth !== mineruAuth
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
  revealMinerU.value = false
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
function clearMinerUKey() {
  mineruKey.value = ''
  draft.value.mineruAuth = 'none'
  rememberMinerU.value = revealMinerU.value = false
}
function switchMinerUProvider(provider: MinerUProvider) {
  if (draft.value.mineruProvider === provider) return
  draft.value.mineruProvider = provider
  clearMinerUKey()
  draft.value.mineruBase = provider === 'cloud' ? 'https://mineru.net' : 'http://127.0.0.1:8000'
  draft.value.mineruModel = provider === 'cloud' ? 'vlm' : 'default'
}
function resetPage() {
  if (page.value === 'ai') {
    clearKey()
    draft.value.base = draft.value.model = ''
  } else if (page.value === 'mineru') {
    clearMinerUKey()
    draft.value.mineruProvider = defaults.mineruProvider
    draft.value.mineruBase = ''
    draft.value.mineruModel = defaults.mineruModel
    draft.value.mineruLanguage = defaults.mineruLanguage
    draft.value.mineruFormula = defaults.mineruFormula
    draft.value.mineruTable = defaults.mineruTable
    draft.value.mineruOcr = defaults.mineruOcr
  } else {
    for (const field of resetFields[page.value] || []) Object.assign(draft.value, { [field]: defaults[field] })
  }
  error.value = ''
}
function fillDefaultMinerUBase() {
  draft.value.mineruBase = draft.value.mineruProvider === 'cloud' ? 'https://mineru.net' : 'http://127.0.0.1:8000'
}
async function openMinerUTokenPage(event: MouseEvent) {
  if (!native) return
  event.preventDefault()
  revealMinerU.value = false
  try {
    await invoke('open_mineru_token_page')
  } catch {
    error.value = '无法打开浏览器，请复制申请地址后访问 ' + tokenUrl
  }
}
watch(() => draft.value.base.trim(), (_, before) => {
  // Never silently forward a previously typed key to a different destination.
  if (before) clearKey()
}, { flush: 'sync' })
watch(() => draft.value.mineruBase.trim(), (_, before) => {
  if (before) clearMinerUKey()
}, { flush: 'sync' })
watch([() => draft.value.base, () => draft.value.model, key, () => draft.value.auth], () => {
  attempt++
  testing.value = tested.value = false
  error.value = ''
}, { flush: 'sync' })
watch([() => draft.value.mineruProvider, () => draft.value.mineruBase, () => draft.value.mineruModel, mineruKey, () => draft.value.mineruAuth], () => {
  attempt++
  testingMinerU.value = testedMinerU.value = false
  mineruTestNote.value = ''
  error.value = ''
}, { flush: 'sync' })
function connection(): Preferences {
  const { base, model, auth, mineruBase, mineruModel, mineruAuth, mineruProvider } = draft.value
  // If user pasted a MinerU cloud Token without editing the base URL, use official mineru.net automatically.
  const effectiveMinerUBase = mineruBase.trim() ||
    (mineruProvider === 'cloud' && (mineruKey.value.trim() || mineruAuth !== 'none') ? 'https://mineru.net' : '')
  return {
    ...draft.value,
    base: base.trim(),
    model: model.trim(),
    auth: key.value.trim() ? (remember.value ? 'system' : 'session') : auth,
    mineruBase: effectiveMinerUBase,
    mineruModel: mineruModel.trim() || (mineruProvider === 'cloud' ? 'vlm' : 'default'),
    mineruAuth: mineruKey.value.trim() ? (rememberMinerU.value ? 'system' : 'session') : mineruAuth,
  }
}
async function invalid(message: string, field = 'base', targetPage: SettingsPage = 'ai') {
  switchPage(targetPage)
  error.value = message
  await nextTick()
  modal.value?.querySelector<HTMLInputElement>('#pm-' + field)?.focus()
}
function validate(config: Preferences, testingAi = false) {
  if (!testingAi && (!Number.isInteger(config.parseDailyLimit) || config.parseDailyLimit < 1 || config.parseDailyLimit > 10000)) {
    void invalid('请把每日云端预算设为 1 到 10,000 之间的整数。', 'daily-limit', 'mineru')
    return false
  }
  if (testingAi || config.base || config.model || key.value.trim()) {
    const problem = connectionError(config.base, config.model)
    if (problem) {
      void invalid(problem, problem.includes('模型') ? 'model' : 'base', 'ai')
      return false
    }
    if (key.value && !key.value.trim()) {
      void invalid('密钥不能只包含空格。', 'key', 'ai')
      return false
    }
  }
  if (!testingAi && (config.mineruBase || mineruKey.value.trim())) {
    if (tokenIssue.value) {
      void invalid(tokenIssue.value, 'mineru-key', 'mineru')
      return false
    }
    const problem = mineruConnectionError(config.mineruProvider, config.mineruBase)
    if (problem) {
      void invalid(problem, 'mineru-base', 'mineru')
      return false
    }
    if (mineruKey.value && !mineruKey.value.trim()) {
      void invalid('MinerU Token 不能只包含空格。', 'mineru-key', 'mineru')
      return false
    }
    if (config.mineruProvider === 'cloud' && config.mineruAuth === 'none' && !mineruKey.value.trim()) {
      void invalid('使用 MinerU 云端 API 需要填写 API Token。', 'mineru-key', 'mineru')
      return false
    }
  }
  return true
}
async function testConnection() {
  const config = connection()
  if (!native || saving.value || testing.value || !validate(config, true)) return
  const options = chatOptions(config, key.value)
  if (!options) return invalid('请填写本次运行的密钥，或选择不使用密钥。', 'key', 'ai')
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
async function testMinerUConnection() {
  const config = connection()
  if (!native || saving.value || testingMinerU.value) return
  if (tokenIssue.value) return invalid(tokenIssue.value, 'mineru-key', 'mineru')
  const problem = mineruConnectionError(config.mineruProvider, config.mineruBase)
  if (problem) return invalid(problem, 'mineru-base', 'mineru')
  const options = mineruOptions(config, mineruKey.value)
  if (!options) return invalid('请先填写 MinerU API Token。', 'mineru-key', 'mineru')
  const id = ++attempt
  error.value = ''
  testedMinerU.value = false
  mineruTestNote.value = ''
  testingMinerU.value = true
  try {
    const note = await invoke<string>('test_mineru', {
      provider: options.provider,
      base: options.base,
      key: options.key,
      useStoredKey: options.useStoredKey,
    })
    if (id === attempt) {
      testedMinerU.value = true
      mineruTestNote.value = note
    }
  } catch (e) {
    if (id === attempt && page.value === 'mineru') error.value = typeof e === 'string' ? e : 'MinerU 连接失败，请检查地址与 Token。'
  } finally {
    if (id === attempt) testingMinerU.value = false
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
    if (promoteMinerU.value) config.mineruAuth = 'system'
    if (changes.value) await savePreferences(config, key.value.trim(), mineruKey.value.trim())
    if (openLibrary) emit('library')
    else emit('saved')
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败，请重试。'
  } finally { saving.value = false }
}
async function copyAddress(target: 'library' | 'token-url') {
  try {
    await navigator.clipboard.writeText(target === 'token-url' ? tokenUrl : lib.location)
    copied.value = target
    clearTimeout(copyTimer)
    copyTimer = window.setTimeout(() => { copied.value = null }, 1800)
  } catch {
    error.value = target === 'token-url' ? '无法使用剪贴板，请选中申请网址后复制。' : '无法使用剪贴板，请选中目录路径后复制。'
  }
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
          <span v-else-if="page === 'mineru'" class="state" :class="{ ok: testedMinerU }" role="status">
            {{ mineruStatus }}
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
          <template v-else-if="page === 'mineru'">
            <p class="description">解析 PDF 后可勾选段落提问、双语对照阅读，也可以直接导入已有的 MinerU ZIP。</p>
            <fieldset class="fit-options mineru-providers">
              <legend>服务类型</legend>
              <label>
                <input type="radio" name="mineru-provider" :checked="draft.mineruProvider === 'cloud'" @change="switchMinerUProvider('cloud')">
                <strong>官方云端 API (v4)</strong>
                <small>使用 mineru.net Token 上传并异步解析</small>
                <Check class="fit-check" v-if="draft.mineruProvider === 'cloud'" />
              </label>
              <label>
                <input type="radio" name="mineru-provider" :checked="draft.mineruProvider === 'local'" @change="switchMinerUProvider('local')">
                <strong>本地 / 自建服务</strong>
                <small>连接本机或自托管的 mineru-api</small>
                <Check class="fit-check" v-if="draft.mineruProvider === 'local'" />
              </label>
            </fieldset>
            <div class="model-field">
              <div class="key-label">
                <label for="pm-mineru-key">{{ draft.mineruProvider === 'cloud' ? 'API Token' : '访问密钥（可选）' }}</label>
                <button v-if="hasMinerUCredential" class="subtle" type="button" @click="clearMinerUKey">{{ missingMinerUKey ? '不使用密钥' : '移除密钥' }}</button>
              </div>
              <div v-if="draft.mineruProvider === 'cloud'" class="token-portal">
                <a :href="tokenUrl" target="_blank" rel="noopener noreferrer" @click="openMinerUTokenPage">
                  <span>获取 API Token</span>
                  <span class="token-url">{{ tokenUrl }}</span><span aria-hidden="true">↗</span>
                </a>
                <button type="button" class="subtle" @click="copyAddress('token-url')" aria-live="polite">
                  <Check v-if="copied === 'token-url'"/><Copy v-else/>
                  {{ copied === 'token-url' ? '已复制' : '复制地址' }}
                </button>
              </div>
              <div class="secret-input">
                <input id="pm-mineru-key" v-model="mineruKey" :type="revealMinerU ? 'text' : 'password'" :placeholder="mineruKeyPlaceholder"
                  :aria-invalid="!!tokenIssue" :aria-describedby="native && draft.mineruProvider === 'cloud' ? 'pm-token-help' : undefined"
                  :disabled="!native" autocomplete="new-password" autocapitalize="off" :spellcheck="false" />
                <button v-if="native" type="button" class="ico" :aria-label="revealMinerU ? '隐藏密钥' : '显示密钥'"
                  :disabled="!mineruKey" @click="revealMinerU = !revealMinerU"><EyeOff v-if="revealMinerU" /><Eye v-else /></button>
              </div>
              <label class="remember" v-if="native && (!hasMinerUCredential || (draft.mineruAuth === 'session' && !missingMinerUKey))">
                <input v-model="rememberMinerU" type="checkbox">使用{{ vault }}记住 Token
                <span v-if="!rememberMinerU">未勾选时仅本次有效</span>
              </label>
              <p v-else-if="native" class="credential"><ShieldCheck />{{ missingMinerUKey ? '上次的 Token 未保存，解析前请重新填写。' : '解析时从' + vault + '读取。' }}</p>
              <p v-else>浏览器预览支持直接导入 MinerU ZIP / Markdown，在线解析请使用桌面版。</p>
              <p v-if="native && draft.mineruProvider === 'cloud'" id="pm-token-help" aria-live="polite" :class="{ 'token-warning': !!tokenIssue }">
                {{ tokenIssue || '登录后点「创建 Token」，把生成的单个 Token 粘贴到这里。请勿填写 Access Key 或 Secret Key。' }}
              </p>
            </div>
            <div class="model-field">
              <div class="key-label">
                <label for="pm-mineru-base">{{ draft.mineruProvider === 'cloud' ? 'API 服务地址（可留空）' : '服务地址' }}</label>
                <button class="subtle" type="button" @click="fillDefaultMinerUBase">填入默认地址</button>
              </div>
              <input id="pm-mineru-base" v-model="draft.mineruBase" inputmode="url" maxlength="2048"
                :placeholder="draft.mineruProvider === 'cloud' ? 'https://mineru.net（只填 Token 时默认使用）' : 'http://127.0.0.1:8000'"
                autocomplete="off" autocapitalize="off" :spellcheck="false" />
              <p v-if="draft.mineruProvider === 'cloud'">留空使用 <code>https://mineru.net</code>。应用自动添加 <code>/api/v4</code>，也支持兼容代理。</p>
              <p v-else>本地启动 <code>mineru-api --port 8000</code> 后填 <code>http://127.0.0.1:8000</code>，自动调用 <code>/file_parse</code>。</p>
            </div>
            <div class="model-field">
              <label for="pm-mineru-model">{{ draft.mineruProvider === 'cloud' ? '解析引擎版本' : '本地后端（可选）' }}</label>
              <span v-if="draft.mineruProvider === 'cloud'" class="setting-select full-width">
                <select id="pm-mineru-model" v-model="draft.mineruModel">
                  <option value="vlm">vlm（推荐，公式与复杂双栏精度更高）</option>
                  <option value="pipeline">pipeline（经典流水线）</option>
                </select>
                <ChevronDown />
              </span>
              <input v-else id="pm-mineru-model" v-model="draft.mineruModel" maxlength="64"
                placeholder="default（沿用服务端默认，或填 pipeline / hybrid-auto-engine）"
                autocomplete="off" autocapitalize="off" :spellcheck="false" />
            </div>
            <div class="test-row">
              <button type="button" class="outlined" :disabled="!native || testingMinerU || !!tokenIssue" @click="testMinerUConnection">
                <LoaderCircle v-if="testingMinerU" class="spin" /><CircleCheck v-else-if="testedMinerU" /><Plug v-else />
                {{ testingMinerU ? '测试中…' : testedMinerU ? '重新测试' : '测试连接' }}
              </button>
              <p role="status">{{ mineruTestNote || (draft.mineruProvider === 'cloud' ? '仅检查任务查询接口，不创建任务或上传文献。' : '仅检查服务是否可达，不上传文献。') }}</p>
            </div>
            <h4>解析选项</h4>
            <label class="option-row"><span>文档语言<small>指定论文主要语言可提升 OCR 与公式周围文字识别率。</small></span>
              <span class="setting-select"><select v-model="draft.mineruLanguage" aria-label="文档语言">
                <option v-for="opt in mineruLanguageOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
              </select><ChevronDown /></span>
            </label>
            <label class="option-row"><span>公式识别（LaTeX）<small>将行内与独立数学公式还原为 LaTeX 源码。</small></span>
              <input type="checkbox" role="switch" aria-label="公式识别" v-model="draft.mineruFormula">
            </label>
            <label class="option-row"><span>表格识别<small>还原论文三线表与多列表格结构。</small></span>
              <input type="checkbox" role="switch" aria-label="表格识别" v-model="draft.mineruTable">
            </label>
            <label class="option-row"><span>扫描件强制 OCR<small>普通文字版 PDF 保持关闭即可，扫描版论文可开启。</small></span>
              <input type="checkbox" role="switch" aria-label="扫描件强制 OCR" v-model="draft.mineruOcr">
            </label>
            <template v-if="native">
              <h4>后台解析</h4>
              <label class="option-row"><span>提交间隔<small>一次只解析一份，这是两次开始之间的最短时间。</small></span>
                <span class="setting-select"><select v-model="draft.parseInterval" aria-label="提交间隔">
                  <option v-for="seconds in parseIntervals" :key="seconds" :value="seconds">{{seconds >= 60 ? seconds / 60 + ' 分钟' : seconds + ' 秒'}}</option>
                </select><ChevronDown/></span>
              </label>
              <label class="option-row"><span>每日云端预算<small>仅统计本机提交尝试，午夜重置。自托管服务不计入。</small></span>
                <input id="pm-daily-limit" v-model.number="draft.parseDailyLimit" type="number" min="1" max="10000" step="1" aria-label="每日云端预算" style="width:99px;text-align:right">
              </label>
            </template>
          </template>
          <template v-else-if="page === 'conversation'">
            <p class="description">发送或翻译时才向模型提交所选文字。可在助手中预览本次附带的内容。</p>
            <label class="option-row"><span>翻译目标语言<small>用于阅读器中的「翻译」。</small></span>
              <span class="setting-select"><select v-model="draft.translation" aria-label="翻译目标语言">
                <option v-for="lang in languages" :key="lang">{{ lang }}</option>
              </select><ChevronDown/></span>
            </label>
            <label class="option-row"><span>助手回复语言<small>用于一般问答，润色和续写默认沿用稿件语言。</small></span>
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
            <label class="option-row"><span>生成交互回答<small>问答时附加组件格式说明，允许模型生成图表、滑杆和自测。操作在本机完成。</small></span>
              <input type="checkbox" role="switch" aria-label="生成交互回答" v-model="draft.generativeUI">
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
            <label class="option-row"><span>显示已缓存的译文<small>译文放在原文段落下方。仅在主动点击翻译时调用模型。</small></span>
              <input type="checkbox" role="switch" aria-label="显示已缓存的译文" v-model="draft.showTranslations">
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
              <button type="button" class="ico" v-if="native" @click="copyAddress('library')" :aria-label="copied === 'library' ? '已复制' : '复制路径'" :title="copied === 'library' ? '已复制' : '复制路径'">
                <Check v-if="copied === 'library'"/><Copy v-else/>
              </button>
            </div>
            <p>{{ lib.items.filter(item => item.kind === 'record').length }} 条独立题录，{{ lib.bin.length }} 条文献在回收站。以上统计不含回收站。</p>
            <button type="button" class="outlined view-library" @click="save(true)"><LibraryBig/>{{ changes ? '保存并查看文献库' : '查看文献库' }}</button>
          </template>
        </div>
        <div v-if="error" class="settings-message error" role="alert">{{ error }}</div>
        <div v-else-if="removesKey" class="settings-message" role="status">保存后将从{{ vault }}移除原密钥。</div>
        <footer>
          <button v-if="page !== 'storage' && (page !== 'ai' || canClear) && (page !== 'mineru' || canClearMinerU)" class="subtle reset" type="button" :disabled="saving" @click="resetPage">
            {{ page === 'ai' ? '清除模型配置' : page === 'mineru' ? '清除 MinerU 配置' : '恢复本页默认值' }}
          </button>
          <button class="outlined" type="button" :disabled="saving" @click="cancel">取消</button>
          <button class="primary" type="submit" :disabled="saving">{{ saving ? '保存中…' : '保存设置' }}</button>
        </footer>
      </div>
    </form>
  </dialog>
</template>

<style src="./settings.css"></style>
