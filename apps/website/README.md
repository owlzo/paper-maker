# Paper Maker 官网

[线上官网](https://wqlttt.github.io/paper-maker/) · [部署工作流](../../.github/workflows/pages.yml)

在项目根目录运行 `node scripts/build-site.mjs`，再运行 `node --test scripts/site.test.mjs`。将 `dist/website` 作为静态站点提供即可预览。页面支持 GitHub Pages 的项目子目录。导出的站点仅含页面、公开素材和三种示例题录。

直接打开原始 [index.html](index.html) 时，下载按钮使用工程目录中已生成的 `demo/` 压缩包。发布时脚本会切换为版本明确的 GitHub Releases 地址。官网工作流读取最近一次同时含两个压缩包及 SHA-256 校验文件的公开版本，首次发版前，演示、原文链接和题录下载正常开放，安装包入口显示构建进度。

## 素材

- [品牌标志](assets/mark.svg) 直接沿用 [桌面端原文件](../desktop/public/mark.svg)。导航、页脚和浏览器图标共用它。
- [首页实录](assets/tour.mp4) 取自 Paper Maker 的独立示例库，只展示六篇公开论文和英文样稿。62 秒无声视频演示依次插入公式、图片和表格。在原图 2 上点右键，选择「在上方插入图片」，插入曲线图后，原环形图及其两处正文引用自动更新为 Figure 3。根据 OpenMotion 技能指引，用本机 HyperFrames 引擎加入鼠标点击提示。[封面](assets/library.webp) 展示实录起始的文献列表。
- 手机、窄屏和省流量模式优先使用[流畅版](assets/tour-mobile.mp4)，约 1.3 MB。两版均在播放时才请求视频。高清版缓冲过久时，可以在原位置切换流畅版。更新录屏时，请同时更新流畅版，并按章节按钮的 `data-time` 设置关键帧。
- [互动样稿](index.html#writing) 以稿件中的顺序分别计算公式、图片与表格编号。图示使用同一组示例数据绘制，录屏使用对应的 PNG，网页版直接使用内嵌 SVG。
- [模板预览](assets/templates/) 使用应用现有的八种缩略图和对应的 PDF 样稿。图标使用 Lucide，见[许可说明](assets/lucide-LICENSE.txt)。
- [首屏插画](assets/paper-flight.webp) 由内置 ImageGen 生成，保存为透明背景的 WebP。纸飞机上的文字是插画细节。

## 首屏插画生成提示词

```text
Use case: premium product website hero illustration, one isolated object to be composited onto a near-black ink/graphite website. Create an original, striking, photorealistic studio product photograph of ONE very elegant sharply folded origami paper airplane made from a printed scientific research journal page. Render with a truly transparent background, clean alpha around the object. Landscape 3:2 frame. Show the ENTIRE single aeroplane in midair in a dynamic, top three-quarter oblique view. Its incredibly sharp nose points diagonally UP and RIGHT at about 27 degrees (toward 2 o'clock), the separated wide tail corners are to the LEFT and bottom. Plane should occupy most of the canvas with just a narrow clean margin on every side. The iconic, immediately legible folded-paper-plane silhouette is the priority, long aerodynamic triangular wings, angular keel projecting beneath, beautiful paper folds and realistic sharp thin edges. Clean minimalist Swiss editorial art direction, ultra-detailed macro paper fibers, ivory uncoated natural white paper, visible fine shadow seams, dimensional sculptural depth, dramatically directional softbox overhead left, subtle deep graphite shadows and lime reflected light on the inner folds. One prominently visible inner surface/underside of the wing and one narrow sharp folded fin are solid luminous acid chartreuse lime (#c2ee32, yellow-green NOT emerald) paper. The two TOP wings are largely ivory white and made of a folded research paper with detailed, neat, SMALL black serif two-column academic microprint, a fascinating black fine-line scientific plot with three clean chartreuse highlighted curves, and one short mathematical equation with summation and fractions. All ink must follow the angle and folds of the paper, authentically clipped by the folds. Include two or three short naturally applied translucent neon lime highlighter strokes over the tiny text in the printed columns. Keep it airy with some clean ivory edges and margins. The largest shapes and contrast are the white and lime folds, not the print. This must look like a real physical scientific manuscript folded into a fast, beautiful, iconic classic simple paper plane, not an aircraft toy. No visible title or oversized text, no captions, no logos, no labels outside the wings, no watermark, no person, no desk, no extra loose papers, no trails or particles, no drop shadow outside the plane. Single isolated cutout.
```
