<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Channel, invoke } from '@tauri-apps/api/core'
import { Check, CircleAlert, Download, FileText, Layers, LoaderCircle, LockKeyhole, Package, RotateCw, X } from 'lucide-vue-next'
import { layouts } from './paper'
import { checkPdfTools, preparingPdf, readyProfile, toolStatus, type PdfSetupRequest, type ToolStatus } from './pdfSetup'

type Progress = { stage: 'download' | 'verify' | 'resources' | 'checking'; completed: number; total: number }
const props = defineProps<{ request: PdfSetupRequest }>()
const modal = ref<HTMLDialogElement>()
const status = ref(props.request.status)
const chinese = ref(props.request.profile.chinese)
const settings = props.request.purpose === 'settings'
const preview = props.request.purpose === 'preview'
const template = layouts[props.request.profile.template].name
const missing = computed(() => status.value.origin === 'missing')
const unsupported = computed(() => status.value.origin === 'unsupported')
const busy = preparingPdf
const progress = ref<Progress>()
const error = ref('')
const background = ref(false)
const cancelling = ref(false)
let task = ''

const percent = computed(() => {
  const p = progress.value
  return p?.stage === 'download' && p.total ? Math.min(100, Math.floor(p.completed * 100 / p.total)) : undefined
})
const step = computed(() => {
  if (cancelling.value) return '正在取消…'
  switch (progress.value?.stage) {
    case 'download': return '正在下载 Tectonic'
    case 'verify': return '正在校验并安装 Tectonic'
    case 'resources': return '正在下载模板资源'
    default: return '正在检查离线排版'
  }
})
const counter = computed(() => {
  if (cancelling.value) return ''
  if (percent.value != null) return percent.value + '%'
  const p = progress.value
  return p?.stage === 'resources' && p.completed ? '第 ' + p.completed + ' 个文件' : ''
})
const engineReady = computed(() => !missing.value || ['resources','checking'].includes(progress.value?.stage || ''))
const action = computed(() => error.value ? '重试' : missing.value ? '下载并继续' : settings ? '检查并补齐资源' : '下载所需资源')

function show() {
  background.value = false
  if (!modal.value?.open) modal.value?.showModal()
}
onMounted(show)

function minimize() {
  background.value = true
  modal.value?.close()
}
function finish(ok: boolean) {
  modal.value?.close()
  props.request.finish(ok)
}
function dismiss() {
  if (!busy.value) finish(false)
  else if (preview) minimize()
}
async function cancel() {
  if (!task || cancelling.value) return
  cancelling.value = true
  try { await invoke('cancel_pdf_setup', {requestId: task}) }
  catch { cancelling.value = false }
}

async function prepare() {
  if (busy.value || unsupported.value) return
  const requestId = crypto.randomUUID()
  task = requestId
  busy.value = true
  cancelling.value = false
  error.value = ''
  progress.value = {stage:missing.value ? 'download' : 'checking',completed:0,total:status.value.downloadBytes}
  try {
    const onProgress = new Channel<Progress>()
    onProgress.onmessage = event => {
      if (task === requestId) progress.value = event
    }
    // Do not pass a manuscript or a file path to the network-enabled command.
    const profile = {template:props.request.profile.template, chinese:chinese.value}
    const result = await invoke<ToolStatus>('prepare_pdf_tools', {
      ...profile, downloadEngine:missing.value, requestId, onProgress,
    })
    toolStatus.value = result
    readyProfile.value = profile
    finish(!cancelling.value)
  } catch (e) {
    if (cancelling.value) { finish(false); return }
    // A resource download can fail after installation. Retry only what is missing.
    try { status.value = await checkPdfTools() } catch { /* Retain the previous status. */ }
    error.value = typeof e === 'string' ? e : '未能准备排版资源，请检查网络后重试'
    if (!background.value) show()
  } finally {
    task = ''
    progress.value = undefined
    busy.value = false
    cancelling.value = false
  }
}
</script>

<template>
  <dialog ref="modal" class="pdf-setup" aria-labelledby="pdf-setup-title" aria-describedby="pdf-setup-hint"
    @keydown.stop @cancel.prevent="dismiss" @click.self="dismiss">
    <section>
      <button v-if="!busy" class="ico dismiss-setup" aria-label="关闭排版准备" @click="finish(false)"><X/></button>
      <div class="heading">
        <FileText/>
        <h2 id="pdf-setup-title">{{ unsupported ? '需要手动安装 Tectonic' : settings || busy ? '准备 PDF 排版' : missing ? '生成 PDF 需要排版组件' : '还需要模板资源' }}</h2>
      </div>
      <p id="pdf-setup-hint" v-if="unsupported">当前平台暂不支持自动安装。可手动安装 Tectonic 后再试，或继续使用即时排版。</p>
      <template v-else>
        <p id="pdf-setup-hint">{{ settings ? '为当前默认模板准备离线排版环境。' : '使用「' + template + '」预览和导出 PDF 需要以下组件。' }}{{ missing ? '首次下载可能需要几分钟。' : '已有的组件会直接复用。' }}</p>
        <div class="components">
          <div>
            <Package/><span>Tectonic{{ status.origin === 'system' ? '' : ' ' + status.version }}<small>{{ status.origin === 'system' ? '本机安装' : '官方发布包 · GitHub' }}</small></span>
            <b v-if="engineReady" class="ready"><Check/>已安装</b>
            <b v-else>约 {{ (status.downloadBytes / 1e6).toFixed(1) }} MB</b>
          </div>
          <div>
            <Layers/><span>{{ template }}<small>模板、宏包和字体资源</small></span>
            <b>按需下载</b>
          </div>
        </div>
        <label v-if="settings" class="chinese"><input type="checkbox" :disabled="busy" v-model="chinese">同时准备中文排版资源</label>
        <small v-if="chinese" class="font-hint">中文排版还需本机已安装宋体或 Noto Serif CJK SC。</small>
        <div v-if="busy" class="progress" role="status">
          <div>{{ step }}<span>{{ counter }}</span></div>
          <progress aria-label="排版准备进度" :value="percent" max="100"></progress>
        </div>
        <div v-if="error" class="problem" role="alert"><CircleAlert/>{{ error }}</div>
        <div class="privacy"><LockKeyhole/>稿件只在本机编译。下载时不会上传论文或插图。</div>
      </template>
      <footer v-if="busy">
        <button class="outlined" :disabled="cancelling" @click="cancel">取消下载</button>
        <button v-if="preview" class="primary" @click="minimize">后台准备</button>
      </footer>
      <footer v-else>
        <button class="outlined" autofocus @click="finish(false)">{{ preview ? '先用即时排版' : '暂不下载' }}</button>
        <button v-if="!unsupported" class="primary" @click="prepare"><RotateCw v-if="error"/><Download v-else/>{{ action }}</button>
      </footer>
    </section>
  </dialog>
  <button v-if="background" class="pdf-background" title="查看排版准备进度" @click="show">
    <CircleAlert v-if="error"/><LoaderCircle v-else/>
    {{ error ? '排版准备未完成，点此重试' : step }} <span>{{ counter }}</span>
  </button>
</template>

<style scoped>
.pdf-setup {
  position:fixed; margin:auto; padding:0; width:min(444px,92vw); color:#f2f3f4;
  border-radius:14px; border:1px solid #424648; background:#1d2022; box-shadow:0 18px 70px #0007;
}
.pdf-setup::backdrop { background:#08090b99 }
section { padding:24px; font-size:14px }
.heading, .components > div, footer, .privacy, .progress > div, .problem, .pdf-background, .chinese, b {
  display:flex; align-items:center; gap:10px;
}
.heading svg { color:var(--lime); width:21px; height:21px }
h2 { font-size:18px; font-weight:600; margin:0 }
.dismiss-setup { position:absolute; right:12px; top:15px; color:#bbc0c3; width:32px; height:32px; border-radius:6px }
.dismiss-setup:hover,.outlined:hover { background:var(--hover); color:white }
p { margin:12px 0 17px; line-height:1.65; color:#c5c9cb }
.components { border:1px solid #373b3d; background:#161819; border-radius:8px; padding:0 14px }
.components > div { min-height:64px; gap:12px }
.components > div + div { border-top:1px solid #303436 }
.components svg { color:#b0b7bb; width:18px }
small { display:block; margin-top:4px; color:var(--dim); font-size:12px }
b, .progress span { margin-left:auto; font-weight:450; font-size:13px; font-variant-numeric:tabular-nums; color:#ced3d6; gap:4px }
b.ready, .ready svg { color:var(--lime) }
.ready svg { width:14px }
.chinese { margin-top:14px; color:#d3d6d8; font-size:13px; gap:7px }
.chinese input { accent-color:var(--lime); margin:0 }
.font-hint { margin-top:8px; color:#adb4b6 }
.privacy { color:#adb4b6; font-size:12px; margin-top:16px; gap:6px; line-height:1.6 }
.privacy svg { width:14px; height:14px }
.progress,.problem { margin-top:16px; font-size:13px }
progress { width:100%; display:block; height:5px; margin-top:9px; accent-color:var(--lime) }
.problem { color:#ffcb9e; line-height:1.55 }
.problem svg { width:16px }
footer { justify-content:flex-end; margin-top:24px }
footer svg { width:16px }
.pdf-background { position:fixed; z-index:25; bottom:18px; right:20px; padding:12px 16px; font-size:13px; color:#eceff0; background:#272b2d; border:1px solid #484d50; border-radius:8px; box-shadow:0 8px 28px #0005 }
.pdf-background:hover { background:#32373a }
.pdf-background svg { color:var(--lime); width:16px }
.pdf-background .lucide-loader-circle { animation:turn 1.1s linear infinite }
@keyframes turn { to { transform:rotate(360deg) } }
</style>
