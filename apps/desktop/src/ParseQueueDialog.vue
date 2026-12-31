<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, Clock3, CloudUpload, FileScan, FolderOpen, Laptop, Pause, Play, RefreshCw, Settings2, X } from 'lucide-vue-next'
import { fileSize, useLibrary } from './library'
import { activeMinerU, preferences } from './settings'
import { selectPdfs, type ParseJob } from './parseQueue'
import { useParseQueue } from './useParseQueue'
import { parsedIds } from './parsedStore'
import FileIcon from './FileIcon.vue'

const emit = defineEmits<{ configure: [] }>()
const modal = ref<HTMLDialogElement>()
const lib = useLibrary()
const parser = useParseQueue()
const review = computed(() => parser.panel === 'review')
const extras = ref(false)
const selected = computed(() => {
  const index = new Map(lib.items.map(w => [w.id, w]))
  return parser.selection.flatMap(w => index.get(w.id) || [])
})
const plan = computed(() => selectPdfs(selected.value, parsedIds, parser.jobs, extras.value))
const showCount = ref(20)
const count = computed(() => plan.value.files.length)
const ignored = computed(() => {
  const s = plan.value.skipped
  return [s.parsed && s.parsed + ' 份已解析', s.queued && s.queued + ' 份已排队', s.noPdf && s.noPdf + ' 条没有 PDF',
    s.duplicate && s.duplicate + ' 份重复', s.tooLarge && s.tooLarge + ' 份超过 100 MB'].filter(Boolean).join('、')
})
const destination = computed(() => {
  try { return new URL(activeMinerU.value?.base || '').host } catch { return '' }
})
const cloud = computed(() => activeMinerU.value?.provider === 'cloud')
const remaining = computed(() => Math.max(0, preferences.value.parseDailyLimit - parser.today))
const names = { running: '解析中', waiting: '等待中', failed: '失败', done: '已完成' }
const filter = ref<'all' | 'waiting' | 'failed' | 'done'>('all')
const page = ref(0)
const pageSize = 50
const all = computed(() => [...parser.jobs.values()])
const list = computed(() => {
  if (filter.value !== 'all') return all.value.filter(job => job.state === filter.value)
  return (['running','waiting','failed','done'] as const).flatMap(state => all.value.filter(job => job.state === state))
})
const visible = computed(() => list.value.slice(page.value * pageSize, (page.value+1)*pageSize))
const confirmClear = ref(false)
watch(filter, () => { page.value = 0 })
watch(() => list.value.length, n => { page.value = Math.min(page.value, Math.max(0, Math.ceil(n/pageSize)-1)) })
function ids(state: ParseJob['state']) {
  return all.value.filter(j => j.state === state).map(j => j.id)
}
function close() {
  parser.panel = ''
  parser.selection = []
}
function add() {
  if (activeMinerU.value && count.value) parser.submit(plan.value.files.map(file => file.id))
}
onMounted(() => modal.value?.showModal())
</script>

<template>
  <dialog ref="modal" class="parse-dialog" aria-labelledby="pm-q-title" @cancel.prevent="close" @click.self="close">
    <div class="pq-body">
      <header>
        <FileScan/><h2 id="pm-q-title" tabindex="-1" autofocus>{{ review ? '后台解析 PDF' : '解析队列' }}</h2>
        <button class="ico" title="解析设置" @click="emit('configure')"><Settings2/></button>
        <button class="ico" title="关闭" aria-label="关闭解析面板" @click="close"><X/></button>
      </header>
      <div v-if="parser.error" class="warning">{{ parser.error }}</div>
      <template v-else-if="review">
        <div class="info">
          <h3>已选 {{ selected.length }} 篇文献，{{ count }} 份 PDF 可解析</h3>
          <p v-if="ignored">已跳过{{ ignored }}。</p>
          <label v-if="plan.extra" class="extra">
            <input type="checkbox" v-model="extras">同时解析其他 PDF 附件（{{ plan.extra }} 份）
          </label>
        </div>
        <div v-if="count" class="files">
          <div v-for="item in plan.files.slice(0,showCount)" :key="item.id" class="file">
            <FileIcon kind="pdf"/><span :title="item.title">{{ item.name }}</span><small>{{ fileSize(item.size) }}</small>
          </div>
          <button class="subtle" v-if="count>showCount" @click="showCount+=50">还有 {{ count-showCount }} 份，点击查看更多</button>
        </div>
        <div v-if="count && activeMinerU" class="service">
          <CloudUpload v-if="cloud"/><Laptop v-else/>
          <div>
            <strong>将所选 PDF 发送至 {{ destination }}</strong>
            <p>每次一份，最短间隔 {{ preferences.parseInterval }} 秒。仅解析，不自动翻译。</p>
            <p v-if="cloud">今日还可提交 {{ remaining.toLocaleString() }} 份，超出本机预算的任务次日继续。</p>
            <p v-if="parser.ledger.paused">队列已暂停，点击继续后才会处理。</p>
          </div>
        </div>
        <div v-else-if="count" class="service"><Settings2/><div><strong>先配置 MinerU 解析服务</strong><p>可使用云端 Token 或自托管服务。设置后会回到这里确认。</p></div></div>
        <footer>
          <button class="subtle" @click="close">{{ count ? '取消' : '关闭' }}</button>
          <button v-if="count && !activeMinerU" class="primary" @click="emit('configure')">配置 MinerU</button>
          <button v-else-if="count" class="primary" :disabled="!parser.ready" @click="add">加入解析队列</button>
          <button v-else-if="parser.jobs.size" class="outlined" @click="parser.panel='queue'">查看队列</button>
        </footer>
      </template>
      <template v-else-if="parser.jobs.size">
        <div class="info progress-info">
          <div>
            <h3>{{ parser.status }} <small>{{ parser.summary.done }} / {{ parser.jobs.size }}</small></h3>
            <p>{{ parser.queueLabel }}</p>
          </div>
          <button v-if="parser.pending" class="outlined" @click="parser.pause(!parser.ledger.paused)">
            <Play v-if="parser.ledger.paused"/><Pause v-else/>{{ parser.ledger.paused ? '继续' : '暂停' }}
          </button>
        </div>
        <nav aria-label="按解析状态筛选">
          <button v-for="key in (['all','waiting','failed','done'] as const)" :key="key"
            :aria-pressed="key === filter" @click="filter=key">{{ key==='all'?'全部': names[key] }} {{ key==='all' ? parser.jobs.size : parser.summary[key] }}</button>
        </nav>
        <div class="queue-list" :key="page+'-'+filter">
          <div v-for="job in visible" :key="job.id" class="job" :data-state="job.state">
            <CheckCircle2 v-if="job.state==='done'"/><CircleAlert v-else-if="job.state==='failed'"/>
            <FileScan v-else-if="job.state==='running'"/><Clock3 v-else/>
            <div class="job-label">
              <span :title="parser.files.get(job.id)?.work.title">{{ parser.files.get(job.id)?.file.name || '文件已移除' }}</span>
              <small v-if="job.error">{{ job.error }}</small>
            </div>
            <small>{{ names[job.state] }}</small>
            <button v-if="job.state==='failed'" class="ico" title="重试此文件" @click="parser.retry([job.id])"><RefreshCw/></button>
            <button v-if="job.state==='done'" class="ico" title="打开解析结果" @click="parser.openFile(job.id)"><FolderOpen/></button>
            <button v-else class="ico" :disabled="job.state==='running' && parser.progress?.stage==='saving'"
              :title="job.state==='running' ? '停止接收结果，已上传的文件无法撤回' : '移出队列'" @click="parser.remove([job.id])"><X/></button>
          </div>
          <p v-if="!list.length" class="empty">这里暂时没有任务</p>
        </div>
        <div v-if="list.length > pageSize" class="pagination">
          <button class="ico" title="上一页" :disabled="page===0" @click="page--"><ChevronLeft/></button>
          {{ page+1 }} / {{ Math.ceil(list.length/pageSize) }}
          <button class="ico" title="下一页" :disabled="(page+1)*pageSize>=list.length" @click="page++"><ChevronRight/></button>
        </div>
        <p class="limit" v-if="cloud">今日云端提交 {{parser.today.toLocaleString()}} / {{preferences.parseDailyLimit.toLocaleString()}} 份 · 本机预算</p>
        <footer>
          <template v-if="confirmClear && parser.summary.waiting">
            <small>移除 {{ parser.summary.waiting }} 份等待中的 PDF？</small>
            <button class="subtle" @click="confirmClear=false">取消</button>
            <button class="outlined" @click="parser.remove(ids('waiting'));confirmClear=false">确认移除</button>
          </template>
          <template v-else>
            <button v-if="parser.summary.waiting" class="subtle" @click="confirmClear=true">移除等待项</button>
            <button v-if="parser.summary.done" class="subtle" title="仅清除队列记录，保留解析结果" @click="parser.remove(ids('done'))">清除已完成</button>
            <button v-if="parser.summary.failed" class="subtle" @click="parser.retry(ids('failed'))">重试失败项</button>
            <button class="outlined" @click="close">{{ parser.pending ? '收起' : '完成' }}</button>
          </template>
        </footer>
      </template>
      <p v-else class="empty">队列已清空，已保存的解析结果仍在文献库中。</p>
    </div>
  </dialog>
</template>
<style scoped>
.parse-dialog{color:#edf0f1;background:#202326;border:1px solid #444a4d;border-radius:13px;padding:0;width:min(480px,94vw);max-height:92vh;box-shadow:0 24px 66px #0007;font-size:13px}
.parse-dialog::backdrop{background:#06080886}
.pq-body{max-height:90vh;display:flex;flex-direction:column}
header,footer,.file,.job,.service,.extra,.progress-info,nav,.pagination{display:flex;align-items:center;gap:10px}
header,footer{padding:14px 21px;flex:none}
header{border-bottom:1px solid #383e41;gap:5px}
header>svg{width:21px;height:21px;margin-right:5px;color:var(--lime)}
h2,h3,p{margin:0}
h2{font-size:17px;font-weight:600;flex:1}
h2[tabindex="-1"]:focus{outline:none}
button:focus-visible,input:focus-visible{outline:2px solid var(--lime);outline-offset:2px}
h3{font-size:15px;font-weight:550}
h3 small{font-weight:450;margin-left:5px}
.info{padding:19px 22px 15px}
.progress-info{justify-content:space-between}
.progress-info .outlined{flex:none}
p,.extra,.limit,small{color:#afb7ba;font-size:12px;font-variant-numeric:tabular-nums;line-height:1.65}
p,.extra{margin-top:5px}
.extra{margin-top:10px;cursor:pointer;color:#d4d8d9;gap:6px}
.extra input{margin:0;accent-color:var(--lime)}
.files,.queue-list{margin:0 21px;overflow-y:auto;scrollbar-width:thin;min-height:42px}
.files{max-height:28vh;flex:auto;border-radius:7px;background:#191b1d;padding:3px 12px}
.file{height:35px}
.file>svg{color:#e6aca2;width:16px}
.file>span,.job-label{flex:1;min-width:0}
.file>span,.job-label>span{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.service{align-items:flex-start;margin:16px 21px 0;line-height:1.5}
.service strong{overflow-wrap:anywhere;font-weight:530}
.service svg{color:#c7d8a3;margin-top:1px}
.service p{margin:2px 0}
nav{margin:0 21px 4px;gap:4px}
nav button{border-radius:5px;font-size:12px;padding:6px 10px;font-variant-numeric:tabular-nums;color:#b3babf}
nav button[aria-pressed=true]{background:#343c28;color:#cdef7b}
button:active:enabled{transform:scale(.97)}
button svg{width:16px;height:16px}
button.ico{height:28px;width:28px;color:#bbc1c4}
button.subtle{color:#c6ccce;font-size:13px;padding:7px 6px;border-radius:5px}
button.subtle:hover,nav button:hover{background:#ffffff0c;color:white}
.queue-list{max-height:40vh}
.job{padding:8px 0 8px 3px;gap:7px}
.job+.job,.file+.file{border-top:1px solid #353a3d}
.job>svg{width:16px;margin-right:3px;color:#aab2b8}
.job[data-state="done"]>svg{color:#b2d485}
.job[data-state="running"]>svg{color:#a0c8ef}
.job[data-state="failed"] :is(small,svg),.warning{color:#edb7a5}
.job-label small{display:block;margin-top:3px;overflow-wrap:anywhere}
.pagination{justify-content:center;font-size:12px;color:#c5cad0;font-variant-numeric:tabular-nums}
.limit{margin:8px 21px 0}
.empty,.warning{padding:22px;text-align:center}
footer{margin-top:16px;border-top:1px solid #383e41;gap:6px}
footer button:last-child{margin-left:auto}
</style>
