import assert from 'node:assert/strict'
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
const published = process.env.PUBLISHED_TAG || 'v' + version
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
for (const name of ['styles.css','site.js','assets/mark.svg','assets/paper-flight.webp',
  'assets/tour.mp4','assets/library.webp','assets/lucide-LICENSE.txt']) asset(name)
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
assert.doesNotMatch(html, /(?:href|src)="\.\.\//)
writeFileSync(join(site,'index.html'),html)
console.log('Built dist/website for ' + published)
