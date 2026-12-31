import assert from 'node:assert/strict'

// Reuse the reader's single-document test fixture. Only the bridge is mocked:
// questions, streaming, Markdown, generated panels and history use the app.
export async function checkChatUI(page) {
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke
    const fixture = window.pmTest = { requests:[], saved:null, clipboard:'' }
    Object.defineProperty(navigator,'clipboard',{ configurable:true, value:{
      writeText:async text => { fixture.clipboard = text },
    } })
    window.__TAURI_INTERNALS__.invoke = async (cmd,args) => {
      if (cmd === 'load_chat_session') return structuredClone(fixture.saved)
      if (cmd === 'save_chat_session') {
        fixture.saved = structuredClone(args.data)
        return
      }
      if (cmd === 'cancel_chat') {
        // A stalled native stream may return after the UI already stopped it.
        fixture.late = fixture.finish
        return
      }
      if (cmd === 'chat_stream') {
        return new Promise(resolve => {
          let answer = ''
          fixture.requests.push(args.messages)
          fixture.delta = data => {
            answer += data
            args.onEvent.onmessage({event:'delta',data})
          }
          fixture.finish = (last='') => {
            // Include trailing text delivered only in the final IPC response.
            args.onEvent.onmessage({event:'done'})
            resolve(answer+last)
          }
        })
      }
      return original(cmd,args)
    }
  })
  const chat = page.locator('.pm-assistant')
  const toggle = page.getByRole('button',{name:'AI 助手',exact:true})
  const button = name => chat.getByRole('button',{name,exact:true})
  const text = chat.getByLabel('输入问题')
  const clipboard = () => page.evaluate(()=>window.pmTest.clipboard)
  const delta = data => page.evaluate(data=>window.pmTest.delta(data),data)
  const finish = async (last='') => {
    await page.evaluate(last=>window.pmTest.finish(last),last)
    await chat.locator('.pm-chat-scroll[aria-busy=false]').waitFor()
  }
  const para = page.locator('.pmp-row[data-block-id=B3]')
  await para.hover()
  await para.getByRole('button',{name:'选择段落 B3',exact:true}).click()
  await toggle.click()
  await button('调参数').click()
  const draft = await text.inputValue()
  assert.match(draft,/滑杆/)
  await button('交互示例').click()
  const demo = chat.locator('.pm-demo')
  const temp = demo.getByRole('slider',{name:'温度 T'})
  assert.equal(await demo.locator('.bar span').first().textContent(),'64.39%')
  await demo.getByTitle('放大公式').click()
  await demo.locator('dialog[open] .katex-display').waitFor()
  await page.keyboard.press('Escape')
  await demo.locator('dialog.chat-preview').waitFor({state:'detached'})
  await temp.press('ArrowLeft')
  assert.equal(await demo.locator('.metrics b').first().textContent(),'67.88%')
  await demo.getByTitle('重置交互').click()
  assert.equal(await temp.inputValue(),'1')
  await button('数据对比').click()
  await demo.locator('.plot').press('Home')
  assert.match(await demo.locator('.readout').innerText(),/第 1 轮/)
  await button('分步自测').click()
  await demo.locator('.steps button').nth(1).click()
  assert.ok(await demo.locator('.step-body .katex').count())
  await button('返回对话').click()
  assert.equal(await text.inputValue(),draft)
  assert.equal(await page.evaluate(()=>window.pmTest.requests.length),0)
  assert.equal(await page.evaluate(()=>window.pmTest.saved),null)

  // No built-in example contains this combination, these labels or formulas.
  const spec = {
    version:1, title:'参数与空间', description:'观察 $n$ 的变化。', sources:['B3','B999'], example:true,
    controls:[{id:'n',label:'序列长度',min:1,max:20,step:1,value:3}],
    blocks:[
      {type:'metrics',items:[{label:'位置对',value:'n^2'}]},
      {type:'chart',labels:['单个位置','所有位置'],series:[{name:'计算量',values:['n','n^2']}]},
      {type:'table',title:'比较开销',columns:['项目','大小'],rows:[['$QK^T$',{value:'n^2'}],['向量',{value:'n'}]]},
      {type:'steps',items:[{title:'第一步',text:'见 $Q$'},{title:'第二步',text:'乘积 $QK^T$'}]},
      {type:'quiz',question:'哪个是平方项？',choices:['一项','位置对'],answer:1,explanation:'两个维度都是 $n$。'},
    ],
    followups:['会占用多少显存？'],
  }
  const json = JSON.stringify(spec)
  const ask = async (query,count) => {
    await text.fill(query)
    await button('发送问题').click()
    await page.waitForFunction(n=>window.pmTest.requests.length === n,count)
  }
  await ask('解释全局注意力开销，生成一个交互面板。',1)
  const request = await page.evaluate(()=>window.pmTest.requests[0])
  assert.match(request[0].content,/```paper-ui/)
  assert.match(request[1].content,/\[B3 · p\.1/)
  await delta('解释 [B3]，存储开销是 $O(n^2)$。\n\n```paper-ui\n'+json.slice(0,60))
  await chat.locator('.panel-wait').waitFor()
  assert.doesNotMatch(await chat.innerText(),/"version"/)
  await delta(json.slice(60)+'\n```')
  const panel = chat.locator('.generated-panel')
  await panel.waitFor()
  await finish('\n\n以上取值为示例。')
  assert.equal(await panel.count(),1)
  assert.ok(await panel.evaluate(el=>el.getBoundingClientRect().top >= el.closest('.pm-chat-scroll').getBoundingClientRect().top))
  assert.match(await chat.innerText(),/以上取值为示例/)
  assert.deepEqual(await panel.locator('.chat-citation').allTextContents(),['B3'])
  await panel.locator('.chat-citation').click()
  await page.locator('.pmp-row.flash[data-block-id=B3]').waitFor()
  await panel.getByRole('slider',{name:'序列长度'}).press('ArrowRight')
  assert.equal(await panel.locator('.metrics b').textContent(),'16')
  assert.equal(await panel.locator('.bar span').last().textContent(),'16')
  const comparison = panel.getByRole('region',{name:'比较开销'})
  assert.ok(await comparison.locator('.katex').count())
  await comparison.getByTitle('大小 · 升序排列').click()
  assert.equal(await comparison.locator('tbody tr').first().locator('td').last().textContent(),'4')
  await panel.getByTitle('复制表格，可粘贴到电子表格').click()
  assert.equal(await clipboard(),'项目\t大小\n向量\t4\n$QK^T$\t16')
  await comparison.getByTitle('大小 · 降序排列').click()
  assert.equal(await comparison.locator('tbody tr').first().locator('td').last().textContent(),'16')
  await panel.getByTitle('折线图').click()
  await panel.locator('.plot').press('Home')
  assert.match(await panel.locator('.readout').innerText(),/单个位置/)
  await panel.getByTitle('数据表').click()
  assert.equal(await panel.locator('.panel-chart tbody tr').last().locator('td').last().textContent(),'16')
  await panel.locator('.steps button').last().click()
  assert.match(await panel.locator('.step-body').textContent(),/乘积/)
  await panel.locator('.quiz button').first().click()
  assert.match(await panel.locator('.explanation').textContent(),/再想想/)
  await panel.locator('.quiz button').last().click()
  assert.match(await panel.locator('.explanation').textContent(),/答对了/)
  await panel.getByTitle('复制当前结果').click()
  assert.match(await clipboard(),/序列长度 = 4/)
  await chat.getByTitle('复制回复').click()
  assert.match(await clipboard(),/解释 \[B3\][\s\S]+所有位置 \| 16[\s\S]+以上取值为示例/)
  assert.doesNotMatch(await clipboard(),/paper-ui|B999/)
  await chat.getByTitle('存入文献批注').click()
  await page.getByText('已存入文献批注',{exact:true}).first().waitFor()
  await chat.locator('.insert-reply').click()
  const target = page.getByRole('dialog',{name:'新建论文'})
  await target.waitFor()
  await page.keyboard.press('Escape')
  await target.waitFor({state:'hidden'})
  await panel.locator('.followups button').click()
  assert.match(await text.inputValue(),/占用多少显存[\s\S]+序列长度 = 4/)
  assert.equal(await page.evaluate(()=>window.pmTest.requests.length),1)
  assert.match(await page.evaluate(()=>window.pmTest.saved.messages[1].content),/```paper-ui/)
  await button('关闭').click()
  await toggle.click()
  await chat.locator('.generated-panel').waitFor()
  assert.equal(await chat.locator('.generated-panel .metrics b').textContent(),'9')

  // A fenced example in a user message remains plain code.
  await ask('```paper-ui\n'+json+'\n```',2)
  assert.equal(await chat.locator('.pm-turn.user .generated-panel').count(),0)
  const response = chat.locator('.pm-answer-body').last()
  await delta('## 公式与表格\n\n$$\n\\frac{QK^{T}}{')
  await response.locator('.chat-math-pending').waitFor()
  await delta('\\sqrt{d_k}}\n$$\n\n| 条件 | 值 |\n|:---|---:|\n| $P(x|y)$ | 0.75 |\n| baseline | 0.2 |\n\n```python\nprint(1)\n```\n')
  await response.locator('.katex-display').waitFor()
  const scroll = chat.locator('.pm-chat-scroll')
  await scroll.evaluate(el=>{el.scrollTop=0})
  await button('回到最新回复').waitFor()
  await delta('\n\n<img src="https://example.invalid/never-load.png">\n\n![外部图片](https://example.invalid/never-load.png)\n\n')
  await finish('已完成。')
  assert.equal(await scroll.evaluate(el=>el.scrollTop),0)
  await button('回到最新回复').click()
  assert.equal(await response.locator('img,iframe,script').count(),0)
  assert.equal(await response.locator('.chat-table td').count(),4)
  assert.equal(await response.locator('.chat-table .katex').count(),1)
  await response.getByTitle('查看 LaTeX 源码').click()
  assert.equal(await response.locator('.formula pre').textContent(),'\\frac{QK^{T}}{\\sqrt{d_k}}')
  await response.getByTitle('复制 LaTeX').click()
  assert.equal(await clipboard(),'\\frac{QK^{T}}{\\sqrt{d_k}}')
  await response.getByTitle('预览公式').click()
  await response.getByTitle('放大公式').click()
  await response.locator('dialog[open] .katex-display').waitFor()
  await page.keyboard.press('Escape')
  await response.locator('dialog.chat-preview').waitFor({state:'detached'})
  await response.getByTitle('值 · 升序排列').click()
  await response.getByTitle('复制表格，可粘贴到电子表格').click()
  assert.equal(await clipboard(),'条件\t值\nbaseline\t0.2\n$P(x|y)$\t0.75')
  await response.getByTitle('放大表格').click()
  await response.locator('dialog[open]').getByTitle('值 · 降序排列').click()
  await page.keyboard.press('Escape')
  await response.locator('dialog.chat-preview').waitFor({state:'detached'})
  await response.getByTitle('值 · 恢复原序').click()
  await response.getByTitle('复制代码').click()
  assert.equal(await clipboard(),'print(1)')
  await page.setViewportSize({width:920,height:610})
  assert.ok(await scroll.evaluate(el=>el.scrollWidth<=el.clientWidth))
  await page.setViewportSize({width:1440,height:930})
  await ask('演示中断',3)
  await delta('保留这个开头。\n\n```paper-ui\n{"title":')
  await chat.locator('.panel-wait').waitFor()
  await button('停止生成').click()
  await chat.locator('.pm-turn-stopped').waitFor()
  await chat.locator('.panel-fallback').waitFor()
  assert.match(await response.innerText(),/保留这个开头/)
  assert.equal(await page.evaluate(()=>window.pmTest.requests.length),3)
  await button('模型设置').click()
  await page.locator('#pm-settings-conversation').click()
  const enable = page.getByRole('switch',{name:'生成交互回答'})
  assert.ok(await enable.isChecked())
  await enable.click()
  await page.getByRole('button',{name:'保存设置',exact:true}).click()
  await enable.waitFor({state:'hidden'})
  await ask('现在只用文字和 Markdown。',4)
  await page.evaluate(()=>window.pmTest.late('不应出现在下一轮'))
  assert.doesNotMatch(await chat.innerText(),/不应出现在下一轮/)
  assert.doesNotMatch(await page.evaluate(()=>window.pmTest.requests.at(-1)[0].content),/paper-ui/)
  await finish('```paper-ui\n'+json+'\n```')
  assert.equal(await response.locator('.generated-panel').count(),0)
  assert.equal(await response.locator('.chat-block.code').count(),1)
  assert.equal(await chat.locator('.generated-panel').count(),1)
  // Remove the fake provider in this temporary browser profile. Examples
  // remain usable even with both the setting disabled and no model.
  await button('模型设置').click()
  await page.getByRole('button',{name:'清除模型配置',exact:true}).click()
  await page.getByRole('button',{name:'保存设置',exact:true}).click()
  await button('配置模型').waitFor()
  await button('交互示例').click()
  await temp.press('End')
  assert.equal(await demo.locator('.bar span').first().textContent(),'45.51%')
  assert.equal(await page.evaluate(()=>window.pmTest.requests.length),4)
  await button('关闭').click()
  console.log('Verified offline examples, streamed interactive replies, local actions, source links, copies, formulas, tables, history and cancellation')
}
