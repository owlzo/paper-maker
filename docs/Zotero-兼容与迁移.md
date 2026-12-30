# Paper Maker 与 Zotero 的兼容和迁移

**建议从一个小集合开始。** 如果 Zotero 和 Paper Maker 在同一台电脑上，优先试「文献库 → Zotero → 连接本机 Zotero」。如果要拷到另一台电脑，或者希望同时带上 PDF，选 Zotero RDF 文件夹。只换参考文献时，用 CSL JSON、RIS 或 BibTeX 即可。

[查看本机连接窗口](../output/compatibility/Zotero-本机连接.png) · [核对导入结果](../output/compatibility/Zotero-导入核对.png) · [查看导出选项](../output/compatibility/Zotero-导出.png)

## 三分钟试用

1. 在 Paper Maker 中选择「导入 → 导入 AI 示例」。勾选从 arXiv 获取原文，等待六篇文献与附件保存到「AI 论文」。不需要原文时，可直接导入 [RIS](../output/compatibility/Zotero/AI论文.ris)、[BibTeX](../output/compatibility/Zotero/AI论文.bib) 或 [CSL JSON](../output/compatibility/Zotero/AI论文.json)。
2. 选中六篇论文，点击「导出」，选择 Zotero RDF 并勾选附带 PDF。解压生成的 ZIP，保留 `Paper Maker.rdf` 和同级 `files` 目录。在「文献库 → Zotero → 选择 RDF 文件夹」选择解压目录。核对 arXiv 编号和版本，保留「关联匹配的文献」。确认后仍应是六篇，文件数和占用空间保持不变。
3. 勾选 Transformer 和 BERT，点击「加入文件夹」并输入「综述选材」，再为它们批量添加 NLP 标签。点标签筛选，点书签保存为「NLP 阅读清单」。删掉「综述选材」这一处归属后，文件仍在「AI 论文」中。下图展示的是这一步的操作示例。
4. 如果想用 Zotero 验证样例，在 Zotero 选择「文件 → 导入 → 文件」，打开解压出的 `Paper Maker.rdf`。建议先用空的测试库。向同一 Zotero 文库重复导入导出文件可能创建副本。

![两篇文献同时归入 AI 论文与综述选材](../output/compatibility/文献整理.png)

## 兼容范围

| 入口或格式 | 导入 Paper Maker | 从 Paper Maker 导出 | 边界 |
| --- | --- | --- | --- |
| [Zotero 本机 API](https://www.zotero.org/support/dev/web_api/v3/local_api) | 桌面版可选个人库全部或一个集合，读取题录、标签、集合、子笔记、PDF 批注文字及页码。可选复制本机已下载的 PDF | 无写入 | 按需读取快照，不跟踪删除和移动。当前不接群组库、账号云同步或实时双向同步 |
| [Zotero RDF](https://www.zotero.org/support/kb/importing_standardized_formats) | 选择整个导出文件夹时可关联 PDF。单选 .rdf 只能读取文件中的题录、分类、标签与子笔记 | 支持 ZIP 打包，含 .rdf 和可选 PDF、文字笔记 | 文件夹层级转为完整路径。批注可作文字笔记迁移，缺少高亮坐标、颜色与原始批注对象 |
| CSL JSON | 可读单条或数组，保留结构化作者、常用期刊与会议字段 | [六篇样例](../output/compatibility/Zotero/AI论文.json) | 适合程序间交换题录。不同工具对预印本、作者和引用键的解释可能不同 |
| RIS | 支持期刊、会议、书籍等常见类型及 DOI、PMID、标签 | [六篇样例](../output/compatibility/Zotero/AI论文.ris) | 跨工具时检查会议名、会议录名、期刊缩写与页码 |
| BibTeX / BibLaTeX | 支持 .bib、.bibtex、.biblatex，保留可识别引用键和 arXiv 信息 | [BibTeX 样例](../output/compatibility/Zotero/AI论文.bib) | 导出清理非法键字符、重名加序号。未保留全部自定义字段、字符串宏和源文件格式 |
| Zotero JSON | 识别带 itemType 的常见条目对象、API data 包装或 items 数组 | 可转成上述格式 | JSON 文件中的本机路径不会触发附件读取。第三方 JSON 插件扩展未逐一适配 |
| PubMed NBIB、EndNote Tagged ENW | 支持批量导入常用题录字段 | 可转为其他题录格式 | 未接入 EndNote 原生数据库、.ens 样式或 Word 引文域 |
| [CSL 引用样式](https://www.zotero.org/support/styles) | 从写作页或「复制参考文献」窗口导入 .csl | 可按样式复制书目 | 只影响引用与书目。版面模板和投稿书目规则单独选择 |

只导出题录的三种格式不会带上 PDF、文件夹关系、个人笔记或稿件。不同格式间日期目前按年份交换。书籍章节、学位论文、报告、网页和数据集仅保留当前题录表单覆盖的常用字段。大范围迁移前请保留原库并抽查若干条。

## 从自己的 Zotero 导入

### 同一台电脑

1. 打开 Zotero，在「设置 → 高级」允许本机其他应用与 Zotero 通信。具体选项以 [Zotero 本机 API 设置](https://www.zotero.org/support/dev/web_api/v3/local_api)为准。
2. 打开桌面版「文献库 → Zotero」。可以选一个目标文件夹，也可以保留默认的「未分类」。打开「保留 Zotero 集合」时会带入已有集合。子集合显示为 `AI / Language Models`，同一路径会归在一起。若额外指定目标文件夹，它会成为另一个归属。
3. 点「连接本机 Zotero」，选「我的文库」或单个集合，再点「读取并预览」。按集合读取仅包含接口给出的直属成员。集合接口省略批注时，程序会用本次获得的 PDF 附件键分批请求批注。失败会列出提示。
4. 默认只搬入题录和文字资料。需要全文时勾选「同时复制已下载的 PDF 到本机」。确认后复制到 Paper Maker。尚未下载或不可用的附件会逐个提示，带题录的文献仍可保留。下载全文后可重试并关联已有条目。
5. 详情中带 Zotero 键的条目可复制 `zotero://select/library/items/…` 定位链接。该链接需要对应的个人库。直接连接仅请求本机 `127.0.0.1:23119/api/users/0`，无代理、无跳转，无需 API 密钥，也不会打开 Zotero 的 SQLite 数据库。

### 迁移导出文件夹

在 Zotero 右击集合，选择导出，格式选 Zotero RDF，按需勾选导出文件和笔记。保留整个目录结构。在 Paper Maker 选「文献库 → Zotero → 选择 RDF 文件夹」。仅解析用户选定目录中由 RDF 相对路径指向的 PDF。网页快照、未挂在文献下的独立笔记、目录外的链接文件和非 PDF 附件当前无法一并迁移。

### 从 Paper Maker 带回 Zotero

选中需要迁移的文献，再点「导出」。未勾选时导出当前筛选结果。选择「Zotero RDF (.zip)」时，文件夹和标签随题录导出。PDF 与笔记分别勾选，默认关闭。若同一篇文献归入多个文件夹，这些归属都会写入文件。子集合以空格、斜杠、空格分层，名字中含该分隔符的文件夹也会拆层。解压后在 Zotero 导入 .rdf。

单个附件最多 100 MB，单份题录最多 32 MB，RDF 打包上限 128 MB。超过上限可按文件夹或勾选范围分批导出。RDF 仅带 PDF，CSV 可独立保存在 Paper Maker。导出时如已勾选的 PDF 丢失或读取异常，会提示检查文件。

## 日常整理和引用

- **一篇文献，多处归属。** 左侧列出文件名，右侧显示所属文件夹和全部附件。可以多选、按住 Shift 连选、拖进文件夹，或者用右键菜单批量添加和移除标签。文件夹共享同一条文献和附件。可在详情中设首选 PDF。没有 PDF 的独立题录也能引用。
- **导入时核对。** 优先看 DOI、PMID、带版本的 arXiv、图书 ISBN 和 Zotero 条目键。唯一且无冲突的明确匹配会预选关联，可以改成独立文献。只有题名相似、类型冲突、编号冲突或多个匹配时需要人工判断。相同独立文件按内容比对。带 PDF 的 RDF 还能为仅有临时题名的同一文件补入题录。
- **重复文献合并。** 在「疑似重复」对比，或手动勾选两条文献，指定主记录和冲突字段。合并会保留附件、文件夹、标签、笔记及旧引用对应关系。合并暂时不可撤销。普通移除归属和「移入文献回收站」分别操作，回收站支持恢复。
- **阅读和写作。** 搜索题名、文件名、作者、DOI、标签、摘要或笔记。点击「更多筛选 → 已引用」可按论文过滤，详情能查看引用稿件和出现次数。旧稿打开和导出时会将合并前的 ID 解析到同一主记录，多个引用位置仍保留。全文索引、OCR 以及从批注精确跳回 PDF 高亮坐标仍待实现。
- **安装样式。** 在写作页的引用样式选择器，或文献库的「复制参考文献」窗口，点「导入 .csl」。支持通过试排的 CSL 1.0 系列文内样式，需要参考文献布局。依赖样式需先有本地父样式。现有语言包为 en-US、en-GB、zh-CN，每份样式最多 256 KB，合计 1 MB。暂不支持脚注制。IEEE 等模板导出的正式 PDF 仍使用模板配套的书目规则。

## 后续可以接哪些能力

| 优先级 | 可兼容的方向 | 需要先解决的问题 |
| --- | --- | --- |
| 1 | 再次导入时预览新增、改动、冲突及移出集合的记录 | 为来源库和条目保存独立身份及版本。当前只补空字段，无法判断两端谁最后编辑 |
| 2 | 只读群组库、返回具体 PDF 批注 | 引入库 ID 与附件键。保留批注 ID、页码、坐标和对应 PDF 版本，防止跳到另一份文件 |
| 3 | 用户选择后从 Paper Maker 回写标签和笔记 | [Zotero 本机 API 文档](https://www.zotero.org/support/dev/web_api/v3/local_api)说明 Zotero 10 起允许经单独授权的本机写入。接入前需做版本检测、逐项差异预览与冲突处理。当前程序不申请写入权限 |

使用 Zotero Connector 的用户可以继续在浏览器收集文献，再从 Paper Maker 指定集合导入。若需要长期兼容网站抓取，优先保留现有收集工具，通过标准接口交换数据。

## 本地数据和验证范围

桌面端沿用原应用标识和 `library.sqlite3`。旧版保存在 `items.content` 的文件仍可读取，新附件与其所属文献通过同一个 SQLite 事务写入。旧版曾在写入文件后中断、缺少题录的条目会显示在「待整理附件」。浏览器端使用独立的 IndexedDB。手稿、个人笔记、已保存的搜索和额外样式仍依赖本机 WebView 存储，稿件插图另存于 IndexedDB。导出文献不会备份这些应用状态。

验证采用 [Zotero 9.0.6 源码和测试样例](https://github.com/zotero/zotero/tree/7132587c2d6d56725debe64908733a8140bc6be3/test/tests)、该版本对应的 [RDF 导入器](https://github.com/zotero/translators/blob/0a464bd98f0b50419c9a254b81bfefc79d97c4be/RDF.js)与 [Zotero RDF 导出器](https://github.com/zotero/translators/blob/0a464bd98f0b50419c9a254b81bfefc79d97c4be/Zotero%20RDF.js)。本机没有安装 Zotero，未在真实客户端和个人库上做读写联调。

| 项目 | 检查结果 |
| --- | --- |
| 文件迁移 | 六篇 AI 论文导出后，PDF 与原文件逐字节一致。导入空库后再导一次，仍为六条、六个 PDF。另测含子集合、两个归属、标签、勾选与未勾选笔记的情况 |
| 跨工具读取 | RDFLib 解析后，在隔离的模拟 Zotero 运行环境中调用上游 RDF.js，读出条目、附件路径、作者、集合与笔记。Pandoc 分别读取 RIS、BibTeX、CSL JSON，六条的题名、作者数量及来源链接均与样例一致 |
| 本机连接 | 模拟 API 分页、未连接、权限不足、重定向、可用与缺失 PDF、部分成功、重新导入。Rust HTTP 客户端仅连接临时本机测试端口 |
| 现有数据 | 旧稿引用合并后显示同一编号并保留两处引文，导出的 IEEE 稿离线编译成功。另测旧版孤立附件恢复、写入失败回滚、5,000 条临时题录的检索、列表滚动和全选 |
| 生态边界 | 未接入 Zotero Connector、插件二进制、云端群组库、自动同步或 Word 引文域。Zotero 插件不能直接在 Paper Maker 中运行 |

本轮有 70 项 Node 测试和 17 项 Rust 测试通过，后者含临时本机接口测试和 8 种论文模板的离线编译。WebKit 与 Chromium 均测试了导入、附件、筛选、合并和重启。Windows 便携包由 [LLVM-MinGW](https://github.com/mstorsjo/llvm-mingw/releases/tag/20261215) 交叉编译，已核对 x64 可执行文件、前端资源与 WebView2Loader.dll 所需入口。尚无 Windows 设备实测。Mac 版核对了应用签名及压缩包解压后的文件一致性。

开发者可从[导入预览和关联](../apps/desktop/src/imports.ts)、[本机 API](../apps/desktop/src-tauri/src/zotero.rs)、[RDF 读取](../apps/desktop/src/zoteroRdf.ts)、[RDF 写出](../apps/desktop/src/zoteroExport.ts)、[文献管理测试](../apps/desktop/tests/library.test.mjs)和[源码调研](Zotero-文献管理源码调研.md)追踪实现。
