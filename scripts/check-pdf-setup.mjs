import assert from 'node:assert/strict'

// The browser test bridge uses a canned proof. All network and file writing
// commands are intercepted; the native download test is strictly opt-in.
export async function checkPdfSetup(create, base, sample, proof) {
  const page = await create(1440,920)
  await page.addInitScript(({sample,encoded}) => {
    window.isTauri = true
    localStorage.setItem('paper-maker.settings.v1', JSON.stringify({startInLibrary:true}))
    const missing = {origin:'missing',version:'0.17.0',downloadBytes:21704674}
    const installed = {...missing,origin:'managed',downloadBytes:0}
    const state = window.tools = {status:missing, downloads:[], compiled:[], cancelled:0}
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 0,
      invoke: async (command,args) => {
        if (command==='entries') return sample
        if (command==='storage_path') return 'temporary'
        if (command==='list_parsed_ids') return []
        if (command==='pdf_tool_status') return state.status
        if (command==='compile_paper') {
          state.compiled.push(args.tex.includes('Revision while preparing'))
          if (!state.ready) throw {kind:'pdf_setup',status:state.status,profile:{template:'ieee',chinese:false}}
          return Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer
        }
        if (command==='prepare_pdf_tools') {
          state.downloads.push({keys:Object.keys(args).sort(),downloadEngine:args.downloadEngine,template:args.template,chinese:args.chinese})
          state.id = args.requestId
          if (state.downloads.length===1) throw '测试下载中断'
          state.update = (stage,completed,total) => args.onProgress.onmessage({stage,completed,total})
          state.update('download',5000,10000)
          return new Promise((resolve,reject)=>{
            state.finish = () => {state.ready=true; state.status=installed; resolve(installed)}
            state.cancel = () => {state.cancelled++; reject('已取消排版准备')}
          })
        }
        if (command==='cancel_pdf_setup' && state.id===args.requestId) state.cancel()
        if (command.startsWith('plugin:')) return 0
      }
    }
  },{sample,encoded:proof.toString('base64')})
  await page.goto(base)
  const setup = page.locator('dialog.pdf-setup[open]')
  const choose = name=>setup.getByRole('button',{name,exact:true}).click()
  const downloads = ()=>page.evaluate(()=>window.tools.downloads)
  const settings = async()=>{
    await page.locator('.open-settings').click()
    await page.locator('#pm-settings-writing').click()
  }
  await page.setViewportSize({width:900,height:570})
  await settings()
  await page.getByRole('button',{name:'准备安装'}).click()
  assert.ok(await setup.evaluate(d => d.scrollWidth <= d.clientWidth && d.scrollHeight <= d.clientHeight))
  await choose('暂不下载')
  await page.getByRole('button',{name:'关闭设置'}).click()
  await page.setViewportSize({width:1440,height:920})
  await page.locator('.shortcut.example').click()
  const preview = page.locator('.live-preview')
  const pdf = preview.getByRole('button',{name:'PDF',exact:true})
  await pdf.click()
  await setup.getByText('约 21.7 MB').waitFor()
  await preview.getByText('等待确认').waitFor()
  assert.match(await setup.innerText(),/IEEE 会议/)
  assert.match(await setup.innerText(),/本机编译/)
  await choose('先用即时排版')
  await preview.locator('.mode button:first-child[aria-pressed=true]').waitFor()
  assert.deepEqual(await downloads(),[])
  await preview.getByRole('button',{name:'预览 PDF'}).click()
  await setup.waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.compile-mask').waitFor({state:'hidden'})
  assert.deepEqual(await downloads(),[])
  await pdf.click()
  await choose('下载并继续')
  await setup.getByText('测试下载中断').waitFor()
  await choose('重试')
  await setup.getByText('50%',{exact:true}).waitFor()
  await choose('取消下载')
  await setup.waitFor({state:'hidden'})
  assert.equal(await page.evaluate(()=>window.tools.cancelled),1)
  await preview.locator('.mode button:first-child[aria-pressed=true]').waitFor()
  await page.evaluate(()=>{window.tools.status = {origin:'system',version:'0.17.0',downloadBytes:0}})
  await pdf.click()
  await setup.getByText('还需要模板资源').waitFor()
  assert.doesNotMatch(await setup.innerText(), /下载并继续|约 21.7 MB/)
  await choose('先用即时排版')
  await preview.locator('.mode button:first-child[aria-pressed=true]').waitFor()
  assert.equal((await downloads()).length,2)
  await page.evaluate(()=>{window.tools.status = {origin:'missing',version:'0.17.0',downloadBytes:21704674}})
  await pdf.click()
  await choose('下载并继续')
  await setup.getByText('50%',{exact:true}).waitFor()
  await page.evaluate(()=>window.tools.update('resources',28,0))
  await setup.getByText('第 28 个文件').waitFor()
  await choose('后台准备')
  await page.locator('.pdf-background').waitFor()
  await page.locator('.draft-title textarea').fill('Revision while preparing')
  await page.evaluate(()=>window.tools.finish())
  await preview.locator('.proof:not(.warming) canvas').first().waitFor()
  assert.equal(await page.evaluate(()=>window.tools.compiled.at(-1)),true)
  assert.equal((await downloads()).length,3)
  await preview.getByRole('button',{name:'即时',exact:true}).click()
  await pdf.click()
  await preview.locator('.proof:not(.warming) canvas').first().waitFor()
  assert.equal((await downloads()).length,3)
  await settings()
  await page.getByRole('button',{name:'准备资源'}).click()
  await setup.getByLabel('同时准备中文排版资源').check()
  await setup.getByText(/宋体或 Noto Serif/).waitFor()
  await choose('检查并补齐资源')
  await setup.getByText('50%',{exact:true}).waitFor()
  await page.evaluate(()=>window.tools.finish())
  await setup.waitFor({state:'hidden'})
  await page.getByText(/已通过离线试排/).waitFor()
  const calls = await downloads()
  assert.equal(calls.at(-1).downloadEngine,false)
  assert.equal(calls.at(-1).chinese,true)
  assert.equal(calls[0].downloadEngine,true)
  for (const c of calls) assert.deepEqual(c.keys,['chinese','downloadEngine','onProgress','requestId','template'])
  await page.close()
  console.log('Verified opt-in PDF tool setup, decline, cancel, retry, background edits, cache and resources only')
}
