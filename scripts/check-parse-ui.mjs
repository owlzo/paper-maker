import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { checkChatUI } from './check-chat-ui.mjs'

// Exercise the real Web Worker, IndexedDB and PDF.js. The bridge is a local
// fixture: there is no token and the only PDF is a bundled template preview.
export async function checkParseUI(create, base) {
  const page = await create(1440, 930)
  const pdf = await readFile(new URL('../apps/website/assets/templates/ieee.pdf', import.meta.url))
  await page.addInitScript(encoded => {
    window.isTauri = true
    window.uploads = []
    window.started = []
    window.translations = []
    window.exports = []
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      writeText: async text => { window.copied = text },
    }})
    const pdfBytes = Uint8Array.from(atob(encoded), c=>c.charCodeAt(0))
    const item = id => ({ id, kind:'pdf', title:id+' paper', name:id+'.pdf', project:'Reading',
      size:pdfBytes.length, author:'Writer', year:'2025', modified:1, summary:'', unread:false, star:false })
    const papers = [item('First'),item('Second'),item('Cached'),{...item('Record'),kind:'record'},item('Third'),item('Private')]
    const blocks = [
      {type:'text', text:'First paper',text_level:1,page_idx:0,bbox:[100,100,900,200]},
      {type:'text', text:'Abstract',text_level:1,page_idx:0,bbox:[100,200,900,250]},
      {type:'text', text:'We compare $x_i$ with **two baselines**.',page_idx:0,bbox:[100,260,900,360]},
      {type:'equation', text:'\\frac{1}{n}\\sum_i x_i',page_idx:0},
      {type:'table', table_body:'<table><tr><td>Model</td><td>Score</td></tr><tr><td>A</td><td>1</td></tr></table>',page_idx:0},
      ...Array.from({length:15},(_,i)=>({type:'text',text:'Body of the paper. '+i,page_idx:0})),
      {type:'text',text:'1 Introduction',text_level:1,page_idx:1},
    ]
    const prefs = {startInLibrary:true, base:'https://test.invalid',model:'demo',auth:'none',
      mineruProvider:'cloud',mineruBase:'https://parser.invalid',mineruAuth:'system',parseInterval:5}
    localStorage.setItem('paper-maker.settings.v1',JSON.stringify(prefs))
    const docs=JSON.parse(sessionStorage.getItem('fixtures')||'{}')
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 0,
      invoke: async (cmd,args) => {
        if (cmd==='entries') return papers
        if (cmd==='storage_path') return 'temporary'
        if (cmd==='read_blob') return pdfBytes.slice().buffer
        if (cmd==='export_text') {
          window.exports.push({name:args.name,text:args.text})
          return true
        }
        if (cmd==='list_parsed_ids') return ['Cached',...Object.keys(docs)]
        if (cmd==='mineru_parse') {
          window.uploads.push(args.blobId)
          window.started.push(Date.now())
          args.onProgress.onmessage({stage:'submitted',batchId:'batch-'+args.blobId,message:'模拟解析中'})
          await new Promise(resolve=>{ window.finish=resolve })
          return new TextEncoder().encode(JSON.stringify(blocks)).buffer
        }
        if (cmd==='save_parsed_bundle') {
          const n = new DataView(args.buffer).getUint32(0,true)
          const {blobId,doc,images}=JSON.parse(new TextDecoder().decode(args.slice(4,4+n)))
          docs[blobId]={doc,images,translations:{}}
          sessionStorage.setItem('fixtures',JSON.stringify(docs))
          return true
        }
        // IPC returns a copy. Sharing the backing object with Vue would
        // mutate its raw values behind the reactive cache on every save.
        if (cmd==='load_parsed') return structuredClone(docs[args.blobId] || null)
        if (cmd==='save_block_translations') {
          const tr = docs[args.blobId].translations
          tr[args.lang] = { ...tr[args.lang], ...Object.fromEntries(args.entries) }
          sessionStorage.setItem('fixtures',JSON.stringify(docs))
          return
        }
        if (cmd==='chat') {
          const text = args.messages.at(-1).content
          window.translations.push(text)
          if (text==='Body of the paper. 0') return '论文正文。'
          return '我们将其与两种基线方法进行比较。'
        }
        if (cmd.startsWith('plugin:')) return 0
      },
    }
  }, pdf.toString('base64'))
  await page.goto(base)
  const rows = page.locator('.table-scroll tbody tr[draggable]')
  await page.locator('[data-parse="已解析"]').waitFor()
  for (const i of [0,1,2,3]) await rows.nth(i).locator('[type=checkbox]').click()
  await page.locator('.parse-action').click()
  const dialog = page.locator('.parse-dialog')
  await dialog.waitFor()
  assert.match(await dialog.innerText(),/2 份 PDF 可解析/)
  assert.match(await dialog.innerText(),/parser\.invalid/)
  assert.equal(await page.evaluate(()=>window.uploads.length),0)
  await dialog.getByText('加入解析队列',{exact:true}).click()
  await page.waitForFunction(()=>!!window.finish)
  await page.click('.parse-dock-open')
  await dialog.getByText('暂停',{exact:true}).click()
  await dialog.getByText('收起',{exact:true}).click()
  await rows.nth(0).dblclick()
  await page.locator('.pmr-paper canvas').first().waitFor()
  await page.evaluate(()=>window.finish())
  await page.locator('.pmr-mode-group').waitFor()
  assert.equal(await page.locator('.pmr-mode-group [aria-pressed=true]').innerText(),'PDF')
  assert.deepEqual(await page.evaluate(()=>window.uploads),['First'])
  await page.reload()
  await page.locator('.parse-dock-open').waitFor()
  assert.match(await page.locator('.parse-dock-open').innerText(),/已暂停/)
  await page.click('.parse-dock-open')
  await dialog.getByTitle('移出队列').click()
  await dialog.getByTitle('打开解析结果').click()
  await page.locator('.pmr-source-bar').waitFor()
  await page.locator('.pmp-doc .pm-md-table').waitFor()
  assert.equal(await page.locator('.pmp-paper h1').count(),1)
  assert.equal(await page.locator('.pmp-doc math').count(),2)
  assert.equal(await page.locator('.pmp-break').count(),1)
  await page.getByTitle('显示识别框').click()
  await page.locator('.pmr-boundary').first().waitFor()
  assert.equal(await page.locator('.pmr-boundary').count(),3)
  const tools = page.getByRole('group',{name:'正文工具栏'})
  const action = name => page.getByRole('menuitem',{name,exact:true})
  const more = tools.getByRole('button',{name:'更多阅读操作'})
  const show = tools.getByRole('button',{name:'译文',exact:true})
  const scroll = page.locator('.pmp-scroll')
  const source = await page.evaluate(()=>JSON.parse(sessionStorage.getItem('fixtures')).First.doc)
  assert.deepEqual(await page.locator('.pmr-mode-group button').allTextContents(),['PDF','对照','正文'])
  assert.doesNotMatch(await tools.innerText(),/Markdown|JSON/)
  assert.equal(await show.count(),0)
  assert.equal(await page.locator('.pmp-json').count(),0)
  await tools.getByRole('button',{name:'章节目录'}).click()
  await page.locator('.pmp-outline').waitFor()
  await page.getByLabel('关闭章节目录').click()
  const font = tools.getByTitle('调节正文字号')
  const fontSize = () => page.locator('.pmp-paper').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))
  const initial = await fontSize()
  await font.click()
  await action('放大字号').click()
  assert.ok(await fontSize() > initial)
  await font.click()
  await action('恢复默认字号').click()
  assert.equal(await fontSize(),initial)
  await more.click()
  await action('复制全文').click()
  assert.equal(await page.evaluate(()=>window.copied),source.markdown)
  await more.click()
  await action('导出 Markdown').click()
  await more.click()
  await action('导出 JSON').click()
  const saved = await page.evaluate(()=>window.exports)
  assert.deepEqual(saved[0],{name:'First.md',text:source.markdown})
  assert.equal(saved[1].name,'First.json')
  assert.deepEqual(JSON.parse(saved[1].text),source)
  // A diagnostic preview must not replace the paper or change its viewport.
  await scroll.evaluate(el=>{el.scrollTop=120})
  const before = await scroll.evaluate(el=>el.scrollTop)
  assert.ok(before > 0)
  await more.click()
  await action('查看解析数据').click()
  const data = page.locator('.pmp-data[open]')
  assert.equal(await data.locator('.pmp-json').textContent(),saved[1].text)
  await data.getByText('复制 JSON',{exact:true}).click()
  assert.equal(await page.evaluate(()=>window.copied),saved[1].text)
  await page.keyboard.press('Escape')
  await page.locator('.pmp-json').waitFor({state:'detached'})
  assert.equal(await scroll.evaluate(el=>el.scrollTop),before)
  assert.ok(await more.evaluate(el=>document.activeElement===el))
  await more.click()
  await page.keyboard.press('Escape')
  await scroll.evaluate(el=>{el.scrollTop=0})
  assert.deepEqual(await page.evaluate(()=>window.translations),[])
  const para = page.locator('.pmp-row[data-block-id=B3]')
  await para.hover()
  await para.getByTitle('翻译此段').click()
  await para.locator('.pmp-tr:not(.loading)').waitFor()
  assert.ok(await para.evaluate(el=>el.querySelector('.pmp-tr').getBoundingClientRect().top >= el.querySelector('.pmp-content').getBoundingClientRect().bottom))
  await para.getByTitle('收起此段译文').click()
  await para.getByTitle('显示此段译文').click()
  assert.equal(await show.getAttribute('aria-pressed'),'true')
  await tools.getByTitle('选择翻译范围').click()
  const ranges = await page.getByRole('menuitem').allTextContents()
  assert.deepEqual(ranges.map(text=>text.trim()),['翻译所选段落','翻译当前章节','翻译全文'])
  await page.keyboard.press('Escape')
  await page.getByTitle('隐藏全部译文').click()
  assert.equal(await show.getAttribute('aria-pressed'),'false')
  assert.equal(await page.locator('.pmp-tr').count(),0)
  await page.getByTitle('显示已有译文').click()
  await page.getByTitle('单独阅读正文').click()
  assert.ok(!await page.locator('.pmr-stage').isVisible())
  assert.equal(await page.locator('.pmp-tr').count(),1)
  assert.deepEqual(await page.evaluate(()=>window.translations),['We compare $x_i$ with **two baselines**.'])
  assert.deepEqual(await page.evaluate(()=>window.uploads),[])
  await page.setViewportSize({width:900,height:570})
  await page.getByTitle('左侧 PDF，右侧正文').click()
  assert.ok(await page.locator('.pmp-subbar').evaluate(el=>el.scrollWidth<=el.clientWidth))
  for (const control of [more,show,font,tools.getByTitle('选择翻译范围'),tools.getByTitle('章节目录')]) {
    assert.ok(await control.isVisible())
  }
  await more.click()
  assert.ok(await page.getByRole('menu',{name:'阅读操作'}).evaluate(el=>el.getBoundingClientRect().right<=innerWidth))
  await page.keyboard.press('Escape')
  // Stored translations can be opened and toggled without touching the model.
  await page.setViewportSize({width:1440,height:930})
  await page.reload()
  await page.click('.parse-dock-open')
  await dialog.getByTitle('打开解析结果').click()
  await para.locator('.pmp-tr:not(.loading)').waitFor()
  assert.match(await para.locator('.pmp-tr').innerText(),/两种基线/)
  await para.hover()
  await para.getByTitle('收起此段译文').click()
  await para.getByTitle('显示此段译文').click()
  assert.deepEqual(await page.evaluate(()=>window.translations),[])
  // A partial import, replacement or removal must never silently erase the
  // saved translation. Cancelling any of them also avoids a new submission.
  const warning = page.locator('.pmr-replace[open]')
  for (const label of ['重新用 MinerU 解析','清除解析缓存','导入解析结果']) {
    await page.getByTitle('MinerU 解析管理').click()
    if (label === '导入解析结果') {
      const filePicker = page.waitForEvent('filechooser')
      await page.getByRole('menuitem',{name:label}).click()
      await (await filePicker).setFiles({name:'preview.md',mimeType:'text/markdown',buffer:Buffer.from('# Sample')})
    } else await page.getByRole('menuitem',{name:label}).click()
    assert.match(await warning.innerText(),/1 条缓存译文/)
    await warning.getByText('取消').click()
    assert.match(await para.locator('.pmp-tr').innerText(),/两种基线/)
  }
  assert.deepEqual(await page.evaluate(()=>window.uploads),[])

  const body = page.locator('.pmp-row[data-block-id=B6]')
  await body.hover()
  await body.getByTitle('翻译此段').click()
  await body.locator('.pmp-tr:not(.loading)').waitFor()
  assert.equal(await page.locator('.pmp-tr').count(),2)
  await page.getByTitle('隐藏全部译文').click()
  await para.hover()
  await para.getByTitle('显示此段译文').click()
  assert.equal(await body.locator('.pmp-tr').count(),0)
  assert.equal(await para.locator('.pmp-tr').count(),1)
  assert.deepEqual(await page.evaluate(()=>window.translations),['Body of the paper. 0'])

  await checkChatUI(page)

  // Check the real scheduler, filtering and right-click action with another
  // paper outside the selection. No user interaction triggers the second job.
  await page.locator('.lib-tab').click()
  await page.selectOption('select[aria-label="更多筛选"]','已解析')
  assert.equal(await rows.count(),2)
  await page.selectOption('select[aria-label="更多筛选"]','待解析')
  assert.equal(await rows.count(),3)
  await page.click('.parse-dock-open')
  await dialog.getByText('清除已完成',{exact:true}).click()
  await page.keyboard.press('Escape')
  for (const i of [0,1]) await rows.nth(i).locator('[type=checkbox]').click()
  await rows.first().click({button:'right'})
  await page.getByRole('menuitem',{name:'加入解析队列'}).click()
  assert.match(await dialog.innerText(),/2 份 PDF 可解析/)
  await dialog.getByText('加入解析队列',{exact:true}).click()
  await page.waitForFunction(()=>window.uploads.length===1)
  await page.evaluate(()=>window.finish())
  await page.waitForFunction(()=>window.uploads.length===2,null,{timeout:15000})
  assert.ok(await page.evaluate(()=>window.started[1]-window.started[0] >= 4800))
  await page.evaluate(()=>window.finish())
  await page.waitForFunction(()=>document.querySelector('.parse-dock-open')?.innerText.includes('解析完成'))
  assert.deepEqual(await page.evaluate(()=>window.uploads),['Second','Third'])
  assert.equal(await rows.count(),1)
  assert.match(await rows.first().innerText(),/Private/)
  assert.deepEqual(await page.evaluate(()=>window.translations),['Body of the paper. 0'])
  await page.close()
  console.log('Verified PDF queue, restart, reader toolbar and exports, source boxes and explicit inline translation')
}
