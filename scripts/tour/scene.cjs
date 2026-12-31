// Isolate recordings from the user's library, model settings and network.
// Read the same packaged webview, editor and PDF reader as the desktop app.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { createRequire } = require('node:module')
const desktop = createRequire(path.resolve('apps/desktop/package.json'))
const { chromium } = desktop('playwright-core')
const root = path.resolve('apps/desktop/dist-desktop')
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const read = (file) => fs.readFileSync(file, 'utf8')
const draft = require('./draft.json')

function library() {
  const folder = 'output/pdf/AI 论文'
  const papers = JSON.parse(read(path.join(folder, 'papers.json')))
  const paper = papers.find((p) => p.name === 'Transformer.pdf')
  if (!fs.existsSync(path.join(folder, paper.name)))
    throw Error('Place ' + paper.arxiv + ' at ' + path.join(folder, paper.name) + ' before recording')
  const pdf = path.join(folder, paper.name)
  const text = execFileSync('pdftotext', ['-layout', '-f', '1', '-l', '1', pdf, '-'], { encoding: 'utf8' })
  // Use a local parsed-page fixture for the two paragraphs in this scene.
  // Recording never requires an account or submits the PDF to a parser.
  const abstract = text
    .split(/Abstract\s*\n/)[1]
    .trim()
    .split(/\n\s*\n/)[0]
    .replace(/-\s*\n\s*/g, '-')
    .replace(/\s+/g, ' ')
  const split = abstract.indexOf('Experiments on')
  if (split < 80) throw Error('Unexpected abstract in the example PDF')
  const paragraphs = [
    ['heading', paper.title, [0.36, 0.14, 0.65, 0.21]],
    ['text', paper.author.replaceAll('; ', ', '), [0.19, 0.25, 0.81, 0.44]],
    ['heading', 'Abstract', [0.43, 0.48, 0.58, 0.52]],
    ['text', abstract.slice(0, split).trim(), [0.23, 0.525, 0.77, 0.61]],
    ['text', abstract.slice(split), [0.23, 0.61, 0.77, 0.79]],
  ]
  const blocks = paragraphs.map(([kind, markdown, bbox], i) => ({
    id: 'B' + (i + 1),
    kind,
    page: 1,
    sectionId: i < 2 ? 'B1' : 'B3',
    section: i < 2 ? paper.title : 'Abstract',
    level: i === 0 ? 1 : 2,
    markdown,
    bbox,
  }))
  const doc = {
    version: 1,
    source: 'markdown',
    pageCount: 15,
    parsedAt: 1,
    blocks,
    markdown: blocks.map((b) => b.markdown).join('\n\n'),
  }
  return { papers, primary: paper.id, pdf: fs.readFileSync(pdf).toString('base64'), doc, draft }
}

async function charts(browser, dir) {
  // The exact SVG plots used by the interactive example on the site.
  const page = await browser.newPage({ viewport: { width: 260, height: 140 }, deviceScaleFactor: 4 })
  await page.route('**/*', (r) => r.abort())
  const html = read('apps/website/index.html')
  const charts = []
  for (const [name, uid] of [
    ['scores', '4'],
    ['weights', '2'],
    ['exp', ''],
  ]) {
    const body = html
      .split('<symbol id="chart-' + name + '"')[1]
      .split('</symbol>')[0]
      .split(/>(.*)/s)[1]
    await page.setContent(
      '<style>body{margin:0}</style><svg width="260" height="140" xmlns="http://www.w3.org/2000/svg">' +
        body +
        '</svg>',
    )
    const bytes = await page.screenshot({ path: path.join(dir, name + '.png') })
    if (uid) charts.push([uid.padStart(32, '0') + '.png', bytes.toString('base64')])
  }
  await page.close()
  return charts
}

async function init(plan = false) {
  const scale = plan ? 1 : 2
  const dir = path.resolve(plan ? 'dist/tour/rehearsal' : 'dist/tour')
  fs.mkdirSync(dir, { recursive: true })
  const data = library()
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: [
      '--disable-background-timer-throttling',
      '--force-color-profile=srgb',
      '--disable-component-update',
      '--disable-background-networking',
      '--disable-sync',
    ],
  })
  const fixtures = await charts(browser, dir)
  const p = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: scale,
    locale: 'zh-CN',
    colorScheme: 'dark',
    serviceWorkers: 'block',
  })
  const errs = []
  p.on('pageerror', (err) => {
    errs.push(err.message)
    console.error(err.message)
  })
  p.setDefaultTimeout(4300)
  await p.route('**/*', async (r) => {
    const url = new URL(r.request().url())
    if (['blob:', 'data:'].includes(url.protocol)) return r.continue()
    if (url.host !== 'localhost') return r.abort()
    const n = decodeURIComponent(url.pathname)
    const file = path.join(root, n === '/' ? '/index.html' : n)
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return r.abort()
    return r.fulfill({ path: file, contentType: n.endsWith('.mjs') ? 'text/javascript' : undefined })
  })
  const shot = async (name) => p.screenshot({ path: path.join(dir, name + '.png'), animations: 'disabled' })
  const btn = (name, panel = p) => panel.getByRole('button', { name, exact: true })
  const l = (q) => p.locator(q).first()
  await p.addInitScript(({ draft, papers, primary, pdf, doc }) => {
    localStorage.setItem('paper-maker.manuscript.v2.' + draft.info.id, JSON.stringify(draft))
    localStorage.setItem(
      'paper-maker.settings.v1',
      JSON.stringify({
        startInLibrary: true,
        base: 'http://localhost:11434/v1',
        model: '演示模型',
        auth: 'none',
        history: false,
      }),
    )
    window.isTauri = true
    const bytes = Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0))
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 0,
      invoke: async (cmd, args) => {
        if (cmd === 'entries') return structuredClone(papers)
        if (cmd === 'storage_path') return 'Paper Maker'
        if (cmd === 'read_blob') return bytes.slice().buffer
        if (cmd === 'list_parsed_ids') return [primary]
        if (cmd === 'load_parsed' && args.blobId === primary) return { doc, images: [], translations: {} }
        if (cmd === 'chat')
          return '主流的序列转换模型使用由编码器和解码器组成的复杂循环或卷积网络。表现最好的模型还通过注意力机制连接两者。我们提出一种简洁的新架构 Transformer，仅依靠注意力机制，完全省去循环和卷积。'
        if (cmd === 'chat_stream')
          return new Promise((resolve) => {
            window.feed = (part) => args.onEvent.onmessage({ event: 'delta', data: part })
            window.complete = resolve
          })
        if (cmd.startsWith('plugin:')) return 0
      },
    }
  }, data)
  await p.goto('http://localhost/')
  await l('.catalog tbody .name').waitFor()
  await p.evaluate(() => document.fonts.ready)
  await p.evaluate(
    (fixtures) =>
      new Promise((resolve, reject) => {
        const opening = indexedDB.open('paper-maker.figures', 1)
        opening.onupgradeneeded = () => opening.result.createObjectStore('images')
        opening.onerror = () => reject(opening.error)
        opening.onsuccess = () => {
          const db = opening.result
          const tx = db.transaction('images', 'readwrite')
          for (const [key, b64] of fixtures)
            tx.objectStore('images').put(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)).buffer, key)
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
    fixtures,
  )
  return { p, browser, shot, btn, l, wait, errs, dir }
}
module.exports = { init }
