import React, { useEffect, useMemo, useState } from 'react'
import { Activity, Replace, Plus, Printer, Eraser, Copy, Check, FilePlus2 } from 'lucide-react'
import TemplateTree from './components/TemplateTree.jsx'
import ReportEditor from './components/ReportEditor.jsx'
import AddTemplateModal from './components/AddTemplateModal.jsx'
import AddVocabModal from './components/AddVocabModal.jsx'
import CheckResultModal from './components/CheckResultModal.jsx'
import { parseTemplateXml, countTemplates } from './utils/parseTemplates.js'
import { findIssues, findCrossFieldIssues, autoFix } from './utils/textCheck.js'
import { MedicalDictionary } from './utils/medicalDictionary.js'

// 收集树中所有叶子模板的"影像所见+诊断意见"文本，供词典学习专业术语
function collectTemplateTexts(nodeList) {
  const texts = []
  const walk = (list) => {
    for (const n of list) {
      if (n.isTemplate && n.sections) {
        if (n.sections.DESCRIBE) texts.push(n.sections.DESCRIBE)
        if (n.sections.DIAGNOSE) texts.push(n.sections.DIAGNOSE)
      }
      if (n.children && n.children.length) walk(n.children)
    }
  }
  walk(nodeList)
  return texts
}

const CUSTOM_KEY = 'radiology.customTemplates'
const STRICT_KEY = 'radiology.strictLevel'
const VOCAB_KEY = 'radiology.vocab'

function loadStrictLevel() {
  try {
    const raw = localStorage.getItem(STRICT_KEY)
    const n = raw ? Number(raw) : 3
    return Number.isFinite(n) && n >= 1 && n <= 5 ? n : 3
  } catch {
    return 3
  }
}

// 模板大类：与 electron/main.cjs 的 TEMPLATE_CATEGORIES 保持一致
const TEMPLATE_CATEGORIES = [
  { key: 'CT', title: 'CT 模板' },
  { key: 'DR', title: 'DR 模板' },
  { key: 'MR', title: 'MR 模板' },
]

function loadCustom() {
  try {
    const raw = localStorage.getItem(CUSTOM_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function loadVocab() {
  try {
    const raw = localStorage.getItem(VOCAB_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

export default function App() {
  const editorRef = React.useRef(null)
  const [nodes, setNodes] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [activeTitle, setActiveTitle] = useState('')
  const [insertMode, setInsertMode] = useState('replace') // replace | append
  const [copied, setCopied] = useState(false)

  const [customTemplates, setCustomTemplates] = useState(loadCustom)
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [vocabItems, setVocabItems] = useState(loadVocab)
  const [vocabModalOpen, setVocabModalOpen] = useState(false)
  const [checkOpen, setCheckOpen] = useState(false)
  const [pushPending, setPushPending] = useState(false)
  const [strictLevel, setStrictLevel] = useState(loadStrictLevel)
  const [dict] = useState(() => new MedicalDictionary())
  const [dictReady, setDictReady] = useState(false)

  useEffect(() => {
    try {
      localStorage.setItem(STRICT_KEY, String(strictLevel))
    } catch {
      /* 忽略存储异常 */
    }
  }, [strictLevel])

  const [report, setReport] = useState({ describe: '', diagnose: '', advice: '', micro: '' })

  // 持久化自定义模板
  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_KEY, JSON.stringify(customTemplates))
    } catch {
      /* 忽略存储异常 */
    }
  }, [customTemplates])

  // 持久化词汇库
  useEffect(() => {
    try {
      localStorage.setItem(VOCAB_KEY, JSON.stringify(vocabItems))
    } catch {
      /* 忽略存储异常 */
    }
  }, [vocabItems])

  useEffect(() => {
    const load = async () => {
      try {
        let templates
        if (window.electronAPI?.getTemplates) {
          templates = await window.electronAPI.getTemplates()
        } else {
          templates = {}
          for (const { key } of TEMPLATE_CATEGORIES) {
            try {
              const r = await fetch(`/templates/${key}.xml`)
              templates[key] = r.ok ? await r.text() : ''
            } catch {
              templates[key] = ''
            }
          }
        }
        // 每个大类各自解析，再包一层分类节点，与自定义模板的“我的模板”文件夹同级展示
        const topNodes = TEMPLATE_CATEGORIES.map(({ key, title }) => {
          const text = templates[key] || ''
          const children = text ? parseTemplateXml(text) : []
          return {
            id: 'cat-' + key,
            title,
            custom: false,
            isTemplate: false,
            sections: {},
            searchText: title,
            children,
          }
        })
        setNodes(topNodes)
      } catch (e) {
        setError(e.message)
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  const templateCount = useMemo(() => countTemplates(nodes), [nodes])

  // 把自定义模板包装成树节点（按“分类”字段生成多级子分类，像内置模板一样）
  const customCategory = useMemo(() => {
    if (customTemplates.length === 0) return null

    const root = {
      id: '__custom__',
      title: '我的模板',
      custom: true,
      isTemplate: false,
      sections: {},
      searchText: '我的模板',
      categoryPath: '',
      children: [],
    }
    const folderMap = {} // 路径 -> 目录节点

    for (const t of customTemplates) {
      const segs = (t.category || '')
        .split(/[/\\>]/)
        .map((s) => s.trim())
        .filter(Boolean)

      let parentChildren = root.children
      let accum = ''
      for (const seg of segs) {
        accum += '/' + seg
        let folder = folderMap[accum]
        if (!folder) {
          folder = {
            id: 'cat' + accum,
            title: seg,
            custom: true,
            isTemplate: false,
            sections: {},
            searchText: seg,
            categoryPath: accum.slice(1),
            children: [],
          }
          folderMap[accum] = folder
          parentChildren.push(folder)
        }
        parentChildren = folder.children
      }

      parentChildren.push({
        id: t.id,
        title: t.title,
        keyword: t.keyword || '',
        category: t.category || '',
        custom: true,
        isTemplate: true,
        // 名称 + 关键词 + 诊断 都参与搜索，便于按诊断关键词调用
        searchText: [t.title, t.keyword, t.diagnose].filter(Boolean).join(' '),
        sections: {
          DESCRIBE: t.describe || '',
          DIAGNOSE: t.diagnose || '',
          ADVICE: '',
          VIEWUNDERMICROSCOPE: '',
        },
        children: [],
      })
    }
    return root
  }, [customTemplates])

  // 已有分类（供添加/编辑时自动补全）
  const customCategories = useMemo(
    () => Array.from(new Set(customTemplates.map((t) => t.category).filter(Boolean))),
    [customTemplates]
  )

  const treeNodes = useMemo(
    () => (customCategory ? [customCategory, ...nodes] : nodes),
    [customCategory, nodes]
  )

  // 把词汇列表按大类分组，包装成与 TemplateTree 一致的树结构（大类=文件夹，词汇=叶子）
  const vocabTreeNodes = useMemo(() => {
    const folderMap = {}
    const order = []
    for (const v of vocabItems) {
      const cat = v.category || '未分类'
      if (!folderMap[cat]) {
        folderMap[cat] = {
          id: 'vocab-cat-' + cat,
          title: cat,
          custom: false,
          isTemplate: false,
          searchText: cat,
          children: [],
        }
        order.push(cat)
      }
      folderMap[cat].children.push({
        id: v.id,
        title: v.phrase,
        phrase: v.phrase,
        diagnosis: v.diagnosis,
        custom: true,
        isTemplate: true,
        searchText: [v.phrase, v.diagnosis].filter(Boolean).join(' '),
        children: [],
      })
    }
    return order.map((cat) => folderMap[cat])
  }, [vocabItems])

  // 把所有已加载模板（内置 + 自定义）的文本喂给词典学习专业术语，避免误报合法专业名词为错字。
  // 放在 setTimeout 中异步执行，避免阻塞模板加载/切换时的渲染。
  useEffect(() => {
    if (treeNodes.length === 0) return
    const texts = collectTemplateTexts(treeNodes)
    const id = setTimeout(() => {
      dict.learnFromTemplates(texts)
      setDictReady(true)
    }, 0)
    return () => clearTimeout(id)
  }, [treeNodes, dict])

  const openAdd = () => {
    setEditing(null)
    setModalOpen(true)
  }

  const openEdit = (node) => {
    setEditing({
      id: node.id,
      title: node.title,
      category: node.category,
      keyword: node.keyword,
      sections: node.sections,
    })
    setModalOpen(true)
  }

  const saveCustom = ({ id, title, category, keyword, describe, diagnose }) => {
    setCustomTemplates((list) => {
      if (id) {
        return list.map((t) => (t.id === id ? { ...t, title, category, keyword, describe, diagnose } : t))
      }
      return [...list, { id: 'c' + Date.now(), title, category, keyword, describe, diagnose }]
    })
    setModalOpen(false)
    setEditing(null)
  }

  // 弹窗每次都预填现有词汇的原文，用户可直接在原文上增删改；保存时以本次解析结果整体替换词汇库
  const saveVocab = (parsedItems) => {
    setVocabItems(parsedItems.map((p, i) => ({ id: 'v' + Date.now() + '_' + i, ...p })))
    setVocabModalOpen(false)
  }

  const deleteVocabItem = (node) => {
    if (!confirm(`确定删除词汇「${node.title}」吗？`)) return
    setVocabItems((list) => list.filter((v) => v.id !== node.id))
  }

  // 点击词汇：把正文插入"影像所见"当前光标处，括号内容（若有）插入"诊断意见"
  const applyVocab = (node) => {
    editorRef.current?.insertVocab({ phrase: node.phrase, diagnosis: node.diagnosis })
  }

  const describeIssues = useMemo(() => {
    if (!checkOpen) return []
    const cross = findCrossFieldIssues(report.describe, report.diagnose)
    return [...findIssues(report.describe, strictLevel, dictReady ? dict : null), ...cross.describeIssues].sort(
      (a, b) => a.index - b.index
    )
  }, [checkOpen, report.describe, report.diagnose, strictLevel, dict, dictReady])
  const diagnoseIssues = useMemo(() => {
    if (!checkOpen) return []
    const cross = findCrossFieldIssues(report.describe, report.diagnose)
    return [...findIssues(report.diagnose, strictLevel, dictReady ? dict : null), ...cross.diagnoseIssues].sort(
      (a, b) => a.index - b.index
    )
  }, [checkOpen, report.describe, report.diagnose, strictLevel, dict, dictReady])

  const applyFix = () => {
    setReport((r) => ({ ...r, describe: autoFix(r.describe), diagnose: autoFix(r.diagnose) }))
    setCheckOpen(false)
  }

  const handlePacsPick = async () => {
    if (!window.electronAPI?.pacsPick) return alert('PACS 功能仅在桌面版可用')
    try {
      const r = await window.electronAPI.pacsPick()
      alert(r.success ? '框选成功' : '框选失败：' + r.message)
      editorRef.current?.focusDescribe()
    } catch (e) {
      alert('框选失败：' + e.message)
    }
  }

  const handlePacsFetch = async () => {
    if (!window.electronAPI?.pacsFetch) return alert('PACS 功能仅在桌面版可用')
    try {
      const r = await window.electronAPI.pacsFetch()
      if (r.success) {
        const d = r.describe || ''
        const dg = r.diagnose || ''
        if (insertMode === 'append') {
          setReport((prev) => ({
            ...prev,
            describe: prev.describe ? prev.describe.replace(/\s*$/, '') + '\n' + d : d,
            diagnose: prev.diagnose ? prev.diagnose.replace(/\s*$/, '') + '\n' + dg : dg,
          }))
        } else {
          setReport((prev) => ({ ...prev, describe: d, diagnose: dg }))
        }
        editorRef.current?.focusDescribe()
      } else {
        alert(`提取失败：${r.message}`)
      }
    } catch (e) {
      alert('提取失败：' + e.message)
    }
  }

  const handlePacsPush = async () => {
    if (!window.electronAPI?.pacsPush) return alert('PACS 功能仅在桌面版可用')
    // 推送前自动按当前严苛等级查错，若发现问题先弹出查错弹框（同“查错”按钮效果）而不直接推送，
    // 弹框内可选择"仍然推送"强制推送原文，或修改后再次点"推送"。
    const activeDict = dictReady ? dict : null
    const dIssues = findIssues(report.describe, strictLevel, activeDict)
    const gIssues = findIssues(report.diagnose, strictLevel, activeDict)
    const cross = findCrossFieldIssues(report.describe, report.diagnose)
    if (dIssues.length + gIssues.length + cross.describeIssues.length > 0) {
      setPushPending(true)
      setCheckOpen(true)
      return
    }
    try {
      const r = await window.electronAPI.pacsPush(report.describe, report.diagnose)
      if (!r.success) alert(`推送失败：${r.message}`)
      editorRef.current?.focusDescribe()
    } catch (e) {
      alert('推送失败：' + e.message)
    }
  }

  const handleForcePush = async () => {
    if (!window.electronAPI?.pacsPush) return alert('PACS 功能仅在桌面版可用')
    setCheckOpen(false)
    setPushPending(false)
    try {
      const r = await window.electronAPI.pacsPush(report.describe, report.diagnose)
      if (!r.success) alert(`推送失败：${r.message}`)
      editorRef.current?.focusDescribe()
    } catch (e) {
      alert('推送失败：' + e.message)
    }
  }

  // 拖拽把某个自定义模板移动到另一个自定义分类文件夹下（更新其 category 字段）
  const moveCustomTemplate = (templateId, targetCategoryPath) => {
    setCustomTemplates((list) =>
      list.map((t) => (t.id === templateId ? { ...t, category: targetCategoryPath } : t))
    )
  }

  const deleteCustom = (node) => {
    if (!confirm(`确定删除模板「${node.title}」吗？`)) return
    setCustomTemplates((list) => list.filter((t) => t.id !== node.id))
    if (selectedId === node.id) {
      setSelectedId(null)
      setActiveTitle('')
    }
  }

  const applyTemplate = (node) => {
    setSelectedId(node.id)
    setActiveTitle(node.title)
    const s = node.sections || {}
    const d = (s.DESCRIBE || '').trim()
    const dg = (s.DIAGNOSE || '').trim()
    const adv = (s.ADVICE || '').trim()
    const mic = (s.VIEWUNDERMICROSCOPE || '').trim()

    if (insertMode === 'append') {
      setReport((r) => ({
        describe: r.describe ? r.describe.replace(/\s*$/, '') + '\n' + d : d,
        diagnose: r.diagnose ? r.diagnose.replace(/\s*$/, '') + '\n' + dg : dg,
        advice: r.advice ? r.advice + '\n' + adv : adv,
        micro: r.micro ? r.micro + '\n' + mic : mic,
      }))
    } else {
      setReport({ describe: d, diagnose: dg, advice: adv, micro: mic })
    }
  }

  const clearAll = () => {
    if (!confirm('确定清空当前报告内容吗？')) return
    setReport({ describe: '', diagnose: '', advice: '', micro: '' })
    setActiveTitle('')
    setSelectedId(null)
  }

  const buildFullText = () => {
    const lines = [
      '【影像所见】',
      report.describe || '',
      '',
      '【诊断意见】',
      report.diagnose || '',
    ]
    return lines.join('\n')
  }

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(buildFullText())
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      alert('复制失败，请手动选择文本复制。')
    }
  }

  const printReport = () => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>影像诊断报告</title>
      <style>
        body{font-family:'Microsoft YaHei',sans-serif;padding:32px;color:#111;line-height:1.9;}
        h1{text-align:center;font-size:22px;margin:0 0 16px;}
        h2{font-size:16px;border-left:4px solid #1f63eb;padding-left:8px;margin:18px 0 8px;}
        pre{white-space:pre-wrap;font-family:inherit;font-size:15px;margin:0;}
        .sign{margin-top:48px;text-align:right;font-size:14px;}
      </style></head><body>
      <h1>影像诊断报告</h1>
      <h2>影像所见</h2><pre>${escapeHtml(report.describe)}</pre>
      <h2>诊断意见</h2><pre>${escapeHtml(report.diagnose)}</pre>
      <div class="sign">报告医师：________　　审核医师：________</div>
      <div style="margin-top:8px;text-align:right;font-size:11px;color:#999;">本报告由「影像诊断报告系统」生成 · 作者：小马医</div>
      <script>window.onload=function(){window.print();}<\/script>
      </body></html>`
    const w = window.open('', '_blank')
    if (!w) return alert('打印窗口被拦截，请允许弹出窗口。')
    w.document.write(html)
    w.document.close()
  }

  return (
    <div className="flex h-full flex-col">
      {/* 顶部标题栏 */}
      <header className="flex items-center justify-between bg-clinic-700 px-4 py-2.5 text-white shadow">
        <div className="flex items-center gap-2">
          <Activity className="h-5 w-5" />
          <span className="text-base font-semibold">影像诊断报告系统</span>
          <span className="ml-2 rounded bg-clinic-600/60 px-2 py-0.5 text-xs">
            模板 {templateCount} 个
          </span>
          <span className="ml-1 rounded bg-amber-400/90 px-2 py-0.5 text-xs font-medium text-amber-950">
            作者：小马医
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="mr-1 flex overflow-hidden rounded-md border border-clinic-500 text-xs">
            <button
              onClick={() => setInsertMode('replace')}
              className={`flex items-center gap-1 px-2.5 py-1.5 ${insertMode === 'replace' ? 'bg-white text-clinic-700' : 'text-clinic-100 hover:bg-clinic-600'}`}
            >
              <Replace className="h-3.5 w-3.5" /> 替换
            </button>
            <button
              onClick={() => setInsertMode('append')}
              className={`flex items-center gap-1 px-2.5 py-1.5 ${insertMode === 'append' ? 'bg-white text-clinic-700' : 'text-clinic-100 hover:bg-clinic-600'}`}
            >
              <Plus className="h-3.5 w-3.5" /> 追加
            </button>
          </div>
          <button onClick={copyReport} className="flex items-center gap-1 rounded-md bg-clinic-600 px-2.5 py-1.5 text-xs hover:bg-clinic-500">
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? '已复制' : '复制'}
          </button>
          <button onClick={clearAll} className="flex items-center gap-1 rounded-md bg-clinic-600 px-2.5 py-1.5 text-xs hover:bg-clinic-500">
            <Eraser className="h-3.5 w-3.5" /> 清空
          </button>
          <button onClick={openAdd} className="flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1.5 text-xs font-medium hover:bg-amber-400">
            <FilePlus2 className="h-3.5 w-3.5" /> 添加模板
          </button>
          <button onClick={printReport} className="flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1.5 text-xs font-medium hover:bg-emerald-400">
            <Printer className="h-3.5 w-3.5" /> 打印
          </button>
        </div>
      </header>

      {error && (
        <div className="bg-red-50 px-4 py-2 text-sm text-red-600 border-b border-red-100">{error}</div>
      )}

      {/* 主体：左模板，右编辑 */}
      <div className="flex min-h-0 flex-1">
        <aside className="w-72 shrink-0">
          <TemplateTree
            nodes={treeNodes}
            selectedId={selectedId}
            onSelect={applyTemplate}
            loading={loading}
            onEdit={openEdit}
            onDelete={deleteCustom}
            onMove={moveCustomTemplate}
          />
        </aside>
        <aside className="w-64 shrink-0">
          <TemplateTree
            nodes={vocabTreeNodes}
            selectedId={null}
            onSelect={applyVocab}
            loading={false}
            onDelete={deleteVocabItem}
            title="常用词汇"
            searchPlaceholder="搜索词汇…"
            emptyText="暂无词汇，点右上角“添加词汇”批量粘贴"
            headerActions={
              <button
                onClick={() => setVocabModalOpen(true)}
                className="flex items-center gap-1 rounded bg-amber-500 px-1.5 py-0.5 text-[11px] font-medium text-white hover:bg-amber-400"
              >
                <FilePlus2 className="h-3 w-3" /> 添加词汇
              </button>
            }
          />
        </aside>
        <main className="min-w-0 flex-1">
          <ReportEditor
            ref={editorRef}
            report={report}
            setReport={setReport}
            activeTitle={activeTitle}
            onCheck={() => {
              setPushPending(false)
              setCheckOpen(true)
            }}
            onPacsPick={handlePacsPick}
            onPacsFetch={handlePacsFetch}
            onPacsPush={handlePacsPush}
            strictLevel={strictLevel}
            setStrictLevel={setStrictLevel}
          />
        </main>
      </div>

      <CheckResultModal
        open={checkOpen}
        onClose={() => {
          setCheckOpen(false)
          setPushPending(false)
        }}
        describeIssues={describeIssues}
        diagnoseIssues={diagnoseIssues}
        strictLevel={strictLevel}
        onApplyFix={applyFix}
        showForcePush={pushPending}
        onForcePush={handleForcePush}
      />

      <AddTemplateModal
        open={modalOpen}
        initial={editing}
        categories={customCategories}
        currentReport={report}
        onClose={() => {
          setModalOpen(false)
          setEditing(null)
        }}
        onSave={saveCustom}
      />

      <AddVocabModal
        open={vocabModalOpen}
        initialItems={vocabItems}
        onClose={() => setVocabModalOpen(false)}
        onSave={saveVocab}
      />
    </div>
  )
}

function escapeHtml(s) {
  return (s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}
