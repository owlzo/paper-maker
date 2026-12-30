# 文献管理、引用与投稿模板验证

## 全局设置

[设置入口](设置入口.png) · [自定义模型](设置-AI模型.png) · [翻译与对话](设置-翻译与对话.png) · [最小窗口下的阅读设置](设置-PDF阅读.png) · [写作与引用](设置-写作与引用.png)

截屏使用桌面版前端、隔离的 WebKit 和六篇公开示例。模型请求使用本机模拟服务，凭据调用使用模拟接口。测试覆盖快捷键和取消、重启恢复、切换模型、阅读设置、新稿默认版式和引用样式。未向外部服务发送文献，未使用个人密钥。

## Zotero 兼容性

[文献管理界面](文献整理.png) · [导入核对](Zotero-导入核对.png) · [导出窗口](Zotero-导出.png) · [验证方法与限制](../../docs/Zotero-兼容与迁移.md)

从桌面版的「导入 AI 示例」选择原文下载，完成后可自行导出包含附件的 Zotero RDF 包。[迁移步骤](../../docs/Zotero-兼容与迁移.md)中有详细说明。示例题录另提供 [CSL JSON](Zotero/AI论文.json)、[BibTeX](Zotero/AI论文.bib) 和 [RIS](Zotero/AI论文.ris)，这三份仅含题录信息。

## 桌面写作演示

[交叉引用选择器](交叉引用.png)列出了样稿中的独立公式、图片和表格。对比[插图前](IEEE-英文样稿.pdf)和[插图后](IEEE-插图后.pdf)的英文样稿，第一节中 “shows the resulting weights” 前的图号会从 Fig. 1 更新为 Fig. 2。[编辑器与预览](插图自动改号.png)同步指向注意力权重条形图，式号及表号保持不变。删除原图后可[重新选择目标](修复交叉引用.png)。

[实时预览](实时预览.png)和[正式 PDF](IEEE-英文样稿.pdf)使用英文样稿 *How Neural Models Use Context and Evidence*。正文含缩放点积注意力公式、四个手设分数的归一化权重示意图和一张任务对照表。可查看[图文编辑效果](图文公式预览.png)、[公式输入](公式输入.png)、[图片选项](插入图片.png)和[表格编辑](编辑表格.png)。另附[八个模板的 PDF、源文件和插图](排版样稿.zip)。原来的中西文混排文件保存在[字体校验](字体校验/)目录中，用于检查 CJK 字形。

## 外部工具对照

两个示例共用[本地 AI 文献库](../pdf/AI%20论文/papers.json)的六篇预印本，年份沿用库里的首次发布年份，链接指向实际阅读的 arXiv 版本。测试没有改动原文献或用户手稿。

| 打开示例 | 验证内容 |
| --- | --- |
| [IEEE 和 APA 7 引用样式对照](引用样式对照.html) | 在浏览器中离线切换两份预生成结果。观察末段的同一篇 Transformer 论文和书目顺序。已在 1280 和 375 像素宽度下测试切换及六条链接的目标地址 |
| [IEEEtran 双栏 PDF](ieee-conference.pdf) | 另一篇英文测试稿使用 IEEEtran 会议模式和原生 BibTeX 排版。验证一页双栏、标题、摘要、表格、六项书目及重复引用的页码 |

两个测试都在桌面应用外完成。第二份示例采用通用会议模式，未验证具体会议、年份、纸张或匿名审稿要求。实际投稿还应核对[主办方的模板和说明](https://conferences.ieeeauthorcenter.ieee.org/write-your-paper/authoring-tools-and-templates/)。

## 题录往返结果

从 [CSL-JSON](references.json) 生成 [BibTeX](references.bib) 后，由 Pandoc 3.10 回读。六篇的引用键、作者及顺序、标题、年份、来源、版本号和链接一致。预印本的 CSL 类型 `article` 经 `@misc` 回读为空，需从原记录恢复。保留原始题录，不能只留转换后的文件。

- 标题额外加一层花括号，保留 Retrieval-Augmented 等单词的大小写。团体作者 DeepSeek-AI 作为完整名称处理。
- 传统 BibTeX 取首字母时会截断 Ł 的字节。样例用 `{\L}ukasz` 和 TeX 重音符号。在 PDF 中复核了 Ł. Kaiser、Küttler 和 Rocktäschel。

## 复现条件

样式对照使用 [Pandoc citeproc](https://pandoc.org/MANUAL.html#citations) 和 CSL 社区的 [ieee.csl](https://github.com/citation-style-language/styles/blob/master/ieee.csl)（2024-03-27 修订）、[apa.csl](https://github.com/citation-style-language/styles/blob/master/apa.csl)（2026-02-07 修订）。用以下命令可重建对照页中的两段正文和书目。命令在本目录运行，样式文件从上述来源另取，之后可离线生成。

```sh
pandoc -M lang=en-US --citeproc --bibliography=references.json --csl=ieee.csl --wrap=none -t html citations.md -o ieee.html
pandoc -M lang=en-US --citeproc --bibliography=references.json --csl=apa.csl --wrap=none -t html citations.md -o apa.html
pandoc -f bibtex -t csljson references.bib -o roundtrip.json
```

[英文样稿源码](ieee-conference.tex)和 `references.bib` 放在同一目录。验证环境为 macOS、Tectonic 0.17.0、[IEEEtran](https://ctan.org/pkg/ieeetran) 文档类 1.8b 和书目样式 1.14。首次构建按需获取排版资源，资源已缓存时可加 `-C` 离线重编译。示例没有修改原文档类或书目样式。

```sh
tectonic --untrusted ieee-conference.tex
```
