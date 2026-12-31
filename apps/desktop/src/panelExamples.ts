// Offline examples use exactly the same Markdown protocol as a streamed answer.
// These teaching values are synthetic. They never enter the user's chat history.
export const panelExamples = [
  {
    label:'参数实验',
    question:'温度会怎样改变注意力分布？',
    panel:{
      version:1, example:true, title:'探索 Softmax 温度',
      description:'固定四个得分为 2、1、0、−1。拖动温度滑杆，观察最高分的词能分到多少注意力。',
      controls:[{ id:'T', label:'温度 T', min:0.2, max:2, step:0.1, value:1 }],
      blocks:[
        { type:'formula', tex:'\\alpha_i = \\frac{\\exp(s_i / T)}{\\sum_j \\exp(s_j / T)}' },
        { type:'chart', title:'注意力权重', view:'bar', labels:['Token A','Token B','Token C','Token D'],
          series:[{ name:'权重', transform:'softmax', values:['2/T','1/T','0/T','-1/T'] }] },
        { type:'metrics', items:[
          { label:'最高权重', value:'100/(1+exp(-1/T)+exp(-2/T)+exp(-3/T))', unit:'%' },
          { label:'A 与 B 的权重比', value:'exp(1/T)', unit:' 倍' },
        ] },
      ],
    },
  },
  {
    label:'数据对比',
    question:'从哪一轮开始有过拟合迹象？',
    panel:{
      version:1, example:true, title:'训练损失与验证损失',
      description:'沿曲线移动鼠标，或聚焦图表后用左右方向键逐轮查看。切到数据表可以核对全部数值。',
      blocks:[
        { type:'chart', title:'交叉熵损失', view:'line',
          labels:Array.from({length:8},(_,i) => '第 '+(i+1)+' 轮'),
          series:[
            { name:'训练集', values:[1.18,0.91,0.68,0.49,0.37,0.28,0.2,0.14] },
            { name:'验证集', values:[1.24,1.02,0.82,0.7,0.65,0.69,0.78,0.92] },
          ] },
        { type:'quiz', question:'只考虑验证损失，应保留哪个检查点？', choices:['第 4 轮','第 5 轮','第 8 轮'],
          answer:1, explanation:'第 5 轮的验证损失最低，为 0.65。之后训练损失继续下降，验证损失却逐轮上升。' },
      ],
    },
  },
  {
    label:'分步自测',
    question:'为什么注意力的点积要做缩放？',
    panel:{
      version:1, title:'理解缩放点积注意力',
      description:'点击各步查看推导，再用一道题检验理解。',
      blocks:[
        { type:'steps', items:[
          { title:'计算相似度', text:'一个查询 $q$ 与一个键 $k$ 的点积是 $q^\\top k=\\sum_i q_i k_i$。分数越高，这个键对应的值通常就会得到越大的权重。' },
          { title:'观察维度的影响', text:'假设各分量相互独立、均值为 0、方差为 1，那么 $d_k$ 项乘积相加后，点积的方差是 $d_k$。分数波动越大，softmax 越容易饱和。' },
          { title:'缩放后再归一化', text:'除以 $\\sqrt{d_k}$ 能把方差调整为 1。随后用 softmax 归一化，用所得权重对 $V$ 的各行求加权和。' },
        ] },
        { type:'quiz', question:'若 $d_k=64$，缩放前点积为 16，送入 softmax 的分数是多少？',
          choices:['0.25','2','8'], answer:1, explanation:'分母是 $\\sqrt{64}=8$，所以缩放后为 $16/8=2$。' },
      ],
    },
  },
]
export function exampleMarkdown(index:number) {
  return '```paper-ui\n'+JSON.stringify(panelExamples[index].panel)+'\n```'
}
