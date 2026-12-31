// The GitHub-hosted Ubuntu runner already has Chrome. No browser download,
// API key, network service or access to a personal library is required.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkParseUI } from './check-parse-ui.mjs'
import { checkPdfSetup } from './check-pdf-setup.mjs'
import { checkWritingAI } from './check-writing-ai.mjs'

const require = createRequire(new URL('../apps/desktop/package.json',import.meta.url))
const { chromium } = require('playwright-core')
const project = fileURLToPath(new URL('../',import.meta.url))
const desktop = resolve(project, 'apps/desktop/', process.argv.includes('--desktop') ? 'dist-desktop' : 'dist')
const website = resolve(project,'dist/website')
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml',
  '.webp':'image/webp','.png':'image/png','.mp4':'video/mp4','.pdf':'application/pdf','.mjs':'text/javascript','.woff2':'font/woff2'}
const server = createServer(async (req,res)=>{
  try {
    const url = new URL(req.url, 'http://localhost')
    const site = url.pathname.startsWith('/paper-maker/')
    const base = site ? website : desktop
    const relative = decodeURIComponent(url.pathname.slice(site?13:1))
    const file = resolve(base,relative || 'index.html')
    if (!file.startsWith(base + sep)) throw Error()
    const data = await readFile(file)
    res.writeHead(200, {'Content-Type':types[extname(file)] || 'application/octet-stream','Content-Length':data.length})
    res.end(data)
  } catch { res.writeHead(404).end() }
})
const browser = await chromium.launch({channel:'chrome', headless:true})
try {
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const base = 'http://127.0.0.1:'+server.address().port
  const errors = []
  const create = async(width,height)=>{
    const page = await browser.newPage({viewport:{width,height},locale:'zh-CN',reducedMotion:'reduce'})
    page.on('pageerror',err=>errors.push(err.message))
    page.on('response',res=>{if (res.status()>=400) errors.push(res.url())})
    page.setDefaultTimeout(10000)
    return page
  }
  for (const [width,height] of [[1400,950],[375,812]]) {
    const page = await create(width,height)
    await page.goto(base+'/paper-maker/')
    assert.equal(await page.locator('#papers li').count(),6)
    assert.ok(await page.evaluate(()=>document.body.scrollWidth <= window.innerWidth))
    await page.locator('.nav-get').click()
    await page.locator('dialog[open] #win').waitFor()
    await page.keyboard.press('Escape')
    const selected = page.locator('#ai-selection')
    const original = await selected.textContent()
    for (const edit of ['shorten','polish','continue']) {
      await page.click('[data-edit="'+edit+'"]')
      const suggestion = await page.textContent('#ai-reply')
      await page.click('#ai-apply')
      assert.equal(await selected.textContent(),edit==='continue' ? original : suggestion)
      assert.equal(await page.textContent('#ai-extra'),edit==='continue' ? suggestion : '')
      assert.equal(await page.textContent('#ai-apply'),'撤销')
      await page.click('#ai-apply')
      assert.equal(await selected.textContent(),original)
      assert.ok(await page.locator('#ai-extra').isHidden())
    }
    await page.click('[data-mode="experiment"]')
    assert.equal(await page.getAttribute('.ai-head .jump','data-jump'),'experiment')
    assert.deepEqual(await page.locator('.weights b').allTextContents(),['64.4%','23.7%','8.7%','3.2%'])
    await page.locator('#temperature').press('End')
    assert.equal(await page.textContent('.weights b'),'45.5%')
    await page.click('[data-mode="read"]')
    assert.equal(await page.getAttribute('.ai-head .jump','data-jump'),'read')
    assert.ok(await page.locator('#ai-translation').isHidden())
    await page.click('#translate')
    assert.ok(await page.locator('#ai-translation').isVisible())
    await page.click('#translate')
    assert.ok(await page.locator('#ai-translation').isHidden())
    await page.click('[data-mode="write"]')
    assert.equal(await page.getAttribute('.ai-head .jump','data-jump'),'ai')
    const refs = () => page.locator('[data-ref="weights"]').allTextContents()
    assert.deepEqual(await refs(),Array(3).fill('Figure 2'))
    await page.click('#between')
    assert.deepEqual(await refs(),Array(3).fill('Figure 3'))
    for (const kind of ['formula','table']) await page.click('[data-insert="'+kind+'"]')
    assert.deepEqual(await page.locator('.excerpt p mark').allTextContents(),
      ['Figure 1','Figure 3','Figure 3','Eq. (2)','Table 2'])
    await page.click('#reset-example')
    assert.deepEqual(await refs(),Array(3).fill('Figure 2'))
    for (const button of await page.locator('[data-template]').all()) {
      await button.click()
      const id = await button.getAttribute('data-template')
      assert.equal(await page.getAttribute('.sample-link','href'),'assets/templates/'+id+'.pdf')
      await page.locator('#sample').evaluate(img=>img.decode())
    }
    await page.close()
    console.log('Verified website at '+width+'px')
  }
  // Exercise the desktop bridge without opening an external tab, touching
  // the real clipboard, using a credential or loading the user's library.
  const settings = await create(900,570)
  await settings.addInitScript(() => {
    window.isTauri = true
    window.requests = []
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 0,
      invoke: async (command, args) => {
        if (command === 'entries') return []
        if (command === 'storage_path') return 'test-library'
        if (command.startsWith('plugin:')) return 0
        window.requests.push([command, Object.keys(args || {})])
      }
    }
    Object.defineProperty(navigator, 'clipboard', {
      value:{writeText: async text => { window.copiedText = text }}
    })
  })
  await settings.goto(base)
  await settings.click('.open-settings')
  await settings.click('#pm-settings-mineru')
  const portal = settings.locator('.token-portal')
  const tokenPage = 'https://mineru.net/apiManage/token'
  assert.equal(await portal.locator('a').getAttribute('href'),tokenPage)
  assert.equal(await portal.locator('.token-url').textContent(),tokenPage)
  assert.ok(await portal.evaluate(el => {
    const panel = el.closest('.settings-panel')
    return el.getBoundingClientRect().bottom <= panel.getBoundingClientRect().bottom &&
      panel.scrollWidth <= panel.clientWidth
  }))
  await settings.fill('#pm-mineru-key','fixture-only')
  await portal.getByRole('button',{name:'复制地址'}).click()
  assert.equal(await settings.evaluate(() => window.copiedText),tokenPage)
  await portal.locator('a').click()
  assert.deepEqual(await settings.evaluate(() => window.requests),[['open_mineru_token_page',[]]])
  assert.equal(await settings.inputValue('#pm-mineru-base'),'')
  assert.equal(await settings.inputValue('#pm-mineru-key'),'fixture-only')
  await settings.locator('.mineru-providers label').last().click()
  assert.equal(await portal.count(),0)
  await settings.close()
  console.log('Verified MinerU token page, copy action and local provider at 900px')

  // The PDF compiler is optional in CI. Exercise its desktop bridge, the
  // recovery path and the real PDF.js viewer with the checked-in IEEE proof.
  const editor = await create(1440,960)
  const sample = JSON.parse(await readFile(resolve(project,'output/pdf/AI 论文/papers.json'),'utf8'))
  const proof = await readFile(resolve(project,'output/compatibility/IEEE-英文样稿.pdf'))
  await editor.addInitScript(({sample,encoded}) => {
    window.isTauri = true
    window.compilations = 0
    localStorage.setItem('paper-maker.settings.v1',JSON.stringify({startInLibrary:true}))
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 0,
      invoke: async (cmd,args) => {
        if (cmd==='entries') return sample
        if (cmd==='storage_path') return 'temporary'
        if (cmd==='list_parsed_ids') return []
        if (cmd==='compile_paper') {
          if (++window.compilations===1) throw '未找到排版工具 Tectonic，请检查安装路径'
          if (window.compilations===2) return new ArrayBuffer(0)
          return Uint8Array.from(atob(encoded), c=>c.charCodeAt(0)).buffer
        }
        if (cmd==='save_pdf') {
          window.savedProof = args.bytes
          return true
        }
        if (cmd.startsWith('plugin:')) return 0
      }
    }
  },{sample,encoded:proof.toString('base64')})
  await editor.goto(base)
  await editor.locator('.shortcut.example').click()
  const preview = editor.locator('.live-preview')
  await preview.getByRole('button',{name:'PDF',exact:true}).click()
  await preview.getByText(/未找到排版工具 Tectonic/).waitFor()
  assert.ok(await preview.locator('.instant-stage').isVisible())
  const retry = preview.getByRole('button',{name:'重试'})
  await retry.click()
  await preview.getByText(/PDF 已生成，但预览加载失败/).waitFor()
  await retry.click()
  await preview.locator('.proof:not(.warming) canvas').first().waitFor()
  assert.equal(await preview.locator('.note,.instant-stage').count(),0)
  await preview.getByRole('button',{name:'预览 PDF'}).click()
  await editor.locator('.manuscript > .proof canvas').first().waitFor()
  await editor.getByRole('button',{name:'保存 PDF',exact:true}).click()
  await editor.waitForFunction(()=>window.savedProof)
  assert.equal(await editor.evaluate(()=>window.compilations),3)
  assert.ok(proof.equals(Buffer.from(await editor.evaluate(()=>window.savedProof))))
  await editor.close()
  console.log('Verified PDF compiler errors, retry, PDF preview and identical saved bytes')
  await checkPdfSetup(create,base,sample,proof)
  await checkWritingAI(create,base,sample)

  await checkParseUI(create, base)

  const page = await create(1440,960)
  await page.goto(base)
  await page.locator('.lib-tab').click()
  for (let i=0; i<2; i++) {
    await page.getByRole('button',{name:'导入',exact:true}).click()
    await page.locator('.samples').click()
    await page.locator('.incoming').first().waitFor()
    assert.equal(await page.locator('.incoming').count(),6)
    if (i>0) assert.equal(await page.locator('.incoming .similar').count(),6)
    await page.getByRole('button',{name:'确认导入'}).click()
    await page.locator('.import-library').waitFor({state:'hidden'})
    await page.locator('.table-scroll tbody tr[draggable]').first().waitFor()
    assert.equal(await page.locator('.table-scroll tbody tr[draggable]').count(),6)
    await page.reload()
    await page.locator('.lib-tab').click()
  }
  await page.locator('.shortcut.example').click()
  await page.locator('.ProseMirror').first().waitFor()
  assert.ok((await page.locator('.ProseMirror').first().innerText()).length>100)
  const body = page.locator('.draft-body .ProseMirror')
  const initial = await body.innerText()
  await page.getByRole('button',{name:'AI 助手',exact:true}).click()
  await page.getByRole('button',{name:'写作示例'}).click()
  await page.locator('.pm-demo .insert-reply').click()
  assert.match(await body.innerText(),/Self-attention lets each token/)
  await page.getByTitle('撤销',{exact:true}).click()
  assert.equal(await body.innerText(),initial)
  assert.deepEqual(errors,[])
  console.log('Verified six sample papers, deduplication after reload and English draft')
} finally {
  await browser.close()
  server.close()
}
