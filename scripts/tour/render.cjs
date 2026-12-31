// Recompose the actual application frames with the recorded pointer, follow
// the active region and mark the three independently renumbered references.
const fs = require('node:fs')
const { resolve, join } = require('node:path')
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { createRequire } = require('node:module')
const desktop = createRequire(resolve('apps/desktop/package.json'))
const { createCanvas, loadImage, GlobalFonts } = createRequire(desktop.resolve('pdfjs-dist/package.json'))(
  '@napi-rs/canvas',
)
const dir = resolve('dist/tour')
const { fps, timeline, ringData } = JSON.parse(fs.readFileSync(join(dir, 'timeline.json')))
// prettier-ignore
const chapters = [
  [0,'文献管理'],[4.2,'对照翻译'],[10.5,'交互问答'],[19.9,'AI 写作'],
  [41,'插入公式'],[50.2,'插入图片'],[62.9,'插入表格'],[73.5,'引用排版'],
]
// prettier-ignore
const captions = [
  [0,'搜索 Transformer，双击打开原文'],
  [4.2,'左侧看 PDF，右侧读解析后的正文'],
  [7.4,'只翻译这一段，译文紧跟在原文下方'],
  [10.5,'从阅读页打开 AI 助手，试试交互示例'],
  [13.6,'拖动温度滑杆，观察注意力权重怎样变化'],
  [19.9,'点击「引用」，把这篇文献带进稿件'],
  [22.4,'选中一句话，向写作助手提问'],
  [26.1,'选择「精简」，确认问题后发送'],
  [30.2,'核对建议，点击「替换选区」'],
  [33.2,'正文和预览同步更新，也可以一步撤销'],
  [36.4,'接着写下注意力分数的缩放方式'],
  [41,'点选分数和根号，填入分子与分母'],
  [47.8,'插入后，原来的公式和引用一起改号'],
  [50.2,'环形图是 Figure 2，正文引用了它两次'],
  [52.7,'右键点击环形图，选择「在上方插入图片」'],
  [55.7,'选择曲线图，调整宽度并填写图注'],
  [60.2,'环形图和两处正文引用一起更新为 Figure 3'],
  [62.9,'插入表格，直接粘贴电子表格里的数据'],
  [67,'补上表题，确认后写入正文'],
  [70.9,'表格独立编号，正文引用随之更新'],
  [73.5,'把数字引用切换成 APA 作者年份制'],
  [79,'同一份稿件，换用 IEEE 会议模板'],
  [83.2,'编辑正文，实时查看双栏版式'],
]
// Start time, magnification and centre in the original 1440 × 900 viewport.
// Each camera move connects two stationary views.
// prettier-ignore
const frames = [
  [0,1],[.65,1],[1.8,1.48,606,235],[3.38,1.48,606,235],[4.2,1],
  [5.18,1],[6.38,1.27,922,443],[7.58,1.27,922,443],[8.68,1.76,1200,464],
  [9.95,1.76,1200,464],[11.16,1],[12.86,1],
  [14.10,1.54,1215,543],[17.92,1.54,1215,543],[19.25,1],
  [21.4,1],[22.42,1.58,634,574],[23.96,1.58,634,574],[24.98,1],
  [26.12,1],[27.18,1.46,1097,615],[28.92,1.46,1097,615],
  [30.1,1.63,1170,344],[32.68,1.63,1170,344],[33.55,1],
  [36.48,1],[37.55,1.42,694,580],[39.98,1.42,694,580],[41,1],
  [42.12,1],[43.2,1.24,720,444],[46.8,1.24,720,444],[47.7,1],
  [50.15,1],[51.16,1.29,638,401],[52.38,1.29,638,401],[53.32,1],
  [54.7,1],[55.94,1.20,720,450],[58.93,1.20,720,450],[59.88,1],
  [63.98,1],[65.3,1.18,720,450],[69.82,1.18,720,450],[70.92,1],
  [74.55,1],[75.6,1.13,720,444],[76.84,1.13,720,444],[77.54,1],
  [83.7,1],[85.38,1.22,910,421],[87,1.22,910,421],[87.94,1],[88,1],
]
const clamp = (v, min = 0, max = 1) => Math.max(min, Math.min(max, v))
const ease = (v) => v * v * v * (10 + v * (-15 + 6 * v))
const at = (items, t) => items.findLastIndex((item) => item[0] <= t)
function view(t) {
  const i = at(frames, t),
    a = frames[i],
    b = frames[i + 1]
  const f = ease((t - a[0]) / (b[0] - a[0]))
  function mix(index, initial) {
    return (a[index] ?? initial) * (1 - f) + (b[index] ?? initial) * f
  }
  const zoom = mix(1, 1),
    w = 1440 / zoom,
    h = 900 / zoom
  return [clamp(mix(2, 720) - w / 2, 0, 1440 - w), clamp(mix(3, 450) - h / 2, 0, 900 - h), w, h]
}
const font =
  process.env.TOUR_FONT ||
  ['Hiragino Sans GB', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', 'Heiti SC'].find((name) =>
    GlobalFonts.has(name),
  )
if (!font) throw Error('Specify a Chinese font family with TOUR_FONT')
const canvas = createCanvas(1920, 1200)
const c = canvas.getContext('2d')
const lime = '#c4f13b'
function rect(x, y, w, h, r, fill, stroke, line = 1) {
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  if (fill) {
    c.fillStyle = fill
    c.fill()
  }
  if (stroke) {
    c.lineWidth = line
    c.strokeStyle = stroke
    c.stroke()
  }
}
function label(text, x, y, size, colour, family = font, weight = 500) {
  c.fillStyle = colour
  c.font = weight + ' ' + size + 'px "' + family + '"'
  c.textBaseline = 'middle'
  c.fillText(text, x, y)
}
function pointer(x, y, elapsed) {
  c.save()
  c.translate(x, y)
  if (elapsed >= 0 && elapsed < 0.51) {
    const v = elapsed / 0.51
    c.globalAlpha = 0.94 * (1 - v * v)
    c.beginPath()
    c.arc(0, 0, 9 + 31 * (1 - (1 - v) ** 2), 0, Math.PI * 2)
    c.fillStyle = '#c5f13935'
    c.fill()
    c.lineWidth = 3
    c.strokeStyle = '#c4f13b'
    c.stroke()
    c.globalAlpha = 1
  }
  const size = elapsed < 0.19 ? 1 - 0.18 * Math.sin((Math.PI * elapsed) / 0.19) : 1
  c.scale(size, size)
  c.beginPath()
  c.moveTo(0, 0)
  for (const [x, y] of [
    [27, 22],
    [15.2, 22],
    [21.4, 33.5],
    [15.4, 36.6],
    [8.6, 24.4],
    [0, 32],
  ])
    c.lineTo(x, y)
  c.closePath()
  c.lineWidth = 2.6
  c.lineJoin = 'round'
  c.shadowBlur = 5
  c.shadowOffsetY = 2
  c.shadowColor = '#0009'
  c.strokeStyle = '#fff'
  c.stroke()
  c.shadowColor = 'transparent'
  c.fillStyle = '#111315'
  c.fill()
  c.restore()
}
function compose(image, frame) {
  const t = frame / fps,
    chapter = at(chapters, t)
  const [x, y, w, h] = view(t)
  const [, mx, my, age] = timeline[frame]
  const scale = 1728 / w
  c.fillStyle = '#101213'
  c.fillRect(0, 0, 1920, 1200)
  c.save()
  rect(96, 18, 1728, 1080, 15)
  c.clip()
  c.imageSmoothingEnabled = true
  c.imageSmoothingQuality = 'high'
  const density = image.width / 1440
  c.drawImage(image, x * density, y * density, w * density, h * density, 96, 18, 1728, 1080)
  for (const {
    rect: [left, top, width, height],
    start,
    stop,
  } of ringData) {
    if (t < start || t > stop) continue
    c.globalAlpha = clamp(Math.min(t - start, stop - t) / 0.14)
    rect(
      96 + (left - x) * scale - 8,
      18 + (top - y) * scale - 5,
      width * scale + 16,
      height * scale + 10,
      7,
      '#bada293b',
      '#568216',
      3,
    )
    c.globalAlpha = 1
  }
  pointer(96 + (mx - x) * scale, 18 + (my - y) * scale, age / fps)
  c.restore()
  rect(96, 18, 1728, 1080, 15, null, '#494d4c', 2)
  label(String(chapter + 1).padStart(2, '0'), 97, 1145, 30, lime, 'Arial', 700)
  label(chapters[chapter][1], 153, 1145, 30, lime)
  rect(308, 1129, 2, 34, 1, '#4d5151')
  label(captions[at(captions, t)][1], 346, 1145, 34, '#f3f5f3')
  const hint =
    t >= 4.2 && t < 10.5
      ? '示例译文'
      : t >= 10.5 && t < 19.9
        ? '本地交互示例'
        : t >= 25 && t < 35.93
          ? '示例回复'
          : 'Paper Maker'
  label(
    hint,
    1617,
    1146,
    hint === 'Paper Maker' ? 31 : 27,
    '#b3bbb8',
    hint === 'Paper Maker' ? 'Arial' : font,
    600,
  )
}
const points = chapters.map((c) => c[0]).join(',')
const checks = [
  0, 2.9, 5.8, 8.8, 14.9, 17.9, 23.6, 25.7, 27.4, 31.6, 34, 39.7, 46.4, 51.8, 53.8, 58.9, 61.8, 69.85, 72.4,
  76.25, 81.66, 86, 87.95,
]
async function render() {
  const preview = process.argv.includes('--preview')
  const format = [
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-threads',
    '6',
    '-pix_fmt',
    'yuv420p',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-colorspace',
    'bt709',
    '-force_key_frames',
    points,
    '-movflags',
    '+faststart',
  ]
  const base = ['-hide_banner', '-v', 'error', '-y']
  const proc =
    !preview &&
    spawn(
      'ffmpeg',
      [
        ...base,
        '-f',
        'image2pipe',
        '-framerate',
        String(fps),
        '-c:v',
        'mjpeg',
        '-i',
        '-',
        '-vf',
        'scale=out_color_matrix=bt709:out_range=tv',
        ...format,
        '-crf',
        '18',
        '-g',
        '75',
        join(dir, 'master.mp4'),
      ],
      { stdio: ['pipe', 'ignore', 'inherit'] },
    )
  const done = proc && once(proc, 'close')
  let lastSource = -1,
    image,
    encoded,
    lastKey = ''
  const test = new Set(checks.map((t) => Math.round(t * fps)))
  if (timeline.length !== 88 * fps) throw Error('Unexpected timeline length')
  for (let i = 0; i < timeline.length; i++) {
    if (preview && !test.has(i)) continue
    const [source, x, y, elapsed] = timeline[i]
    if (source !== lastSource) {
      image = await loadImage(join(dir, 'frames', source + '.jpg'))
      lastSource = source
    }
    const t = i / fps
    const key = [
      source,
      x,
      y,
      elapsed < 16 ? elapsed : -1,
      ...view(t).map((v) => v.toFixed(3)),
      at(captions, t),
      at(chapters, t),
      ringData.some((r) => r.start <= t && t <= r.stop) ? i : 0,
    ].join(',')
    if (key !== lastKey || test.has(i)) {
      compose(image, i)
      if (!preview) encoded = canvas.toBuffer('image/jpeg', 97)
      lastKey = key
      if (test.has(i)) {
        const thumb = createCanvas(960, 600)
        thumb.getContext('2d').drawImage(canvas, 0, 0, 960, 600)
        fs.writeFileSync(join(dir, 'check-' + i + '.png'), thumb.toBuffer('image/png'))
        console.log('Verified frame rendered at', t.toFixed(2))
      }
    }
    if (proc && !proc.stdin.write(encoded)) await once(proc.stdin, 'drain')
  }
  if (!proc) return
  proc.stdin.end()
  if ((await done)[0] !== 0) throw Error('Master encoding failed')
  // Encode both variants from the same master. Keep a keyframe at every
  // chapter boundary to avoid downloading earlier chapters on a direct seek.
  for (const lite of [false, true]) {
    const filter = lite ? ['-vf', 'fps=20,scale=800:500:flags=lanczos'] : []
    execFileSync(
      'ffmpeg',
      [
        ...base,
        '-i',
        join(dir, 'master.mp4'),
        ...filter,
        '-an',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'slow',
        '-threads',
        lite ? '4' : '7',
        '-crf',
        lite ? '26' : '24',
        '-force_key_frames',
        points,
        '-g',
        lite ? '80' : '120',
        '-movflags',
        '+faststart',
        join(dir, lite ? 'tour-mobile.mp4' : 'tour.mp4'),
      ],
      { stdio: 'inherit' },
    )
  }
  execFileSync('cwebp', [
    '-quiet',
    '-resize',
    '1920',
    '1200',
    '-q',
    '89',
    join(dir, 'scene-library.png'),
    '-o',
    join(dir, 'library.webp'),
  ])
}
render().catch((e) => {
  console.error(e)
  process.exit(1)
})
