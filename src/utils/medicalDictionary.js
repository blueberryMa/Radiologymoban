// 放射科专业词典 + 拼音相似度检测：参考同类工具（词典比对 + 拼音音近推荐 + 模板学习）的思路，
// 不使用 AI/大模型，纯离线规则+统计实现。
//
// 原理：
// 1) 基础词典来自 data/spellcheckDict.json（放射科标准术语 + 常见报告用语 + 已知易错词对 + 矛盾模式）。
// 2) 用 pinyin-pro 的通用分词，把报告文本切成词，任何词典里没有的词都是"可疑词"。
// 3) 用拼音索引给可疑词找同音/音近的正规词典条目作为纠正建议（如"结届"拼音与"结节"完全相同）。
// 4) learnFromTemplates()：把软件里所有官方模板文本喂给词典学习，官方模板出现过的词都视为正确词汇，
//    避免把模板里的合法专业名词误判为错字。
import { pinyin, segment as pinyinSegment, OutputFormat } from 'pinyin-pro'
import dictData from './data/spellcheckDict.json'

export const ERROR_CORRECTIONS = dictData.error_corrections || {}
export const VALID_UNITS = new Set(dictData.valid_units || [])
export const UNIT_CORRECTIONS = dictData.unit_corrections || {}
export const CONTRADICTION_PATTERNS = (dictData.contradiction_patterns || []).filter(
  (p) => Array.isArray(p) && p.length >= 3
)

const HANZI_RE = /[\u4e00-\u9fff]/

// 通用虚词/量词/数字：分词后不参与"专业词典外词汇"检测，避免高频误报
const GENERIC_SKIP = new Set([
  '的', '了', '和', '与', '及', '或', '在', '是', '有', '未', '并', '即', '为', '其', '此', '该', '但', '而',
  '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '百', '千', '余', '约', '许多', '数个', '若干', '两',
  '枚', '个', '只', '条', '处', '支', '例', '片', '块', '层', '侧', '部', '段', '节', '度', '级', '期', '型', '类', '项',
])

function toPinyin(word) {
  if (!word) return ''
  try {
    return pinyin(word, { toneType: 'none', type: 'string', separator: '', v: true })
  } catch {
    return ''
  }
}

function levenshtein(a, b) {
  if (a === b) return 0
  const la = a.length
  const lb = b.length
  if (la === 0) return lb
  if (lb === 0) return la
  let prev = new Array(lb + 1)
  for (let j = 0; j <= lb; j++) prev[j] = j
  for (let i = 1; i <= la; i++) {
    const cur = [i]
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost)
    }
    prev = cur
  }
  return prev[lb]
}

export class MedicalDictionary {
  constructor() {
    this.terms = new Set()
    this.termFreq = new Map()
    this.bigramFreq = new Map()
    this.pinyinIndex = new Map() // pinyin -> Set(terms)
    this.maxTermLen = 1
    this._loadBase()
  }

  _loadBase() {
    for (const t of dictData.radiology_terms || []) this._addTerm(String(t).trim())
    for (const t of dictData.common_report_terms || []) this._addTerm(String(t).trim())
    for (const [wrong, right] of Object.entries(ERROR_CORRECTIONS)) {
      this._addTerm(String(wrong).trim())
      this._addTerm(String(right).trim())
    }
    for (const g of GENERIC_SKIP) this._addTerm(g)
    this._rebuildPinyinIndex()
  }

  _addTerm(term) {
    if (!term) return
    this.terms.add(term)
    this.termFreq.set(term, (this.termFreq.get(term) || 0) + 1)
    if (term.length > this.maxTermLen) this.maxTermLen = Math.min(term.length, 10)
  }

  // 在 i 位置做正向最大匹配：返回词典里能匹配到的最长词长度（0 表示完全未匹配，
  // 包括单字——普通内容汉字如"肺""结"本身不在词典里，只有虚词/量词等才会命中长度 1）
  _longestMatchAt(text, i) {
    const maxLen = Math.min(this.maxTermLen, text.length - i)
    for (let len = maxLen; len >= 1; len--) {
      const sub = text.substr(i, len)
      if (this.terms.has(sub) || GENERIC_SKIP.has(sub)) return len
    }
    return 0
  }

  // 正向最大匹配扫描全文，返回词典完全没有覆盖到的连续汉字片段 [start, end)。
  // 这是"专业词典外词汇"检测的核心：不依赖通用分词器（pinyin-pro 的 segment 对未知词
  // 会退化成单字输出，导致像"结届"这种两字错词永远拿不到长度>=2 的候选词），而是直接用
  // 词典本身的正向最大匹配去消耗已知词，剩下没被消耗掉的汉字片段就是可疑区域。
  scanUncovered(text) {
    const spans = []
    let i = 0
    let bufStart = -1
    const flush = (end) => {
      if (bufStart !== -1) {
        spans.push([bufStart, end])
        bufStart = -1
      }
    }
    while (i < text.length) {
      if (!HANZI_RE.test(text[i])) {
        flush(i)
        i += 1
        continue
      }
      const matchLen = this._longestMatchAt(text, i)
      if (matchLen >= 1) {
        flush(i)
        i += matchLen
      } else {
        if (bufStart === -1) bufStart = i
        i += 1
      }
    }
    flush(text.length)
    return spans
  }

  contains(word) {
    return this.terms.has(word) || GENERIC_SKIP.has(word)
  }

  _rebuildPinyinIndex() {
    this.pinyinIndex.clear()
    for (const term of this.terms) {
      const py = toPinyin(term)
      if (!py) continue
      if (!this.pinyinIndex.has(py)) this.pinyinIndex.set(py, new Set())
      this.pinyinIndex.get(py).add(term)
    }
  }

  // 通用中文分词（含标点/数字/英文片段），供词汇检测与 Bigram 统计复用
  segment(text) {
    if (!text) return []
    try {
      const words = pinyinSegment(text, { format: OutputFormat.ZhSegment })
      return Array.isArray(words) ? words : [text]
    } catch {
      return [text]
    }
  }

  // 把官方模板文本喂给词典学习：模板里出现过的词都视为正确词汇，避免误报。
  // 注意：pinyin-pro 的 segment() 实际上不做真正的中文分词（对任意文本基本都退化成逐字输出，
  // 已用脚本验证），无法用来提取模板里的复合词汇。改用滑窗子串法：在每个连续汉字片段（标点/
  // 数字/英文都视为边界）内提取所有 2~6 字的子串，全部当作"模板里出现过、应视为正确"的词汇。
  learnFromTemplates(texts) {
    const learned = new Set()
    for (const text of texts) {
      if (!text) continue
      const runs = text.match(/[\u4e00-\u9fff]+/g) || []
      for (const run of runs) {
        const n = run.length
        for (let len = 2; len <= Math.min(6, n); len++) {
          for (let o = 0; o + len <= n; o++) {
            const sub = run.slice(o, o + len)
            if (!this.contains(sub)) learned.add(sub)
          }
        }
      }
    }
    for (const term of learned) this._addTerm(term)
    if (learned.size > 0) this._rebuildPinyinIndex()

    // 用连续汉字片段内的相邻 2 字滑窗统计粗略的 Bigram 搭配频率（当前未在 findIssues 中启用，
    // 保留接口供后续语义连贯性检查使用）
    for (const text of texts) {
      if (!text) continue
      const runs = text.match(/[\u4e00-\u9fff]+/g) || []
      for (const run of runs) {
        for (let i = 0; i < run.length - 1; i++) {
          const key = run[i] + '\u0001' + run[i + 1]
          this.bigramFreq.set(key, (this.bigramFreq.get(key) || 0) + 1)
        }
      }
    }
  }

  getBigramFreq(t1, t2) {
    return this.bigramFreq.get(t1 + '\u0001' + t2) || 0
  }

  // 给可疑词查找词典里同音/音近的正规词条作为纠正建议
  getSimilar(word, topK = 3) {
    const results = []
    if (ERROR_CORRECTIONS[word]) {
      results.push([ERROR_CORRECTIONS[word], 1, 'known_error'])
    }
    const py = toPinyin(word)
    if (py) {
      const exact = this.pinyinIndex.get(py)
      if (exact) {
        for (const cand of exact) {
          if (cand === word) continue
          results.push([cand, 0.9, 'same_pinyin'])
        }
      }
      const hasHighConfidence = results.some(([, score]) => score >= 0.85)
      if (results.length < topK && !hasHighConfidence) {
        for (const [candPy, cands] of this.pinyinIndex) {
          if (candPy === py) continue
          if (Math.abs(candPy.length - py.length) > 2) continue
          if (levenshtein(py, candPy) <= 1) {
            for (const cand of cands) {
              if (cand === word) continue
              results.push([cand, 0.6, 'near_pinyin'])
            }
          }
        }
      }
    }
    const seen = new Map()
    for (const [cand, score, src] of results) {
      const prev = seen.get(cand)
      if (!prev || score > prev[0]) seen.set(cand, [score, src])
    }
    return Array.from(seen.entries())
      .map(([term, [score, source]]) => ({ term, score, source }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
  }
}
