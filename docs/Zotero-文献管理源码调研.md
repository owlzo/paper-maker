# Paper Maker 文献管理设计建议

> 以下为改造前的调研和复现记录。当前 Demo 已实现的功能、测试边界和迁移示例见[Zotero 兼容与迁移](Zotero-兼容与迁移.md)。调研时的本地源码行号只适用于旧版。

基于 [Zotero 9.0.6](https://github.com/zotero/zotero/tree/9.0.6) 桌面端的[固定提交 7132587](https://github.com/zotero/zotero/commit/7132587c2d6d56725debe64908733a8140bc6be3) 和该版本锁定的 [translators 提交 0a464bd](https://github.com/zotero/translators/tree/0a464bd98f0b50419c9a254b81bfefc79d97c4be)。本次阅读源码和上游测试，未运行 Zotero。复现使用 Paper Maker 的本地函数、虚构题录和内存数据库，不读写个人资料库。

**建议保留 C 版左侧文件树，同时让文献库按篇展示。第一轮先让同一篇论文在多个项目中共享，重复导入时可以识别和合并，合并后旧稿仍能找到原文。** 这会直接改善写作时书目重复、会议名称缺失和附件难找的问题。

## 1. 用户打开文献库时看见什么

以现有样例 [Transformer.pdf](../output/pdf/AI%20论文/papers.json) 为例。下面的第二个项目、补充材料和批注用于说明交互。

| 入口 | 用户会看到 | 操作结果 |
| --- | --- | --- |
| 左侧「全部文件」 | `Transformer.pdf`、`supplement.csv`，保留原文件名、所属文献和本地状态 | 点文件直接打开。未识别的文件也能在这里找到 |
| 中间「全部文献」 | *Attention Is All You Need* 只占一行，旁边显示 2 个附件。展开可见文件、笔记和批注 | 点题名看详情，双击打开首选 PDF。只有一份 PDF 时直接沿用原来的打开方式 |
| 左侧「AI 论文」「综述选材」 | 两个集合都能看见这篇论文 | 从「综述选材」移出，只取消归属。原 PDF、另一个集合和稿件引文均保留 |
| 写作中的「本稿已引用」 | 同一篇只列一次，可展开每处引用的章节和上下文 | 点某次引用回正文，点带页码的摘录回到对应版本的 PDF |

文献数按有效文献 ID 去重，文件列表按附件计数，占用空间按唯一存储对象统计。这样加进第二个集合，磁盘占用不会翻倍。只有题录、暂时没 PDF 的文献也能被引用。

Zotero 的 [条目树展开逻辑](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/itemTree.jsx#L1791-L1826)按层次展示笔记、附件、批注。[命中子项时的处理](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/itemTree.jsx#L362-L394)会沿父级回溯、去重，保留文献上下文。我们可以进一步把命中的文件名、页码和一句原文直接放到结果行下方，省去逐个展开附件的操作。

## 2. 先解决三个实际问题

以下结果来自当前 Demo 的导入、引文和导出函数，复现脚本见文末。

| 检查 | 实际结果 | 影响 |
| --- | --- | --- |
| 同一条带 DOI 的 RIS 分别导入 A、B 两个项目，再在一篇稿件里各引一次 | 两个不同 ID。IEEE 输出 [1] 和 [2]，TeX 生成 pm1 和 pm2。对照组重复引用同一个 ID，书目只有 [1] | 重复从入库开始。调整引用样式无法把两个 ID 合成一篇 |
| RIS 的 CPAPER 同时带 T2 会议名、C3 会议录名；另测带 PMID 和 DOI 的 NBIB | RIS 回写为 GEN，两个名称都没保留，投稿源码也没有它们。NBIB 留下 DOI 和期刊，PMID 未进入条目 | 计算机会议论文可能丢出处，医学文献下次也无法按 PMID 精确匹配 |
| 在内存 SQLite 用现有建表、插入、列表 SQL 模拟保存文件后中断 | 文件写入后、题录写入前，表内 1 行，列表返回 0 行 | 这是一条可复现的中断路径，未检查个人库里是否存在残留 |

定位到 [Entry](../apps/desktop/src/types.ts#L1-L22) 让 PDF、CSV、题录共用一种记录，`project` 是单个字符串。[文献导入](../apps/desktop/src/library.ts#L281-L302)为每个文件分配新 ID，文件与题录分两次保存；[桌面数据库](../apps/desktop/src-tauri/src/main.rs#L19-L103)只列出有 info 的行。[题录解析与 RIS 导出](../apps/desktop/src/biblio.ts#L20-L115)没有存完整的类型和标识符，[CSL 转换](../apps/desktop/src/citations.ts#L85-L106)依赖期刊名判断类型。

## 3. 值得直接借鉴的源码设计

### 3.1 文献、文件、集合分别管理

Zotero 让不同条目共用稳定身份，并用单独的表表达[附件和批注的父子关系](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/resource/schema/userdata.sql#L157-L241)。[集合成员表](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/resource/schema/userdata.sql#L290-L313)用集合和条目组成联合主键。[移出集合](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/data/collection.js#L446-L473)只更改归属，[上游测试](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/test/tests/collectionTest.js#L16-L39)也明确区分删除集合和连带处理条目。

Paper Maker 可沿用[现有技术方案第 3 节](../技术选型与架构.md#3-本地资料库文件与恢复)的 `works`、`project_works`、`attachments`、`blobs`，保留 CSL-JSON 和原始来源。第一轮让现有项目充当集合，保留「论文写作」下每篇手稿原有的文件夹归属。独立 CSV 可以继续作为文件，未识别的 PDF 允许稍后关联。为同一份论文指定首选附件，但从批注回跳时永远打开被标注的那份文件。[Zotero 选择附件时](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/data/item.js#L4040-L4059)也会排除已删除对象，并优先 PDF。

### 3.2 把导入、补全题录、获取全文拆成三步

- **先保存。** Zotero 的[文件导入](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/attachments.js#L90-L168)包含事务、错误清理和后处理。[识别队列](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/recognizeDocument.js#L58-L99)按条目记录成败，[识别成功后](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/recognizeDocument.js#L256-L293)把原附件挂到父文献并保留集合。我们的 SQLite BLOB 版本可先把元数据与文件放到同一事务，等需要大库再迁移外置文件。断网、识别失败都不影响打开原件。
- **再补题录。** [标识符入口](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/lookup.js#L45-L120)支持批处理、集合上下文和失败后继续。为已有附件建父条目时会关闭重复下载。我们可让用户粘贴 DOI、PMID 或 arXiv ID，先查本地，再按配置调用检索服务。每个冲突字段显示原值、建议值和来源，保留手动修改。
- **另找全文。** [getFileResolvers](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/attachments.js#L1258-L1339)将 DOI、网址、开放获取和自定义解析器分开，自动运行还会过滤自定义配置。建议为「补题录」「查找全文」「AI 解读」分别设置接口、开关和自动执行权限。Zotero 的 [PDF 识别](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/recognizeDocument.js#L411-L435)会把包含文件名、页面信息的 JSON 交给[联网请求](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/recognizeDocument.js#L372-L387)。我们默认本地提取标识符，用户启用联网查找后优先只发送标识符。需上传摘录或页面时单独说明范围。
- **保留来源语义。** Zotero 的 RIS 适配器把 [CPAPER 识别为会议论文](https://github.com/zotero/translators/blob/0a464bd98f0b50419c9a254b81bfefc79d97c4be/RIS.js#L129-L139)，分别映射 [T2 会议名](https://github.com/zotero/translators/blob/0a464bd98f0b50419c9a254b81bfefc79d97c4be/RIS.js#L225-L244)和 [C3 会议录名](https://github.com/zotero/translators/blob/0a464bd98f0b50419c9a254b81bfefc79d97c4be/RIS.js#L308-L317)。[PubMed 适配器的样例](https://github.com/zotero/translators/blob/0a464bd98f0b50419c9a254b81bfefc79d97c4be/PubMed.js#L290-L318)保留 PMID。Paper Maker 应存原始类型、会议名、会议录名、有序作者和独立标识符。不同来源同一字段有歧义时保留原值供核对。

### 3.3 找重复项时保护引文和批注

Zotero [比较 ISBN 和 DOI](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/duplicates.js#L194-L252)，在[题名匹配分支](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/duplicates.js#L332-L401)还检查标识符冲突、年份差与作者。[合并窗口](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/elements/duplicatesMergePane.js#L155-L190)允许指定主记录并逐字段取舍。[合并事务](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/mergeItems.mjs#L3-L78)转移笔记、集合和标签，旧条目进回收站。[替代关系](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/mergeItems.mjs#L429-L476)让[引文处理器](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/integration.js#L2817-L2846)能从旧 URI 找到主记录。两份 PDF 都有内嵌批注时，[合并逻辑](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/mergeItems.mjs#L159-L199)会保留两份，[测试也覆盖了这一点](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/test/tests/mergeItemsTest.js#L846-L871)。

建议在导入预览中把三个判断分开。

| 判断 | 首版处理 |
| --- | --- |
| 文件字节是否相同 | 用内容哈希复用存储。批注、文件名与归属独立保留，相同字节不直接决定题录身份 |
| 两条题录是否指向同一出版物 | 同类标识符规范化后精确匹配，优先提示「关联已有文献」。冲突或仅题名、作者、年份相似时列出依据，让用户选择「合并」「关联版本」「保持独立」 |
| 引用的版本是否相同 | arXiv 预印本和正式会议版可建立版本关系，各自保留可引用身份。换正式版时由作者选择是否更新当前稿件，历史快照保持原样 |

**合并要先解决旧 ID 的去向。** 新增 `work_aliases(old_id, canonical_id)`，同一次事务保留旧 ID、合并归属、转移附件并记录字段选择。连续合并 A → B → C 后，A、B 都能直接找到 C，禁止循环。旧稿节点保留原始 ID 和快照，当前稿件在[按 ID 汇总之前](../apps/desktop/src/Manuscript.vue#L208-L216)统一解析。正文按钮、[书目和缺失提示](../apps/desktop/src/Manuscript.vue#L150-L159)、[Markdown](../apps/desktop/src/Manuscript.vue#L457-L462)及 [TeX](../apps/desktop/src/paper.ts#L205-L225)都使用相同映射。只改列表会造成界面上只剩一篇、导出的论文仍有两条。

### 3.4 让每次引用都能回到证据

[批注保存](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/annotations.js#L199-L234)把原文、评论、页码标签与位置分开。[转入笔记时](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/editorInstance.js#L1592-L1644)同时存附件 URI、批注键、位置和父文献引文。[点击摘录](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/editorInstance.js#L592-L605)可按附件和位置重新打开 PDF。

我们目前把[摘录和页码拼成文字](../apps/desktop/src/Reader.vue#L87-L112)，可以保留自由笔记，再增加「摘录并引用」。书目按文献去重，每个引用位置单独携带证据 ID。即使同一篇的第 3 页和第 8 页各引一次，书目仍只有一条，两处引用分别回到各自高亮。新批注保存附件版本、PDF 页索引、印刷页码、选区矩形和原文。旧文字笔记保留原样，无法确认位置时只提供页级或文本查找。AI 生成的概括与原句分开保存。

### 3.5 让现有筛选变成可保存的工作列表

Zotero [保存条件和运算符](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/resource/schema/userdata.sql#L347-L369)，用 [getSearchObject](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/collectionTreeRow.js#L355-L461)先限定集合或其他范围，再叠加关键词和标签。最近阅读、重复条目有各自的计算逻辑。[标签查询](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/data/tags.js#L160-L185)可以约束到当前结果并包含批注标签。

建议先统一[文献库](../apps/desktop/src/Library.vue#L11-L21)、[文件树](../apps/desktop/src/library.ts#L29-L32)和[写作引用窗口](../apps/desktop/src/Manuscript.vue#L138-L144)的检索条件。现有星标、未读继续使用。新增「有 PDF 待补题录」「有题录缺全文」「疑似重复」「本稿已引用」四个入口。最后一项基于正文引用生成，可以继续筛出「本稿已引用且缺全文」。筛选自动随资料变化，保存规则即可。

### 3.6 保持轻量，给插件留出口

| 参考实现 | 对应取舍 |
| --- | --- |
| [全文队列](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/fulltext.js#L615-L659)、[索引覆盖状态](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/fulltext.js#L1333-L1392)、[底层词表](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/resource/schema/userdata.sql#L438-L463) | Zotero 自有词表与关联表。我们沿用规划中的 SQLite FTS5，先查题录，后台分批处理全文，显示已处理页数。未索引与没有命中分开提示。首版无需向量库 |
| [数据库事务回调](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/zotero.js#L544-L547)、[变更归并](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/notifier.js#L395-L448)、[可视行渲染](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/components/windowed-list.js#L130-L151) | 导入成功后按变更 ID 一次通知列表、计数和写作区，保持当前选中项。实际出现大列表瓶颈后再做虚拟滚动 |
| [自定义列](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/pluginAPI/itemTreeManager.js#L276-L297)、[详情区域](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/pluginAPI/itemPaneManager.js#L548-L559)、[菜单](https://github.com/zotero/zotero/blob/7132587c2d6d56725debe64908733a8140bc6be3/chrome/content/zotero/xpcom/pluginAPI/menuManager.js#L816-L827) | 预留列表列、详情区和右键操作。优先实现题录补全和全文查找接口，插件返回候选数据，由宿主渲染并提交。沿用[插件权限规划](../技术选型与架构.md#9-开发者插件)，不开放直接写库或任意操作主窗口的权限 |

## 4. 下一版如何验收

1. **先做好入库与共享。** 两个项目先后导入同一 RIS 和 PDF，确认关联后，全库一条文献、一个文件、两处归属。移出其中一处，另一处仍能读。导入中断后要么完整可见，要么能恢复或重试。
2. **再做题录质量与合并。** CPAPER 和 NBIB 往返时能找回会议出处和 PMID，目标格式不支持的字段有提示。用两篇旧稿分别引用 A、B，合并后打开、点击、保存、导出都能找到同一条文献。各版本的批注仍能定位。
3. **接上检索和写作。** 从「本稿已引用且缺全文」补入 PDF 后，该项自动消失。搜索批注能显示文献名、命中的文件和页码，点选后可直接引用。关闭所有联网服务后，导入、分类、本地查找和写作仍可用。

**迁移前先备份。** 桌面端文献与文件保存在 SQLite，[笔记和文件夹](../apps/desktop/src/library.ts#L70-L86)、[手稿](../apps/desktop/src/library.ts#L102-L129)还使用 WebView 本地存储，[稿件插图](../apps/desktop/src/figures.ts#L5-L15)在 IndexedDB。三处都要覆盖。保留旧 ID，扫描有文件但无题录的行并列为待恢复，核对文献数、附件数、批注和旧稿引用后再切换。首轮无须重写阅读器、排版引擎或同步系统。

<details>
<summary>复现办法 · 只在内存中运行，不修改资料库</summary>

在已经安装项目依赖的 `apps/desktop` 目录，用 Node.js 22.22 运行。脚本用与编辑器相同的按 ID 聚合规则比较两种场景。所有输入均为虚构样例，不请求 DOI 或 PubMed 服务。

```sh
node --experimental-strip-types --input-type=module <<'JS'
import { parseBibliography, toRis } from './src/biblio.ts'
import { hooks } from './tests/raw.mjs'
const { source, citationNode, blankDraft, paperTex } = await import('./src/paper.ts')
const { formatCitations } = await import('./src/citations.ts')
hooks.deregister()

const ris = `TY  - CPAPER
TI  - Sample Study
T2  - Sample Conference
C3  - Sample Proceedings
AU  - Lee, Kai
PY  - 2025
DO  - 10.1234/Example.001
ER  -
`
const nbib = `PMID- 12345678
TI  - Sample Article
JT  - Sample Journal
AID - 10.1234/Example.002 [doi]
`
const [a] = parseBibliography(ris, 'A')
const [b] = parseBibliography(ris, 'B')
const [c] = parseBibliography(nbib, 'A')
console.log(toRis([a]), JSON.stringify(c))
for (const items of [[a, a], [a, b]]) {
  const draft = blankDraft()
  draft.template = 'ieee'
  draft.doc.content[0].content = items.map(citationNode)
  const sources = [...new Map(items.map(x => [x.id, source(x)])).values()]
  const refs = formatCitations(sources, 'ieee')
  const tex = paperTex(draft, sources, refs)
  console.log(refs.map(r => r.label), tex.match(/\\cite\{pm\d+\}/g),
    tex.includes('Sample Conference'), tex.includes('Sample Proceedings'))
}
JS
```

中断路径可用下面的 SQL 在一次新的 SQLite 内存连接中复现。第二次保存尚未执行，此时列表查不到刚写入的文件。

```sql
CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY, info TEXT, content BLOB);
INSERT INTO items (id,content) VALUES ('a', X'616263');
SELECT COUNT(*) FROM items;
SELECT info FROM items WHERE info IS NOT NULL ORDER BY rowid;
```

</details>
