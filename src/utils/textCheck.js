// 离线文本检查：常见错别字、全/半角标点、重复标点 + 专屚词典/拼音识别未收录错字。
// 仅做规则+词典匹配，不用 AI、不联网；结果供人工确认，可一键修正。
import { ERROR_CORRECTIONS as DICT_ERROR_CORRECTIONS, CONTRADICTION_PATTERNS as DICT_CONTRADICTIONS } from './medicalDictionary.js'

const CJK = /[\u4e00-\u9fff]/
const ALL_CJK = /^[\u4e00-\u9fff]+$/

// 半角 -> 全角 标点映射
const PUNCT_MAP = {
  ',': '，',
  ';': '；',
  ':': '：',
  '?': '？',
  '!': '！',
}

// 本地补充的常见错别字（放射诊断高频易错词，含放射报告模板助手 V2.1 词表）
const LOCAL_TYPO_MAP = {
  // --- 本地补充（同音/形近）---
  弥慢: '弥漫',
  园形: '圆形',
  园型: '圆型',
  异长: '异常',
  明湿: '明显',
  锥间盘: '椎间盘',
  锥体: '椎体',
  蜜度: '密度',
  襄肿: '囊肿',
  墙化: '强化',
  肝胀: '肝脏',
  脾胀: '脾脏',
  双测: '双侧',
  对测: '对侧',
  左测: '左侧',
  右测: '右侧',
  狭穿: '狭窄',
  增夺: '增大',
  钙花: '钙化',
  实便: '实变',
  渗处: '渗出',
  // --- 同音字混淆 ---
  纵膈: '纵隔',
  穹窿: '穹隆',
  图象: '图像',
  影象: '影像',
  综合症: '综合征',
  淋巴节: '淋巴结',
  半卵园中心: '半卵圆中心',
  适应症: '适应证',
  禁忌症: '禁忌证',
  粘膜: '黏膜',
  粘液: '黏液',
  心肌梗塞: '心肌梗死',
  脑梗塞: '脑梗死',
  食道: '食管',
  副鼻窦: '鼻旁窦',
  淋巴腺: '淋巴结',
  血色素: '血红蛋白',
  白血球: '白细胞',
  发烧: '发热',
  紫绀: '发绀',
  青紫: '发绀',
  侵润: '浸润',
  返流: '反流',
  肺大泡: '肺大疱',
  踇趾: '拇趾',
  肠袢: '肠襻',
  其它: '其他',
  // --- 音近/形近错误 ---
  烂尾炎: '阑尾炎',
  阑尾延: '阑尾炎',
  胆馕: '胆囊',
  胰线: '胰腺',
  前列线: '前列腺',
  肾上线: '肾上腺',
  甲状线: '甲状腺',
  甲壮腺: '甲状腺',
  肤膜: '腹膜',
  腹莫: '腹膜',
  柘骨: '跖骨',
  挠骨: '桡骨',
  尺挠骨: '尺桡骨',
  挠神经: '桡神经',
  // --- 常见不规范用法 ---
  付脾: '副脾',
  付睾: '附睾',
  付件: '附件',
  心胞: '心包',
  胸莫: '胸膜',
  肺莫: '肺膜',
  卢内: '颅内',
  卢脑: '颅脑',
  恢服: '恢复',
  痉摩: '痉挛',
  疝汽: '疝气',
  血拴: '血栓',
  拴塞: '栓塞',
  拴子: '栓子',
  般痕: '瘢痕',
  疤横: '瘢痕',
  疤痕: '瘢痕',
  辨膜: '瓣膜',
  半膜: '瓣膜',
  并发证: '并发症',
  // --- 影像特定 ---
  T1W1: 'T1WI',
  T2W1: 'T2WI',
  // --- 严重同音错字（意义完全不同）---
  屁形态: '脾形态',
  屁脏: '脾脏',
  干脏: '肝脏',
  费炎: '肺炎',
  费部: '肺部',
  性腺: '胰腺',
  前列县: '前列腺',
  肺大泡形成: '肺大疱形成',
}

// 合并本地补充 + 参考词典（data/spellcheckDict.json 通过 medicalDictionary.js 导入），作为错别字最终来源
export const TYPO_MAP = { ...LOCAL_TYPO_MAP, ...DICT_ERROR_CORRECTIONS }

// 本地补充的逻辑矛盾 / 病句模式：[前词, 后词, 提示]（同段落内前词后出现后词则提示）
const LOCAL_CONTRADICTION_PATTERNS = [
  ['未见异常', '可见', '「未见异常」与后续「可见…」异常描述存在矛盾'],
  ['未见明确异常', '可见', '「未见明确异常」与后续「可见…」异常描述存在矛盾'],
  ['未见异常', '结节', '「未见异常」与「结节」描述存在矛盾'],
  ['未见异常', '肿块', '「未见异常」与「肿块」描述存在矛盾'],
  ['未见异常', '占位', '「未见异常」与「占位」描述存在矛盾'],
  ['未见明确占位', '占位', '「未见明确占位」与后续占位描述存在矛盾'],
  ['未见明确占位', '结节', '「未见明确占位」与「结节」描述存在矛盾'],
  ['未见占位性病变', '结节', '「未见占位性病变」与「结节」描述存在矛盾'],
  ['大致正常', '异常', '「大致正常」与「异常」描述存在矛盾'],
  ['形态正常', '明显增大', '「形态正常」与「明显增大」描述存在矛盾'],
  ['大小正常', '增大', '「大小正常」与「增大」描述存在矛盾'],
  ['密度正常', '异常密度', '「密度正常」与「异常密度」描述存在矛盾'],
  ['信号正常', '异常信号', '「信号正常」与「异常信号」描述存在矛盾'],
  ['切除术后', '大小正常', '「切除术后」器官不应描述「大小正常」，可能为模板残留'],
  ['切除术后', '形态正常', '「切除术后」器官不应描述「形态正常」，可能为模板残留'],
  ['术后', '胆囊', '如为胆囊切除术后不应再描述胆囊正常，请确认'],
  ['左侧', '右侧', '同时描述左侧和右侧，请确认左右标注无误'],
]

// 合并本地 + 参考词典的矛盾模式，按 (前词, 后词) 去重
function mergeContradictionPatterns() {
  const seen = new Set()
  const merged = []
  for (const p of [...LOCAL_CONTRADICTION_PATTERNS, ...DICT_CONTRADICTIONS]) {
    const key = p[0] + '\u0001' + p[1]
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(p)
  }
  return merged
}
export const CONTRADICTION_PATTERNS = mergeContradictionPatterns()

// 冗余语义重复模式：[前词, 后词, 提示]（间隔≤60字）
const REDUNDANCY_PATTERNS = [
  ['考虑', '可能', '「考虑」与「可能」语义重复，建议保留其一'],
  ['可疑', '可能', '「可疑」与「可能」语义重复，建议保留其一'],
  ['可能', '可能性', '「可能」与「可能性」语义重复，建议保留其一'],
]

function escapeForRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// 严苛等级：1（宽松，只挑最明显的硬错误）～5（最严，连细微冗余都挑出来）
export const STRICTNESS_LEVELS = [
  { level: 1, label: '宽松' },
  { level: 2, label: '一般' },
  { level: 3, label: '标准' },
  { level: 4, label: '严格' },
  { level: 5, label: '最严' },
]

// 检查单段文本，返回问题列表（按位置排序）
// level: 1~5，等级越高检查越多、越细（详见 STRICTNESS_LEVELS）
// dict: 可选的 MedicalDictionary 实例（medicalDictionary.js），用于"专业词典外词汇 + 拼音音近纠错"检测，
// 未传入时自动跳过该项检测（不影响其他规则）
export function findIssues(text, level = 3, dict = null) {
  const issues = []
  if (!text) return issues
  const lv = Math.min(5, Math.max(1, Number(level) || 3))

  // 错别字：任何等级都查（属于客观硬错误，不受严苛度影响）
  for (const [wrong, right] of Object.entries(TYPO_MAP)) {
    let idx = text.indexOf(wrong)
    while (idx !== -1) {
      issues.push({
        type: 'typo',
        index: idx,
        length: wrong.length,
        found: wrong,
        suggestion: right,
        message: `疑似错别字：「${wrong}」→「${right}」`,
      })
      idx = text.indexOf(wrong, idx + wrong.length)
    }
  }

  // 标点（中文语境下的半角标点应为全角）：等级 2 及以上才检查
  if (lv >= 2) {
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]
      const prev = text[i - 1] || ''
      const next = text[i + 1] || ''
      if (ch in PUNCT_MAP) {
        if (CJK.test(prev) || CJK.test(next)) {
          issues.push({
            type: 'punct',
            index: i,
            length: 1,
            found: ch,
            suggestion: PUNCT_MAP[ch],
            message: `标点应为全角：「${ch}」→「${PUNCT_MAP[ch]}」`,
          })
        }
      } else if (ch === '.') {
        // 句号：数字间的小数点跳过；紧跟中文的视为句号
        if (CJK.test(prev)) {
          issues.push({
            type: 'punct',
            index: i,
            length: 1,
            found: '.',
            suggestion: '。',
            message: '句号应为全角：「.」→「。」',
          })
        }
      } else if (ch === '(' || ch === ')') {
        if (CJK.test(prev) || CJK.test(next)) {
          const sug = ch === '(' ? '（' : '）'
          issues.push({
            type: 'punct',
            index: i,
            length: 1,
            found: ch,
            suggestion: sug,
            message: `括号应为全角：「${ch}」→「${sug}」`,
          })
        }
      }
    }
  }

  // 重复标点
  const repRe = /([，。；：？！、])\1+/g
  let m
  while ((m = repRe.exec(text)) !== null) {
    issues.push({
      type: 'repeat',
      index: m.index,
      length: m[0].length,
      found: m[0],
      suggestion: m[1],
      message: `重复标点：「${m[0]}」→「${m[1]}」`,
    })
  }

  // 语病：相邻重复词（2~6 字连续重复，多为误打）：等级 2 及以上
  if (lv >= 2) {
    const dupRe = /([\u4e00-\u9fff]{2,6})\1/g
    while ((m = dupRe.exec(text)) !== null) {
      issues.push({
        type: 'grammar',
        index: m.index,
        length: m[0].length,
        found: m[0],
        suggestion: m[1],
        message: `疑似重复词：「${m[0]}」→「${m[1]}」`,
      })
    }
  }

  // 语病：多余重复的虚词（的的、了了、和和、未未 等）
  const dupCharRe = /([的了和与及在是有未并或])\1+/g
  while ((m = dupCharRe.exec(text)) !== null) {
    issues.push({
      type: 'grammar',
      index: m.index,
      length: m[0].length,
      found: m[0],
      suggestion: m[1],
      message: `疑似多余重复：「${m[0]}」→「${m[1]}」`,
    })
  }

  // 语病：“约……左右/上下”语义重复：等级 3 及以上
  if (lv >= 3) {
    const aboutRe = /(大约|约)([\u4e00-\u9fff0-9．.]{1,12}?)(左右|上下)/g
    while ((m = aboutRe.exec(text)) !== null) {
      issues.push({
        type: 'grammar',
        index: m.index,
        length: m[0].length,
        found: m[0],
        suggestion: `${m[1]}${m[2]}`,
        message: `语义重复：「${m[1]}…${m[3]}」，“${m[1]}”与“${m[3]}”保留其一`,
      })
    }
  }

  // 病句：逻辑矛盾（按空行分段，段内前词后出现后词则提示）：等级 3 及以上，
  // 允许的最大间距随等级提升而放宽（等级越高越能抛得远，抓得越全）
  if (lv >= 3) {
    const maxDist = 100 + lv * 60 // lv3:280 lv4:340 lv5:400
    const paragraphs = []
    {
      let off = 0
      for (const seg of text.split('\n\n')) {
        paragraphs.push({ text: seg, offset: off })
        off += seg.length + 2
      }
    }
    for (const { text: para, offset } of paragraphs) {
      if (!para.trim()) continue
      const reported = new Set()
      for (const [a, b, desc] of CONTRADICTION_PATTERNS) {
        if (reported.has(a + '|' + b)) continue
        const posA = para.indexOf(a)
        if (posA === -1) continue
        const posB = para.indexOf(b, posA + a.length)
        if (posB !== -1 && posB - posA < maxDist) {
          reported.add(a + '|' + b)
          issues.push({
            type: 'sentence',
            index: offset + posA,
            length: posB + b.length - posA,
            found: para.slice(posA, posB + b.length),
            suggestion: '',
            message: desc,
          })
        }
      }
    }
  }

  // 句式：中英文括号数量不匹配：等级 2 及以上
  if (lv >= 2) {
    for (const [open, close, name] of [['（', '）', '中文括号'], ['(', ')', '英文括号']]) {
      const nOpen = text.split(open).length - 1
      const nClose = text.split(close).length - 1
      if (nOpen !== nClose) {
        issues.push({
          type: 'sentence',
          index: 0,
          length: 0,
          found: `${open}${close}`,
          suggestion: '',
          message: `${name}不匹配：${open}=${nOpen}个，${close}=${nClose}个`,
        })
      }
    }
  }

  // 尺寸缺单位（如 2.5×3.0 无 mm/cm）：等级 4 及以上（较容易误报，高严苛度才启用）
  if (lv >= 4) {
    const sizeRe = /(\d+(?:\.\d+)?)\s*[×xX]\s*(\d+(?:\.\d+)?)(?:\s*[×xX]\s*(\d+(?:\.\d+)?))?/g
    let sm
    while ((sm = sizeRe.exec(text)) !== null) {
      const end = sm.index + sm[0].length
      const tail = text.slice(end, end + 10)
      if (!/(mm|cm|m|HU|ms|s|%|岁|月)/i.test(tail)) {
        issues.push({
          type: 'grammar',
          index: sm.index,
          length: sm[0].length,
          found: sm[0],
          suggestion: `${sm[0]} mm`,
          message: `尺寸缺单位：「${sm[0]}」后应补充 mm/cm/HU 等单位`,
        })
      }
    }
  }

  // 冗余语义重复：等级 4 及以上，等级 5 时搜索窗口更宽（能抓到隔得更远的重复）
  if (lv >= 4) {
    const win = lv >= 5 ? 120 : 60
    for (const [a, b, desc] of REDUNDANCY_PATTERNS) {
      const re = new RegExp(`(${escapeForRegex(a)})([\\s\\S]{0,${win}}?)(${escapeForRegex(b)})`, 'g')
      let rm
      while ((rm = re.exec(text)) !== null) {
        issues.push({
          type: 'grammar',
          index: rm.index,
          length: rm[0].length,
          found: rm[0],
          suggestion: '',
          message: desc,
        })
      }
    }
  }

  // 专业词典外词汇 + 拼音音近纠错：等级 2 及以上（需要传入 dict 才生效）。
  // 原理：把文本分词，词典里没有的词视为可疑词，再用拼音索引找同音/音近的正规词典条目作为建议
  // （如"结届"拼音与"结节"完全相同，即可命中同音建议）。等级越高，越敢在没有把握的建议/未知词上提示。
  if (dict && lv >= 2) {
    // 在全文上直接滑窗（2~4 字），跳过窗口本身就是词典已知词的情况，剩下的窗口找同音/音近候选词。
    // 不依赖"正向最大匹配后剩余片段"的方式，因为贪心最大匹配可能会用一个学习到的较长词组
    // （哪怕只是与错字共享前缀）一路匹配到错字前一个字，导致真正的错字被单独剩成 1 个字、
    // 长度不够而漏检（如"结节一枚"学习到"肺内见结"，导致"肺内见结届一枚"里只剩孤立的"届"）。
    // 全文暴力滑窗则不受这种边界影响，只要窗口本身不是已知词，就会被检查。
    // 同音（score>=0.85，拼音完全相同）：在全文暴力滑窗，因为要求拼音完全一致，
    // 天然很少在正常词语边界（如"甲状腺｜结节"）上误触发，误报率低。
    const candidates = []
    for (let len = 2; len <= Math.min(4, text.length); len++) {
      for (let o = 0; o + len <= text.length; o++) {
        const word = text.slice(o, o + len)
        if (!ALL_CJK.test(word)) continue
        if (dict.contains(word)) continue
        const best = dict.getSimilar(word, 1)[0]
        if (best && best.score >= 0.85) candidates.push({ start: o, end: o + len, word, best })
      }
    }

    // 音近（score 0.5~0.85，拼音编辑距离<=1）：门槛较松，若在全文暴力滑窗容易在正常词语边界上
    // 误报（如"甲状腺结节"里的"腺结"碰巧音近"边界"）。所以只在 scanUncovered() 找出的、完全
    // 没被词典任何已知词覆盖的片段内做音近滑窗——真正的词语边界几乎都会被已知词完全吃掉，
    // 只有真正孤立、无法用任何已知词解释的片段才会进入这里。
    if (lv >= 3) {
      for (const [spanStart, spanEnd] of dict.scanUncovered(text)) {
        const spanLen = spanEnd - spanStart
        if (spanLen < 2) continue
        for (let len = 2; len <= Math.min(4, spanLen); len++) {
          for (let o = spanStart; o + len <= spanEnd; o++) {
            const word = text.slice(o, o + len)
            const best = dict.getSimilar(word, 1)[0]
            if (best && best.score >= 0.5 && best.score < 0.85) {
              candidates.push({ start: o, end: o + len, word, best })
            }
          }
        }
      }
    }
    candidates.sort((a, b) => b.best.score - a.best.score)

    const used = []
    const overlaps = (a, b) => a.start < b.end && a.end > b.start
    for (const c of candidates) {
      if (used.some((u) => overlaps(u, c))) continue
      const label = c.best.score >= 0.85 ? '同音' : '音近'
      issues.push({
        type: 'typo',
        index: c.start,
        length: c.word.length,
        found: c.word,
        suggestion: c.best.term,
        message: `疑似错字（词典外，${label}）：「${c.word}」→「${c.best.term}」`,
      })
      used.push(c)
    }

    // 最严等级：用正向最大匹配找出完全没被词典覆盖、且未被上面命中候选建议的连续汉字片段，提示核实
    if (lv >= 5) {
      const covered = new Set()
      for (const u of used) for (let p = u.start; p < u.end; p++) covered.add(p)
      for (const [spanStart, spanEnd] of dict.scanUncovered(text)) {
        let uStart = -1
        for (let p = spanStart; p <= spanEnd; p++) {
          if (p < spanEnd && !covered.has(p)) {
            if (uStart === -1) uStart = p
          } else {
            if (uStart !== -1 && p - uStart >= 2) {
              const word = text.slice(uStart, p)
              issues.push({
                type: 'grammar',
                index: uStart,
                length: word.length,
                found: word,
                suggestion: '',
                message: `「${word}」不在专业词典中，请核实是否为错字或需补充的专业术语`,
              })
            }
            uStart = -1
          }
        }
      }
    }
  }

  issues.sort((a, b) => a.index - b.index)
  return issues
}

// 常见成对器官（有左右侧概念），用于"描述 vs 诊断"跨字段左右侧一致性检查
const PAIRED_ORGANS = [
  '肾上腺', '肾脏', '肾', '肺', '附件', '卵巢', '乳腺', '睾丸', '腮腺',
  '膝关节', '肩关节', '髋关节', '踝关节', '腕关节', '输尿管',
]
const SIDE_RE_PART = '(左侧|左|右侧|右|双侧|双|两侧)'

function sideOf(raw) {
  if (/左/.test(raw)) return 'left'
  if (/右/.test(raw)) return 'right'
  return 'both'
}

// 提取文本中"左右侧+器官"的所有提及：{ 器官 -> [{ side, index, length, text }] }
// 器官名按长度从长到短匹配，并记录已占用的字符区间，避免"肾上腺"被"肾"重复匹配。
function extractOrganMentions(text) {
  const map = new Map()
  if (!text) return map
  const consumed = new Array(text.length).fill(false)
  const sortedOrgans = [...PAIRED_ORGANS].sort((a, b) => b.length - a.length)
  for (const organ of sortedOrgans) {
    const re = new RegExp(`${SIDE_RE_PART}\\s*${organ}`, 'g')
    let m
    while ((m = re.exec(text)) !== null) {
      const start = m.index
      const end = start + m[0].length
      let overlap = false
      for (let p = start; p < end; p++) {
        if (consumed[p]) {
          overlap = true
          break
        }
      }
      if (overlap) continue
      for (let p = start; p < end; p++) consumed[p] = true
      if (!map.has(organ)) map.set(organ, [])
      map.get(organ).push({ side: sideOf(m[1]), index: start, length: m[0].length, text: m[0] })
    }
  }
  return map
}

const SIDE_LABEL = { left: '左侧', right: '右侧', both: '双侧' }

// 跨字段一致性检查："描述"与"诊断意见"里同一个成对器官出现相反的左右侧提及时提示。
// 只在两个字段都明确、且各自都不覆盖双侧（没有出现"双侧"或"左+右都提到"）时才判定为矛盾，
// 避免正常"左肾未见异常，右肾囊肿"这类本就同时描述两侧的情况被误报。
export function findCrossFieldIssues(describeText, diagnoseText) {
  const result = { describeIssues: [], diagnoseIssues: [] }
  const dMap = extractOrganMentions(describeText || '')
  const gMap = extractOrganMentions(diagnoseText || '')

  for (const [organ, dMentions] of dMap) {
    const gMentions = gMap.get(organ)
    if (!gMentions) continue

    const dSides = new Set(dMentions.map((x) => x.side))
    const gSides = new Set(gMentions.map((x) => x.side))
    const dCoversBoth = dSides.has('both') || (dSides.has('left') && dSides.has('right'))
    const gCoversBoth = gSides.has('both') || (gSides.has('left') && gSides.has('right'))
    if (dCoversBoth || gCoversBoth) continue

    const dSide = [...dSides][0]
    const gSide = [...gSides][0]
    if (dSide && gSide && dSide !== gSide) {
      const dm = dMentions[0]
      const gm = gMentions[0]
      const message = `描述提到"${dm.text}"，诊断意见提到"${gm.text}"，「${organ}」左右侧不一致（描述：${SIDE_LABEL[dSide]}，诊断：${SIDE_LABEL[gSide]}），请核实`
      result.describeIssues.push({
        type: 'contradiction',
        index: dm.index,
        length: dm.length,
        found: dm.text,
        suggestion: '',
        message,
      })
      result.diagnoseIssues.push({
        type: 'contradiction',
        index: gm.index,
        length: gm.length,
        found: gm.text,
        suggestion: '',
        message,
      })
    }
  }

  return result
}

// 自动修正文本（错别字 + 标点 + 重复标点 + 明显语病）
export function autoFix(text) {
  if (!text) return text
  let t = text
  for (const [wrong, right] of Object.entries(TYPO_MAP)) {
    t = t.split(wrong).join(right)
  }
  let out = ''
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]
    const prev = out[out.length - 1] || ''
    const next = t[i + 1] || ''
    if (ch in PUNCT_MAP && (CJK.test(prev) || CJK.test(next))) {
      out += PUNCT_MAP[ch]
    } else if (ch === '.' && CJK.test(prev)) {
      out += '。'
    } else if (ch === '(' && (CJK.test(prev) || CJK.test(next))) {
      out += '（'
    } else if (ch === ')' && (CJK.test(prev) || CJK.test(next))) {
      out += '）'
    } else {
      out += ch
    }
  }
  // 重复标点
  out = out.replace(/([，。；：？！、])\1+/g, '$1')

  // 语病：相邻重复词（循环直到稳定，处理三连及以上）
  let prev
  do {
    prev = out
    out = out.replace(/([\u4e00-\u9fff]{2,4})\1/g, '$1')
  } while (out !== prev)
  // 语病：多余重复虚词
  out = out.replace(/([的了和与及在是有未并或])\1+/g, '$1')
  // 语病：“约……左右/上下”语义重复，去掉“左右/上下”
  out = out.replace(/(大约|约)([\u4e00-\u9fff0-9．.]{1,12}?)(左右|上下)/g, '$1$2')

  return out
}
