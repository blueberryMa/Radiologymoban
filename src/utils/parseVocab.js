// 解析用户粘贴的词汇文本，生成 { category, phrase, diagnosis } 列表。
// 格式约定：
//   - 一行没有前缀 "-"（或全角 "－"）：表示一个新的大类，之后的 "-" 行都归到这个大类下
//   - 一行以 "-"/"－" 开头：表示一条词汇。行内若含括号（支持中英文括号），括号内的文字
//     会作为"诊断意见"部分单独插入，括号外的正文作为"描述"部分插入；没有括号则只插入描述。
// 示例：
//   颅脑
//   -筛窦粘膜增厚（筛窦炎）
//   -额骨变异
const BRACKET_RE = /[（(]([^）)]*)[）)]/

export function parseVocabText(text) {
  const items = []
  if (!text) return items

  let currentCategory = '未分类'
  const lines = text.split(/\r?\n/)

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue

    if (line.startsWith('-') || line.startsWith('－')) {
      const body = line.replace(/^[-－]\s*/, '')
      if (!body) continue
      const m = body.match(BRACKET_RE)
      const diagnosis = m ? m[1].trim() : ''
      const phrase = body.replace(BRACKET_RE, '').trim()
      if (!phrase) continue
      items.push({ category: currentCategory, phrase, diagnosis })
    } else {
      // 大类行：去掉可能出现的括注（如误粘贴了说明文字），取正文作为分类名
      const category = line.replace(BRACKET_RE, '').trim()
      currentCategory = category || line
    }
  }

  return items
}

// 把已保存的词汇列表还原成粘贴格式的原始文本，供再次打开"添加词汇"时预填、方便修改。
export function serializeVocabText(items) {
  if (!items || items.length === 0) return ''
  const order = []
  const byCategory = new Map()
  for (const it of items) {
    const cat = it.category || '未分类'
    if (!byCategory.has(cat)) {
      byCategory.set(cat, [])
      order.push(cat)
    }
    byCategory.get(cat).push(it)
  }
  const lines = []
  for (const cat of order) {
    lines.push(cat)
    for (const it of byCategory.get(cat)) {
      lines.push(it.diagnosis ? `-${it.phrase}（${it.diagnosis}）` : `-${it.phrase}`)
    }
  }
  return lines.join('\n')
}
