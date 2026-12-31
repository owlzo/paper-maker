'use strict'

const $ = selector => document.querySelector(selector)
const $$ = selector => Array.from(document.querySelectorAll(selector))

function changeIcon(button, name) {
  button.querySelector('use').setAttribute('href', '#i-' + name)
}

// Navigation and desktop preview packages
const nav = $('#nav')
const toggle = $('#nav-toggle')
const downloads = $('#downloads')
const quickGet = $('#quick-get')

function showNav(open) {
  nav.classList.toggle('open', open)
  toggle.setAttribute('aria-expanded', String(open))
  toggle.setAttribute('aria-label', open ? '收起导航' : '展开导航')
  changeIcon(toggle, open ? 'X' : 'Menu')
}
toggle.addEventListener('click', event => {
  const open = !nav.classList.contains('open')
  showNav(open)
  if (open && !event.detail) nav.querySelector('a').focus()
})
document.addEventListener('focusin', event => {
  if (nav.classList.contains('open') && !nav.contains(event.target) && event.target !== toggle) showNav(false)
})
document.addEventListener('click', event => {
  if (!toggle.contains(event.target) && nav.classList.contains('open')) showNav(false)
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && nav.classList.contains('open')) {
    showNav(false)
    toggle.focus()
  }
})
matchMedia('(max-width: 740px)').addEventListener('change', () => showNav(false))

function choosePlatform(event) {
  event.preventDefault()
  film.pause()
  downloads.showModal()
}
$$('[data-download]').forEach(button => button.addEventListener('click', choosePlatform))
$('.close').addEventListener('click', () => downloads.close())
downloads.addEventListener('click', event => {
  if (event.target === downloads) downloads.close()
})

const platform = navigator.userAgentData?.platform || navigator.platform || ''
const mobile = navigator.userAgentData?.mobile || /iPad|iPhone|Android/i.test(navigator.userAgent) ||
  (/mac/i.test(platform) && navigator.maxTouchPoints > 0)
if (quickGet && /^win/i.test(platform) && !mobile) {
  quickGet.href = $('#win').href
  quickGet.title = 'Windows 11 · x64 便携测试版'
  changeIcon(quickGet, 'Windows')
  quickGet.querySelector('span').textContent = '下载 Windows 版'
} else if (quickGet && (mobile || !/mac/i.test(platform))) {
  $('.platform').hidden = true
}

// Every chapter shares one on-demand recording.
const film = $('#film')
const player = $('#player')
const play = $('#play')
const surface = $('.play-surface')
const seek = $('#seek')
const expand = $('#expand')
const chapters = $$('.chapters button')
const videoStatus = $('.video-status')
const videoMessage = $('.video-status [role="status"]')
const videoActions = $('.video-actions')
const retryVideo = $('#retry-video')
const liteSource = film.dataset.liteSrc
const connection = navigator.connection
if (mobile || matchMedia('(max-width: 740px)').matches || connection?.saveData ||
    ['slow-2g', '2g', '3g'].includes(connection?.effectiveType)) {
  film.src = liteSource
} else {
  retryVideo.textContent = '切换流畅版重试'
}
let currentChapter = 0
let retryPosition = 0
let bufferingAt = null
let hintTimer, retryTimer

function label(button, title, icon) {
  button.title = title
  button.setAttribute('aria-label', title)
  changeIcon(button, icon)
}
function reflectPlayback() {
  const playing = !film.paused && !film.ended
  const title = film.ended ? '重新播放' : playing ? '暂停' : '播放'
  player.classList.toggle('is-playing', playing)
  surface.setAttribute('aria-label', title + '演示')
  label(play, title, film.ended ? 'RotateCcw' : playing ? 'Pause' : 'Play')
  changeIcon(surface, film.ended ? 'RotateCcw' : 'Play')
}
function formatTime(seconds) {
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)]
    .map(value => String(value).padStart(2, '0')).join(':')
}
function updateTime() {
  const seconds = film.currentTime
  if (!film.seeking && film.readyState >= 2 && !film.error) {
    retryPosition = seconds
    // WebKit can emit "playing" during a seek before any frames advance.
    if (bufferingAt !== null && seconds > bufferingAt) clearVideoStatus()
  }
  $('#elapsed').textContent = formatTime(seconds)
  seek.value = seconds
  seek.style.setProperty('--pct', (seconds * 100 / Number(seek.max)) + '%')
  seek.setAttribute('aria-valuetext', Math.floor(seconds) + ' 秒，共 ' + seek.max + ' 秒')
  const nextChapter = chapters.reduce((selected, button, i) =>
    seconds >= Number(button.dataset.time) ? i : selected, 0)
  if (nextChapter !== currentChapter) {
    chapters[currentChapter].setAttribute('aria-pressed', 'false')
    chapters[nextChapter].setAttribute('aria-pressed', 'true')
    currentChapter = nextChapter
  }
}
function clearVideoStatus() {
  clearTimeout(hintTimer)
  clearTimeout(retryTimer)
  bufferingAt = null
  if (videoActions.contains(document.activeElement)) play.focus({preventScroll: true})
  videoStatus.hidden = true
  videoActions.hidden = true
  videoMessage.textContent = ''
}
function buffering() {
  if (film.paused || film.error || bufferingAt !== null) return
  bufferingAt = film.currentTime
  hintTimer = setTimeout(() => {
    videoStatus.hidden = false
    videoMessage.textContent = '正在缓冲演示视频…'
  }, 700)
  retryTimer = setTimeout(() => {
    videoActions.hidden = false
  }, 10000)
}
function videoError() {
  clearVideoStatus()
  videoStatus.hidden = false
  videoActions.hidden = false
  videoMessage.textContent = '视频暂时无法播放'
}
function start(seconds) {
  clearVideoStatus()
  if (film.error) film.load()
  if (typeof seconds === 'number') {
    retryPosition = seconds
    film.currentTime = seconds
  }
  buffering()
  film.play().catch(error => {
    if (error.name !== 'AbortError' && error.name !== 'NotAllowedError') videoError()
  })
}
retryVideo.addEventListener('click', () => {
  if (film.getAttribute('src') !== liteSource) film.src = liteSource
  retryVideo.textContent = '重试'
  film.load()
  start(retryPosition)
})
function playPause() {
  if (film.error) start(retryPosition)
  else if (film.paused) start()
  else film.pause()
}
function showPlayer() {
  const groupHeight = $('#stage').offsetHeight + $('.chapters').offsetHeight + 24
  if (groupHeight + 28 <= window.innerHeight) {
    $('#tour').scrollIntoView({block: 'start'})
  } else {
    $('#stage').scrollIntoView({block: 'center'})
  }
}
$('#watch').addEventListener('click', () => {
  showPlayer()
  start(0)
  play.focus({preventScroll: true})
})
chapters.forEach(button => button.addEventListener('click', () => {
  const bounds = player.getBoundingClientRect()
  if (bounds.bottom > window.innerHeight + 16 || bounds.top < 0) showPlayer()
  start(Number(button.dataset.time))
}))
surface.addEventListener('click', playPause)
play.addEventListener('click', playPause)
// A visitor may scrub before the first play. Load only once they interact.
function seekTo(seconds) {
  if (film.readyState === 0 && film.preload === 'none') {
    film.preload = 'auto'
    film.load()
  }
  retryPosition = Math.max(0, Math.min(seconds, Number(seek.max)))
  film.currentTime = retryPosition
  if (bufferingAt !== null) bufferingAt = retryPosition
  updateTime()
}
seek.addEventListener('input', () => seekTo(Number(seek.value)))
player.addEventListener('keydown', event => {
  if (event.target !== player) return
  if (event.key === ' ' || event.key === 'Enter') playPause()
  else if (event.key === 'ArrowRight') seekTo(film.currentTime + 3)
  else if (event.key === 'ArrowLeft') seekTo(film.currentTime - 3)
  else return
  event.preventDefault()
})
expand.addEventListener('click', async () => {
  if (document.fullscreenElement) return document.exitFullscreen()
  if (document.fullscreenEnabled && player.requestFullscreen) {
    try { await player.requestFullscreen(); return } catch { /* use the iOS video player */ }
  }
  if (film.webkitEnterFullscreen) {
    if (film.readyState === 0) {
      film.addEventListener('loadedmetadata', () => film.webkitEnterFullscreen(), {once: true})
      start()
    } else film.webkitEnterFullscreen()
  }
})
if (!document.fullscreenEnabled && !film.webkitEnterFullscreen) expand.hidden = true
document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement) label(expand, '退出全屏', 'Minimize')
  else label(expand, '全屏', 'Maximize')
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !film.webkitDisplayingFullscreen) film.pause()
})
for (const event of ['play','pause','ended']) film.addEventListener(event, reflectPlayback)
for (const event of ['play','waiting','seeking']) film.addEventListener(event, buffering)
for (const event of ['pause','ended']) film.addEventListener(event, () => {
  if (film.paused && !film.error) clearVideoStatus()
})
for (const event of ['timeupdate','seeked','loadedmetadata']) film.addEventListener(event, updateTime)
film.addEventListener('error', videoError)
film.controls = false
surface.hidden = false
$('.controls').hidden = false

// Captions and in-text references share a stable target. Only the visible
// objects count, in manuscript order, with one sequence per kind of object.
const inserts = $$('[data-insert]')
const resetExample = $('#reset-example')
const between = $('#between')
const imageToggle = $('[data-insert="image"]')
const kindNames = {formula: '公式', image: '图片', table: '表格'}
const demoTable = $('.source-grid table').cloneNode(true)
demoTable.createCaption().innerHTML = '<span data-ref="table-insert">Table <span>1</span></span>. Example attention weights.'
$('#table-insert').append(demoTable)
$('#formula-insert').prepend($('.source-equation math').cloneNode(true))

function renumberExample() {
  const counts = {formula: 0, image: 0, table: 0}
  const numbers = new Map()
  for (const object of $$('.excerpt [data-kind]:not([hidden])')) {
    numbers.set(object.id, ++counts[object.dataset.kind])
  }
  for (const label of $$('.excerpt [data-ref]')) {
    const number = numbers.get(label.dataset.ref)
    const field = label.querySelector('span')
    if (number === undefined || field.textContent === String(number)) continue
    field.textContent = number
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      label.animate([
        {backgroundColor: '#d1f467', boxShadow: '0 0 0 3px #d1f467', offset: 0},
        {backgroundColor: '#d1f467', boxShadow: '0 0 0 3px #d1f467', offset: .35},
        {backgroundColor: getComputedStyle(label).backgroundColor, boxShadow: '0 0 0 0 transparent'}
      ], {duration: 1050, easing: 'ease-out'})
    }
  }
  return numbers
}
function renderExample() {
  for (const button of inserts) {
    const kind = button.dataset.insert
    const active = button.getAttribute('aria-pressed') === 'true'
    $('#' + kind + '-insert').hidden = !active
    changeIcon(button, active ? 'Minus' : 'Plus')
    button.querySelector('span').textContent = (active ? '移除' : '插入') + kindNames[kind]
  }
  const numbers = renumberExample()
  const hasImage = numbers.has('image-insert')
  between.hidden = hasImage
  $('#change-note').hidden = !hasImage
  resetExample.disabled = !inserts.some(button => button.getAttribute('aria-pressed') === 'true')
  $('#number-status').textContent = '环形图和两处正文引用为 Figure ' + numbers.get('weights') +
    '。原公式和原表格的引用为 Eq. (' + numbers.get('normalization') + ') 和 Table ' + numbers.get('tasks') + '。'
}
for (const button of inserts) {
  button.addEventListener('click', () => {
    button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'))
    renderExample()
  })
}
between.addEventListener('click', event => {
  imageToggle.click()
  if (event.detail === 0) imageToggle.focus({preventScroll: true})
})
resetExample.addEventListener('click', () => {
  inserts.forEach(button => button.setAttribute('aria-pressed', 'false'))
  renderExample()
  inserts[0].focus({preventScroll:true})
})
for (const button of $$('[data-jump]')) {
  button.addEventListener('click', () => {
    const chapter = $('#' + button.dataset.jump + '-chapter')
    showPlayer()
    start(Number(chapter.dataset.time))
    chapter.focus({preventScroll:true})
  })
}

// Local examples mirror the recording. No model request or visitor input is needed.
const aiJump = $('.ai-head .jump')
const demos = {
  write: ['ai', '看写作实录'],
  experiment: ['experiment', '看问答实录'],
  read: ['read', '看翻译实录']
}
for (const mode of $$('[data-mode]')) {
  mode.addEventListener('click', () => {
    for (const button of $$('[data-mode]')) {
      button.setAttribute('aria-pressed', String(button === mode))
      $('#' + button.getAttribute('aria-controls')).hidden = button !== mode
    }
    const [chapter, title] = demos[mode.dataset.mode]
    aiJump.dataset.jump = chapter
    aiJump.querySelector('span').textContent = title
  })
}
const selectedText = $('#ai-selection')
const originalText = selectedText.textContent
const extra = $('#ai-extra')
const reply = $('#ai-reply')
const applyEdit = $('#ai-apply')
const suggestions = {
  shorten: reply.textContent,
  polish: 'Each token can incorporate information from other positions in the sequence.',
  continue: 'Attention weights determine how much each position contributes to the resulting representation.'
}
let edit = 'shorten'
let applied = false
function previewEdit(accept) {
  applied = accept
  const append = edit === 'continue'
  const suggestion = suggestions[edit]
  selectedText.textContent = applied && !append ? suggestion : originalText
  selectedText.classList.toggle('accepted', applied)
  extra.hidden = !(applied && append)
  extra.textContent = extra.hidden ? '' : suggestion
  reply.textContent = suggestion
  applyEdit.textContent = applied ? '撤销' : append ? '插入下方' : '替换选区'
  applyEdit.classList.toggle('undo', applied)
  $('#ai-feedback').textContent = applied ? (append ? '已在下方插入新段落' : '已替换样稿中的选句') : '试试把建议写入上方样稿'
}
for (const button of $$('[data-edit]')) {
  button.addEventListener('click', () => {
    if (edit === button.dataset.edit) return
    edit = button.dataset.edit
    for (const option of $$('[data-edit]')) option.setAttribute('aria-pressed', String(option === button))
    previewEdit(false)
  })
}
applyEdit.addEventListener('click', () => previewEdit(!applied))
const temperature = $('#temperature')
function showWeights() {
  const value = temperature.valueAsNumber
  $('#temp-value').value = value.toFixed(1)
  const scores = [2, 1, 0, -1].map(score => Math.exp(score / value))
  const total = scores.reduce((sum, score) => sum + score)
  const weights = scores.map(score => (score / total * 100).toFixed(1) + '%')
  $$('.weights div').forEach((row, i) => {
    row.querySelector('i').style.width = weights[i]
    row.querySelector('b').textContent = weights[i]
  })
  temperature.setAttribute('aria-valuetext', value.toFixed(1) + '，最高权重 ' + weights[0])
}
temperature.addEventListener('input', showWeights)
showWeights()
const translate = $('#translate')
const translation = $('#ai-translation')
translate.addEventListener('click', () => {
  translation.hidden = !translation.hidden
  translate.textContent = translation.hidden ? '显示译文' : '收起译文'
  translate.setAttribute('aria-expanded', String(!translation.hidden))
})

// The thumbnails and the linked PDFs come from the same set of compiled samples.
const samples = $$('.choices button')
// Keep the paper height and layout steady when switching between A4 and Letter.
const a4 = new Set(['plain', 'review', 'elsevier-5p'])
const singleColumn = new Set(['lncs','elsevier','plain','review'])
samples.forEach(button => button.addEventListener('click', () => {
  if (button.getAttribute('aria-pressed') === 'true') return
  samples.forEach(option => option.setAttribute('aria-pressed', String(option === button)))
  const id = button.dataset.template
  const path = 'assets/templates/' + id
  const name = button.textContent.trim()
  const image = $('#sample')
  image.src = path + '.webp'
  image.alt = name + '版式样稿首页'
  const paper = $('.paper')
  paper.classList.toggle('a4', a4.has(id))
  paper.title = '打开 ' + name + ' PDF 样稿'
  paper.setAttribute('aria-label', paper.title)
  paper.href = $('.sample-link').href = path + '.pdf'
  $('#sample-title').textContent = name + (singleColumn.has(id) ? ' · 单栏' : ' · 双栏')
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    image.animate([{transform:'translate(-8px,-3px) rotate(-1deg)'}, {transform:'none'}],
      {duration: 290, easing:'cubic-bezier(.2,.75,.25,1)'})
  }
}))
