# Paper Maker 交互回答协议 v1

面向自带模型、代理服务和客户端开发者。应用继续使用 Chat Completions 的文本消息。流式响应可以把面板拆在多个 delta 中。模型用一两句话说明结论，再按需返回一个顶层的 `paper-ui` 代码块。组件类型、内容、排列顺序和数值关系都由这次回复指定。

## 一段可用的回复

````markdown
在键维度增大时，同一个点积会被除以更大的数。下面固定原始点积为 16。

```paper-ui
{
  "version": 1,
  "title": "点积缩放",
  "description": "固定点积为 16，改变键的维度。",
  "example": true,
  "controls": [
    {"id": "d", "label": "键维度", "min": 8, "max": 256, "step": 8, "value": 64}
  ],
  "blocks": [
    {"type": "formula", "tex": "s = \\frac{q^\\top k}{\\sqrt{d}}"},
    {"type": "metrics", "items": [
      {"label": "缩放系数", "value": "1/sqrt(d)"},
      {"label": "缩放后得分", "value": "16/sqrt(d)"}
    ]},
    {"type": "chart", "title": "缩放前后", "labels": ["原始", "缩放后"],
      "series": [{"name": "得分", "values": [16, "16/sqrt(d)"]}]},
    {"type": "quiz", "question": "维度变为原来的 4 倍，缩放系数如何变化？",
      "choices": ["变为一半", "变为四分之一"], "answer": 0,
      "explanation": "维度的平方根变为原来的两倍，所以系数减半。"}
  ],
  "followups": ["这对 softmax 的梯度有什么影响？"]
}
```
````

## 字段和限制

使用严格 JSON。每个面板最多 24,000 个字符，包含 `title` 和 1 到 6 个 `blocks`。可选 `description`、`example`、`controls`、`sources`、`followups`。版本请明确写 `1`。如果提供方改用了 `json` 围栏、无语言的代码围栏或单独的 JSON 对象，客户端仅在版本为 1 且结构完整时识别。普通 Markdown 和代码可继续使用。

| 组件 | 必填数据 | 交互 |
| --- | --- | --- |
| `formula` | `tex` 为不带定界符的 LaTeX，最多 1,500 字符。JSON 中的反斜杠需要转义 | 可放大、查看源码和复制 |
| `metrics` | `items` 最多 6 项，每项带 `label` 和 `value`，可加 `unit` | 调节滑杆更新数值 |
| `chart` | `labels` 最多 36 项，`series` 最多 6 组。各组带 `name` 和与标签等长的 `values` | `view` 可选 `bar`、`line` 或 `table`。系列可设置 `unit` 或 `transform: "softmax"`，后者把得分转为百分比 |
| `table` | `columns` 最多 10 列，`rows` 最多 36 行，每行与表头等长。单元格为文本、数值、空值或 `{"value":"d^2","unit":"MB"}` 这样的计算对象 | 可按列排序，复制为制表符分隔文本 |
| `steps` | `items` 最多 8 项，每项含 `title` 和 `text` | 点击标题展开步骤 |
| `quiz` | `question`、2 至 6 个 `choices`、从 0 开始的 `answer` 和 `explanation` | 点击选项显示反馈与解析 |

`controls` 最多 4 个数值滑杆。`id` 用字母开头，后面可接字母、数字或下划线，最长 16 个字符，区分大小写。不要使用 `pi` 或对象原型的属性名。`min` 小于 `max`，`value` 在区间内，`step` 为正数，默认 1，最多 100,000 步。建议使用和步长对齐的初值。

指标、表格计算对象和序列可用数字或算式字符串。允许四则运算、幂 `^` 或 `**`、括号、`pi`、已声明的滑杆名、单参数函数 `sqrt exp log log2 log10 sin cos abs` 以及双参数函数 `min max pow`。每条算式最多 180 字符、96 个词法单元。无定义的值显示为「—」。公式块用于排版，数值计算由上述算式单独描述。

## 数据与操作边界

- 文献中的结果应提供 `sources`，如 `["B3","B8"]`，限 12 个。只有本次随问题发送过的原文块才能成为跳转按钮。示意或假设数据必须标 `example: true`。客户端不验证模型对原文的理解或计算假设是否正确。
- `followups` 最多 3 条，每条最多 140 个字符。用户单击后将问题与当前参数填入草稿，由用户决定是否发送。模型无法定义网络请求、脚本、任意 Vue 组件或文件操作。
- 只有启用交互回答时的助手消息和内置示例可创建面板。翻译、文献摘录、用户输入、引用块和普通代码均不激活组件。流式数据未收齐时显示等待状态。无法识别的 `paper-ui` 内容可展开查看原文。
- 模型原始回答保存在文献对话中。面板调整不会改写原始回答。复制或存入批注会生成含当前参数、指标和数据的 Markdown 文本。

组件校验在 [generativeUI.ts](../apps/desktop/src/generativeUI.ts)，数值语法在 [panelMath.ts](../apps/desktop/src/panelMath.ts)。[本地示例](../apps/desktop/src/panelExamples.ts) 使用相同协议。
