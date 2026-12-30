import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Script } from 'node:vm'

const root = new URL('../dist/website/',import.meta.url)
const read = path => readFileSync(new URL(path,root),'utf8')
const html = read('index.html')
const version = process.env.PUBLISHED_TAG || 'v' + JSON.parse(readFileSync(new URL('../apps/desktop/package.json',import.meta.url))).version
const release = 'https://github.com/wqlttt/paper-maker/releases/'
const hrefs = Array.from(html.matchAll(/(?:href|src|poster)="([^"]+)"/g), m => m[1])

test('the page loads the matching script and styles and leaves the video on demand', () => {
  for (const name of ['styles.css','site.js']) {
    const revision = createHash('sha256').update(read(name)).digest('hex').slice(0,12)
    assert.ok(hrefs.includes(name + '?v=' + revision))
  }
  new Script(read('site.js'), {filename:'site.js'})
  assert.match(html, /<video [^>]*preload="none"/)
  assert.ok(html.includes('id="retry-video"'))
  assert.ok(hrefs.includes('assets/tour.mp4'))
  assert.ok(html.includes('data-lite-src="assets/tour-mobile.mp4"'))
  const mobile = readFileSync(new URL('assets/tour-mobile.mp4',root))
  assert.equal(mobile.subarray(4,8).toString(),'ftyp')
  assert.ok(mobile.length < readFileSync(new URL('assets/tour.mp4',root)).length / 3)
})

test('website works from a project subdirectory and contains no private downloads', () => {
  const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g),m=>m[1])
  assert.equal(ids.length,new Set(ids).size)
  for (const href of hrefs) {
    if (href.startsWith('#')) assert.ok(ids.includes(href.slice(1)),href)
    else if (!href.startsWith('https://')) {
      assert.ok(!href.startsWith('/') && !href.includes('..'),href)
      assert.ok(readFileSync(new URL(href,root)).length,href)
    }
  }
  const files = readdirSync(root,{recursive:true})
  assert.ok(!files.some(f=>/\.zip$|(?:^|\/)\.|README|sqlite|\.env|\.key$|\.lock$/i.test(f)))
  assert.equal(files.filter(f=>f.endsWith('.pdf')).length,8)
  assert.equal(new Set(html.match(/data-template="[^"]+"/g)).size,8)
  assert.equal(html.match(/data-time="/g).length,7)
  assert.equal(readFileSync(new URL('assets/tour.mp4',root)).subarray(4,8).toString(),'ftyp')
})

test('only online releases have download buttons', () => {
  if (version==='pending') {
    assert.ok(hrefs.includes('https://github.com/wqlttt/paper-maker/actions/workflows/ci.yml'))
    assert.ok(!hrefs.some(h=>h.startsWith(release)))
    assert.ok(!html.includes('id="quick-get"'))
    return
  }
  for (const platform of ['macOS-arm64','Windows-x64']) {
    const url = release+'download/'+version+'/Paper-Maker-'+version.slice(1)+'-'+platform+'.zip'
    assert.equal(hrefs.filter(href=>href===url).length,platform==='macOS-arm64'?2:1)
  }
  assert.ok(hrefs.includes(release+'tag/'+version))
  assert.equal(html.split('class="version">'+version+'<').length,3)
})

test('all six arXiv versions are linked and downloadable in three bibliography formats', () => {
  const papers = JSON.parse(readFileSync(new URL('../output/pdf/AI 论文/papers.json',import.meta.url)))
  const formats = ['json','ris','bib'].map(ext=>read('assets/papers/Paper-Maker-AI.'+ext))
  assert.equal(new Set(papers.map(p=>p.arxiv)).size,6)
  assert.equal(JSON.parse(formats[0]).length,6)
  assert.equal(formats[1].match(/^TY  -/gm).length,6)
  assert.equal(formats[2].match(/^@/gm).length,6)
  for (const paper of papers) {
    assert.equal(paper.source, 'https://arxiv.org/abs/'+paper.arxiv)
    assert.ok(hrefs.includes(paper.source))
    for (const format of formats) assert.ok(format.includes(paper.arxiv),paper.name)
  }
})
