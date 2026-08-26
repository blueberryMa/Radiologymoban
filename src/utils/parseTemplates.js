// 解析东软风格的模板 XML（moban.xml）
// 结构：<root> 下嵌套 <Item>，每个 Item 含 TID/PID/TITLE/CONTENT 等，
// CONTENT 的 CDATA 内用 {title:KEY,中文名} 分节。

// 段落 key -> 中文标签
export const SECTION_LABELS = {
  DESCRIBE: '描述',
  DIAGNOSE: '诊断',
  ADVICE: '建议',
  VIEWUNDERMICROSCOPE: '镜下见',
}

// 取某节点的直接子元素中，第一个匹配 tagName 的文本
function directChildText(el, tagName) {
  for (const child of el.children) {
    if (child.tagName === tagName) return child.textContent ?? ''
  }
  return ''
}

// 取直接子 Item 元素
function directChildItems(el) {
  const items = []
  for (const child of el.children) {
    if (child.tagName === 'Item') items.push(child)
  }
  return items
}

// 把 CONTENT 文本解析成 { DESCRIBE, DIAGNOSE, ADVICE, VIEWUNDERMICROSCOPE }
export function parseContent(raw) {
  const result = { DESCRIBE: '', DIAGNOSE: '', ADVICE: '', VIEWUNDERMICROSCOPE: '' }
  if (!raw) return result

  const regex = /\{title:([A-Z_]+),[^}]*\}/g
  const matches = []
  let m
  while ((m = regex.exec(raw)) !== null) {
    matches.push({ key: m[1], start: m.index, end: regex.lastIndex })
  }
  if (matches.length === 0) {
    // 没有分节标记，全部当作描述
    result.DESCRIBE = raw.trim()
    return result
  }
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i]
    const next = matches[i + 1]
    const sliceEnd = next ? next.start : raw.length
    const body = raw.slice(cur.end, sliceEnd)
    if (cur.key in result) {
      result[cur.key] = body.replace(/^\s*\n/, '').replace(/\s+$/, '')
    }
  }
  return result
}

let _uid = 0

function walkItem(el) {
  const tid = directChildText(el, 'TID').trim()
  const title = directChildText(el, 'TITLE').trim()
  const contentContents = directChildText(el, 'CONTENTCONTENTS').trim()
  const frequentUse = directChildText(el, 'FREQUENTUSE').trim() === '1'
  const rawContent = directChildText(el, 'CONTENT')
  const childEls = directChildItems(el)

  const node = {
    id: tid || `n${_uid++}`,
    title: title || '(未命名)',
    frequentUse,
    // 是叶子模板（有实际内容）还是分组目录
    isTemplate: contentContents === '1' || childEls.length === 0,
    sections: parseContent(rawContent),
    rawContent,
    children: childEls.map(walkItem),
  }
  return node
}

// 清洗 XML 文本：去掉 XML 声明（避免浏览器按声明编码做字节校验而报错），
// 去掉 BOM、替换字符与非法控制字符，保证 DOMParser 能稳定解析。
function sanitizeXml(text) {
  return text
    .replace(/^\uFEFF/, '') // BOM
    .replace(/<\?xml[^>]*\?>\s*/i, '') // 去掉 <?xml ... ?> 声明
    .replace(/\uFFFD/g, '') // 去掉替换字符（源文件中的非法字节）
    // 去掉 XML1.0 不允许的控制字符（保留 \t \n \r）
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim()
}

// 解析整份 XML 文本 -> 顶层节点数组
export function parseTemplateXml(xmlText) {
  const cleaned = sanitizeXml(xmlText)
  const parser = new DOMParser()
  const doc = parser.parseFromString(cleaned, 'application/xml')
  const err = doc.querySelector('parsererror')
  if (err) {
    throw new Error('模板文件解析失败：' + err.textContent)
  }
  const root = doc.documentElement // <root>
  return directChildItems(root).map(walkItem)
}

// 统计叶子模板数量
export function countTemplates(nodes) {
  let n = 0
  for (const node of nodes) {
    if (node.children.length === 0 && node.isTemplate) n++
    n += countTemplates(node.children)
  }
  return n
}
