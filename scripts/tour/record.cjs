// Run from the repository root after building the desktop webview.
// The frame clock is independent of the machine speed. --plan exercises all
// actions and assertions without writing the intermediate camera frames.
const { init } = require('./scene.cjs')
const fs = require('node:fs')
const assert = require('node:assert/strict')

;(async () => {
  const plan = process.argv.includes('--plan')
  const { p, browser, l, shot, btn, errs, wait, dir } = await init(plan)
  const cdp = await p.context().newCDPSession(p)
  const dest = dir + '/frames'
  fs.mkdirSync(dest, { recursive: true })
  const fps = 30,
    timeline = [],
    ringData = []
  let frame = 0,
    x = 773,
    y = 396,
    click = -100
  const t = () => frame / fps
  function press() {
    click = frame
  }
  async function hold(frames, realtime = false) {
    let source = frame
    for (let i = 0; i < frames; i++) {
      if (!plan && (!i || realtime)) {
        source = frame
        const { data } = await cdp.send('Page.captureScreenshot', {
          format: 'jpeg',
          quality: 98,
          fromSurface: true,
          optimizeForSpeed: true,
        })
        fs.writeFileSync(dest + '/' + frame + '.jpg', Buffer.from(data, 'base64'))
      }
      timeline.push([source, x, y, frame - click])
      frame++
    }
    if (plan && frames > 6) await wait(100)
  }
  async function to(sec) {
    const count = Math.round(fps * sec) - frame
    if (count < 0) throw Error('Late at ' + t() + ' > ' + sec)
    if (count > 0) await hold(count)
  }
  async function move(target, seconds = 0.68, drag = false) {
    let tx, ty
    if (Array.isArray(target)) {
      ;[tx, ty] = target
    } else {
      const b = await target.boundingBox()
      if (!b) throw Error('Missing ' + target)
      tx = b.x + b.width * 0.5
      ty = b.y + b.height * 0.5
    }
    if (tx < 0 || tx > 1440 || ty < 0 || ty > 900) throw Error('Offscreen ' + target + ' ' + [tx, ty])
    const x0 = x,
      y0 = y,
      n = Math.round(seconds * fps)
    for (let i = 1; i <= n; i++) {
      const j = i / n,
        f = j * j * j * (10 + j * (-15 + 6 * j))
      const arc = drag ? 0 : Math.sin(Math.PI * f) * Math.min(Math.hypot(tx - x0, ty - y0) * 0.1, 64)
      x = x0 + (tx - x0) * f + arc * 0.17
      y = y0 + (ty - y0) * f - arc
      await p.mouse.move(x, y)
      await hold(1)
    }
  }
  async function tap(target, seconds = 0.68, double = false) {
    await move(target, seconds)
    await hold(3)
    press()
    if (double) await p.mouse.dblclick(x, y, { delay: 50 })
    else await p.mouse.click(x, y, { delay: 55 })
  }
  async function type(text, n = 3) {
    for (const ch of text) {
      await p.keyboard.insertText(ch)
      await hold(n)
    }
  }
  async function scroll(sel, dist, n) {
    const el = p.locator(sel).first()
    const top = await el.evaluate((el) => el.scrollTop)
    for (let i = 1; i <= n; i++) {
      const amt = (1 - Math.cos((Math.PI * i) / n)) * 0.5
      await el.evaluate((el, s) => (el.scrollTop = s), top + amt * dist)
      await hold(1)
    }
  }
  async function mark(name) {
    console.log(name, t())
    await shot('scene-' + name)
  }
  try {
    // Search the library and translate the abstract directly below the source.
    await p.mouse.move(x, y)
    await mark('library')
    await to(0.8)
    const q = l('input[aria-label="搜索文献库"]')
    await tap(q, 0.64)
    await to(1.8)
    await type('Transformer', 3)
    await to(3.3)
    await tap(l('.catalog tbody .name'), 0.75, true)
    const para = l('.pmp-row[data-block-id=B4]')
    await para.waitFor()
    await wait(475)
    await mark('reading')
    await to(5.24)
    await move(para.locator('.pmp-content'), 0.96)
    await to(6.8)
    await tap(para.getByTitle('翻译此段'), 0.68)
    await para.locator('.pmp-tr').waitFor()
    await wait(240)
    await to(8.22)
    await move([1252, 479], 0.55)
    await mark('translated')

    // Use the shipped offline Softmax example, including real slider events.
    await to(10.56)
    const assistant = l('.pm-assistant')
    await tap(btn('AI 助手'), 0.8)
    await assistant.waitFor()
    await wait(330)
    await to(12.1)
    await tap(btn('交互示例', assistant), 0.46)
    const temp = assistant.getByRole('slider', { name: '温度 T' })
    await temp.waitFor()
    await wait(240)
    await mark('experiment')
    const bTemp = await temp.boundingBox()
    const sliderAt = (v) => [bTemp.x + 8 + ((bTemp.width - 16) * (v - 0.2)) / 1.8, bTemp.y + bTemp.height / 2]
    await to(13.48)
    await move(sliderAt(1), 0.72)
    await p.mouse.down()
    press()
    await move(sliderAt(0.5), 0.85, true)
    await wait(100)
    assert.equal(await temp.inputValue(), '0.5')
    await to(16.2)
    await move(sliderAt(1.7), 1.1, true)
    await p.mouse.up()
    assert.equal(await temp.inputValue(), '1.7')
    await wait(135)
    await mark('explore')
    await to(18.6)
    await tap(btn('关闭', assistant), 0.7)
    await wait(270)

    // Cite the paper, select text, stream the fixture and accept the suggestion.
    await to(19.94)
    await tap(btn('引用'), 0.46)
    await l('.sheet').waitFor()
    await wait(415)
    await mark('writing')
    const line = l('.draft-body .tiptap p')
    assert.match(await line.innerText(), /attention \[1\]\./)
    const [left, right] = await line.evaluate((el) => {
      const text = el.lastChild,
        r = document.createRange()
      r.setStart(text, text.textContent.indexOf('Each token'))
      r.setEnd(text, text.length)
      const rects = [...r.getClientRects()],
        a = rects[0],
        b = rects.at(-1)
      return [
        [a.left + 0.25, a.y + a.height / 2],
        [b.right + 1, b.y + b.height / 2],
      ]
    })
    await to(21.78)
    await move(left, 0.85)
    await p.mouse.down()
    await move(right, 0.88, true)
    await p.mouse.up()
    const ask = l('.ask-selection')
    await ask.waitFor()
    const selection = await p.evaluate(() => window.getSelection().toString())
    assert.equal(selection, 'Each token can draw information from other positions in the sequence.')
    await mark('selection')
    await to(24.25)
    await tap(ask, 0.76)
    await btn('精简', assistant).waitFor()
    await wait(250)
    await mark('help')
    await to(26.15)
    await tap(btn('精简', assistant), 0.87)
    await to(28.1)
    await tap(btn('发送问题', assistant), 0.6)
    await p.waitForFunction(() => !!window.feed)
    await to(29.4)
    const answer = 'Each token attends to other positions in the sequence.'
    for (const part of answer.match(/\S+\s*/g)) {
      await p.evaluate((s) => window.feed(s), part)
      await wait(30)
      await hold(5)
    }
    await p.evaluate((text) => window.complete(text), answer)
    const replace = btn('替换选区', assistant)
    await replace.waitFor()
    await wait(160)
    await mark('proposal')
    await to(32.26)
    await tap(replace, 0.78)
    await wait(250)
    assert.ok((await line.innerText()).endsWith(answer))
    assert.match(await l('.live-preview').innerText(), /Each token attends/)
    await mark('accepted')
    await to(35.12)
    await tap(btn('关闭', assistant), 0.68)
    await wait(260)
    await to(36.3)
    const end = await line.evaluate((el) => {
      const text = el.lastChild,
        r = document.createRange()
      r.setStart(text, text.length - 1)
      r.setEnd(text, text.length)
      const b = r.getBoundingClientRect()
      return [b.right + 1, b.top + b.height / 2]
    })
    await tap(end, 0.7)
    await hold(6)
    await type(' We scale scores by the square root of d.', 2)
    assert.match(await line.innerText(), /sequence\. We scale scores by the square root of d\.$/)
    await mark('typed')

    // Build an equation through the visual editor.
    await to(41.0)
    await tap(btn('插入公式'), 0.75)
    await l('.eq-canvas input').waitFor()
    const dialog = l('.element-dialog')
    await to(42.52)
    await type('s=', 4)
    await to(43.01)
    await tap(btn('分数'), 0.62)
    await hold(9)
    await type('q·k', 4)
    await to(44.77)
    await p.keyboard.press('Tab')
    await hold(5)
    await tap(btn('根号'), 0.57)
    await to(45.92)
    await type('d', 5)
    assert(await dialog.locator('.apply').isEnabled())
    await mark('formula')
    await to(46.91)
    await tap(dialog.locator('.apply'), 0.75)
    await wait(215)
    await hold(9, true)
    await move([780, 515], 0.45)
    await scroll('.writing-desk', 355, 26)
    await wait(180)
    await mark('eq-added')
    assert.match(await l('.draft-body').innerText(), /Eq\. \(2\)/)
    const desk = l('.writing-desk')
    const intro = p.locator('.tiptap > p').filter({ hasText: 'shows the raw scores.' }).first()
    const closing = p.locator('.tiptap > p').filter({ hasText: 'sum to one.' }).first()
    const figs = p.locator('.tiptap .article-figure')

    // Measure the caption and both referring sentences before and after the edit.
    async function measure(label, start, stop) {
      const boxes = await p.evaluate((label) => {
        const scope = document.querySelector('.draft-body .tiptap')
        const boxes = []
        for (const node of scope.querySelectorAll('p,figcaption')) {
          const it = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
          let t
          while ((t = it.nextNode())) {
            const k = t.data.indexOf(label)
            if (k >= 0) {
              const r = new Range()
              r.setStart(t, k)
              r.setEnd(t, k + label.length)
              const b = r.getBoundingClientRect()
              if (b.width && b.y > 136 && b.bottom < 857)
                boxes.push([b.x, b.y, b.width, b.height].map((i) => Math.round(i)))
            }
          }
        }
        return boxes
      }, label)
      assert.equal(boxes.length, 3, 'Expected two references and a caption for ' + label)
      for (const rect of boxes) ringData.push({ rect, start, stop })
    }
    await to(50.28)
    await scroll('.writing-desk', (await intro.boundingBox()).y - 163, 26)
    await wait(200)
    await mark('two-images')
    assert.equal(await figs.count(), 2)
    assert.match(await intro.innerText(), /Figure 2 shows/)
    assert.match(await closing.innerText(), /Figure 2 sum/)
    await measure('Figure 2', 51.22, 52.47)
    await to(51.54)
    const b = await intro.boundingBox()
    await tap([b.x + 130, b.y + 14], 0.42)
    await to(52.47)
    await move(figs.nth(1).locator('img'), 0.57)
    await hold(3)
    press()
    await p.mouse.click(x, y, { button: 'right', delay: 55 })
    const above = p.getByRole('menuitem', { name: '在上方插入图片', exact: true })
    await above.waitFor()
    await mark('image-menu')
    await to(53.76)
    await tap(above, 0.45)
    await dialog.waitFor()
    await to(54.86)
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), tap(btn('选择本地图片'), 0.54)])
    await chooser.setFiles(dir + '/exp.png')
    await l('.image-info').waitFor()
    const slider = l('input[aria-label="占栏宽度"]')
    const size = await slider.boundingBox()
    await to(55.95)
    await tap([size.x + 8 + ((size.width - 16) * 4) / 9, size.y + size.height / 2], 0.54)
    assert.equal(await slider.inputValue(), '50')
    await to(56.8)
    await tap(l('input[aria-label="图注"]'), 0.39)
    await hold(4)
    await type('Exponentiated scores.', 2)
    await mark('image-dialog')
    await to(59.23)
    await tap(dialog.locator('.apply'), 0.55)
    await dialog.waitFor({ state: 'detached' })
    await wait(290)
    await figs.nth(2).locator('img').waitFor()
    await hold(6, true)
    await move([857, 511], 0.44)
    const seen = await figs.locator('figcaption').allInnerTexts()
    assert.deepEqual(seen, [
      'Figure 1. Raw scores.',
      'Figure 2. Exponentiated scores.',
      'Figure 3. Attention weights.',
    ])
    assert.match(await intro.innerText(), /Figure 1 shows the raw scores\. Figure 3 shows/)
    assert.match(await closing.innerText(), /Figure 3 sum/)
    assert.ok((await intro.boundingBox()).y >= 144)
    assert.ok((await closing.boundingBox()).y < 824)
    await mark('three-images')
    await measure('Figure 3', 60.6, 62.8)

    await to(62.85)
    const last = await closing.evaluate((el) => {
      const text = el.lastChild,
        r = document.createRange()
      r.setStart(text, text.length - 1)
      r.setEnd(text, text.length)
      const b = r.getBoundingClientRect()
      return [b.right + 1, b.top + b.height / 2]
    })
    await tap(last, 0.48)

    await to(63.72)
    await tap(btn('插入表格'), 0.75)
    const c = l('.table-input tbody input')
    await c.waitFor()
    await to(65.12)
    await tap(c, 0.6)
    await hold(8)
    await c.evaluate((el) => {
      const data = new DataTransfer()
      data.setData(
        'text/plain',
        'Token\tScore\tWeight\nboats\t2\t64.4%\nwatch\t1\t23.7%\nthe\t0\t8.7%\nto\t−1\t3.2%',
      )
      el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
    })
    await hold(4, true)
    assert.equal(await p.locator('.table-input tbody tr').count(), 5)
    await to(67.01)
    await tap(l('input[aria-label="表题"]'), 0.59)
    await hold(5)
    await type('Example attention weights.', 2)
    await mark('table')
    await to(70.26)
    await tap(dialog.locator('.apply'), 0.55)
    await wait(200)
    await hold(7, true)
    await p.keyboard.press('ArrowRight')
    await wait(145)
    await hold(4)
    await move([850, 511], 0.51)
    await mark('table-added')
    const text = await l('.draft-body').innerText()
    assert.match(text, /Table 2/)
    assert.match(text, /Table 1\./)
    console.log('Numbering confirmed', text.match(/Eq\..{0,5}|Table.{0,3}/g))
    await to(72.59)
    await scroll('.writing-desk', 355 - (await desk.evaluate((d) => d.scrollTop)), 23)
    await wait(170)

    // Apply APA and then switch the paper to IEEE conference layout.
    await to(73.61)

    await tap(btn('引文样式'), 0.72)
    await p.locator('.choice').filter({ hasText: 'APA 7' }).first().waitFor()
    await to(75.08)
    await tap(p.locator('.choice').filter({ hasText: 'APA 7' }).first(), 0.68)
    await hold(5, true)
    await mark('citation')
    await to(76.68)
    await tap(btn('应用样式'), 0.74)
    await wait(210)
    await mark('apa')
    assert.match(await line.innerText(), /Vaswani/)
    await to(79.02)
    await tap(btn('投稿模板'), 0.73)
    const ieee = l('dialog[open] [data-layout="ieee"]')
    await ieee.waitFor()
    await wait(140)
    await to(80.55)
    await tap(ieee, 0.69)
    await mark('templates')
    await to(82.1)
    await tap(btn('应用模板'), 0.59)
    await wait(320)
    await mark('result')
    await to(83.85)
    await move([698, 660], 0.54)
    await scroll('.writing-desk', -340, 32)
    await mark('finish')
    await to(88)
    assert.equal(errs.length, 0)
    assert.equal(ringData.length, 6)
    fs.writeFileSync(
      dir + (plan ? '/rehearsal.json' : '/timeline.json'),
      JSON.stringify({ fps, timeline, ringData }),
    )
  } catch (e) {
    await shot('capture-error')
    console.log('at', t())
    throw e
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
