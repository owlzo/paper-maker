import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = path => readFileSync(join(root, path), 'utf8')
const site = join(root, 'dist/website')
const version = JSON.parse(read('apps/desktop/package.json')).version
const valid = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/
assert.match(version, valid)
assert.equal(JSON.parse(read('apps/desktop/src-tauri/tauri.conf.json')).version, version)
assert.equal(read('apps/desktop/src-tauri/Cargo.toml').match(/^version = "([^"]+)"/m)?.[1], version)
if (process.env.GITHUB_REF_TYPE === 'tag') {
  assert.equal(process.env.GITHUB_REF_NAME, 'v' + version, 'Release tag must match all three application versions')
}

// Only a release that already has both archives and checksums goes live.
// This also allows the development branch to advance ahead of the website.
const pending = process.env.PUBLISHED_TAG === 'pending'
const published = pending ? 'v' + version : process.env.PUBLISHED_TAG || 'v' + version
assert.ok(published.startsWith('v'))
assert.match(published.slice(1), valid)
const repository = 'https://github.com/wqlttt/paper-maker'
const release = repository + '/releases/'
const copy = (from, to) => {
  const dest = join(site, to)
  mkdirSync(dirname(dest), {recursive:true})
  copyFileSync(join(root,from),dest)
}
const asset = path => copy('apps/website/'+path,path)
let html = read('apps/website/index.html')
// Keep new markup paired with its stylesheet and script across Pages cache updates.
for (const name of ['styles.css', 'site.js']) {
  asset(name)
  const revision = createHash('sha256').update(read('apps/website/' + name)).digest('hex').slice(0,12)
  html = html.replace('"' + name + '"', '"' + name + '?v=' + revision + '"')
}
for (const name of ['assets/mark.svg','assets/paper-flight.webp',
  'assets/tour.mp4','assets/tour-mobile.mp4','assets/library.webp','assets/lucide-LICENSE.txt']) asset(name)
for (const [, id] of html.matchAll(/data-template="([a-z0-9-]+)"/g)) {
  for (const ext of ['pdf','webp']) asset('assets/templates/' + id + '.' + ext)
}
for (const ext of ['ris','bib','json']) {
  const from = 'output/compatibility/Zotero/AI论文.' + ext
  const dest = 'assets/papers/Paper-Maker-AI.' + ext
  copy(from, dest)
  html = html.replaceAll('../../'+from,dest)
}
html = html.replaceAll(/<span class="version">v[\w.-]+<\/span>/g,'<span class="version">'+published+'</span>')
  .replace(/releases\/tag\/v[\w.-]+/g,'releases/tag/'+published)
  .replaceAll(/\.\.\/\.\.\/demo\/Paper-Maker-[\w.-]+-(Windows-x64|macOS-arm64)\.zip/g,
    (_,platform) => release + 'download/' + published + '/Paper-Maker-' + published.slice(1) + '-' + platform + '.zip')
if (pending) {
  const progress = repository + '/actions/workflows/ci.yml'
  html = html.replace(/<div class="platform">[\s\S]*?(?=<button id="watch">)/,
    '<a class="primary" href="#writing">试试自动改号</a>\n          ')
    .replaceAll('桌面预览版<span class="version">','正在构建<span class="version">')
    .replaceAll('下载试用','构建进度')
    .replaceAll('下载 Paper Maker','预览版构建进度')
    .replaceAll(/href="https:\/\/github\.com\/wqlttt\/paper-maker\/releases\/download\/[^"]+" download/g,
      'href="'+progress+'" target="_blank" rel="noopener noreferrer"')
    .replaceAll('#i-ArrowDownToLine','#i-ChevronDown')
    .replaceAll('href="'+release+'tag/'+published+'"','href="'+progress+'"')
    .replace('查看发布说明与 SHA-256 校验值 ↗','在 GitHub 上查看实时构建进度 ↗')
    .replace('<p>macOS 版使用本地签名，','<p>双端预览包正在构建，完成后可在此下载。macOS 版使用本地签名，')
}
assert.doesNotMatch(html, /(?:href|src)="\.\.\//)
writeFileSync(join(site,'index.html'),html)
console.log('Built dist/website for ' + published)
