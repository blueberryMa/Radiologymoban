import React, { useRef, useImperativeHandle, forwardRef } from 'react'
import { ClipboardList, Stethoscope, ChevronsRight, ListOrdered, SpellCheck } from 'lucide-react'
import { STRICTNESS_LEVELS } from '../utils/textCheck.js'

const ReportEditor = forwardRef(function ReportEditor(
  { report, setReport, activeTitle, onCheck, onPacsPick, onPacsFetch, onPacsPush, strictLevel, setStrictLevel },
  ref
) {
  const describeRef = useRef(null)
  const diagnoseRef = useRef(null)
  const updateR = (k) => (v) => setReport((r) => ({ ...r, [k]: v }))

  // 在光标位置插入文本（若该字段当前有焦点），否则追加到末尾；用于词汇面板的"直接插入"。
  const insertIntoField = (fieldRef, fieldKey, text) => {
    if (!text) return
    const el = fieldRef.current
    if (el && document.activeElement === el) {
      const start = el.selectionStart ?? el.value.length
      const end = el.selectionEnd ?? el.value.length
      setReport((r) => {
        const cur = r[fieldKey] || ''
        const before = cur.slice(0, start)
        const after = cur.slice(end)
        const sep = before && !before.endsWith('\n') ? '\n' : ''
        const inserted = sep + text
        const nextPos = (before + inserted).length
        requestAnimationFrame(() => {
          el.focus()
          el.setSelectionRange(nextPos, nextPos)
        })
        return { ...r, [fieldKey]: before + inserted + after }
      })
    } else {
      setReport((r) => {
        const cur = r[fieldKey] || ''
        const sep = cur && !cur.endsWith('\n') ? '\n' : ''
        return { ...r, [fieldKey]: cur + sep + text }
      })
    }
  }

  useImperativeHandle(ref, () => ({
    focusDescribe: () => describeRef.current?.focus(),
    insertVocab: ({ phrase, diagnosis }) => {
      if (phrase) insertIntoField(describeRef, 'describe', phrase)
      if (diagnosis) insertIntoField(diagnoseRef, 'diagnose', diagnosis)
    },
  }))

  // 给诊断每一行（非空行）加序号：1. 2. 3. ……可重复点击（会先去除旧序号）
  const numberDiagnose = () => {
    let n = 0
    const out = report.diagnose.split('\n').map((line) => {
      const body = line.replace(/^\s*\d+\s*[.\u3001\uff0e]\s*/, '').trim()
      if (body === '') return ''
      n++
      return `${n}.${body}`
    })
    updateR('diagnose')(out.join('\n'))
  }

  return (
    <div className="flex h-full flex-col bg-slate-50">
      {/* 当前模板提示 */}
      <div className="flex items-center gap-2 border-b border-slate-200 bg-clinic-50 px-4 py-1.5 text-xs text-clinic-700">
        <ChevronsRight className="h-4 w-4" />
        当前模板：<span className="font-semibold">{activeTitle || '未选择'}</span>
      </div>

      {/* 描述 + 诊断 上下布局 */}
      <div className="flex min-h-0 flex-1 flex-col">
        {/* 描述 */}
        <section className="flex min-h-0 flex-[3] flex-col border-b border-slate-200">
          <div className="flex items-center justify-between bg-white px-4 py-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <ClipboardList className="h-4 w-4 text-clinic-500" />
              影像所见 / 描述
            </div>
            <span className="text-xs text-slate-400">{report.describe.length} 字</span>
          </div>
          <textarea
            ref={describeRef}
            value={report.describe}
            onChange={(e) => updateR('describe')(e.target.value)}
            placeholder="选择左侧模板可自动填入描述，也可直接编辑…"
            className="min-h-0 flex-1 resize-none bg-white px-4 py-2 text-[15px] leading-7 text-slate-800 outline-none"
          />
        </section>

        {/* 诊断 */}
        <section className="flex min-h-0 flex-[2] flex-col">
          <div className="flex items-center justify-between bg-white px-4 py-2 border-t border-slate-200">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <Stethoscope className="h-4 w-4 text-emerald-600" />
              诊断意见
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={numberDiagnose}
                title="给每行加序号 1. 2. 3."
                className="flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-100"
              >
                <ListOrdered className="h-3.5 w-3.5" /> 自动编号
              </button>
              <div
                className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1"
                title="查错严苛等级：等级越高，检查越细、越容易触发提示"
              >
                <SpellCheck className="h-3.5 w-3.5 text-slate-500" />
                <input
                  type="range"
                  min={1}
                  max={5}
                  step={1}
                  value={strictLevel}
                  onChange={(e) => setStrictLevel(Number(e.target.value))}
                  className="h-1 w-16 cursor-pointer accent-clinic-600"
                />
                <span className="w-8 text-xs text-slate-500">
                  {STRICTNESS_LEVELS.find((l) => l.level === strictLevel)?.label || '标准'}
                </span>
              </div>
              <button
                onClick={onCheck}
                title="检查描述与诊断的错别字、标点"
                className="flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-100"
              >
                <SpellCheck className="h-3.5 w-3.5" /> 查错
              </button>
              <button
                onClick={onPacsPick}
                title="框选 PACS 的影像所见和诊断意见编辑框"
                className="flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-100"
              >
                框选
              </button>
              <button
                onClick={onPacsFetch}
                title="从 PACS 提取当前报告"
                className="flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-100"
              >
                提取
              </button>
              <button
                onClick={onPacsPush}
                title="把当前报告推送到 PACS"
                className="flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-100"
              >
                推送
              </button>
              <span className="text-xs text-slate-400">{report.diagnose.length} 字</span>
            </div>
          </div>
          <textarea
            ref={diagnoseRef}
            value={report.diagnose}
            onChange={(e) => updateR('diagnose')(e.target.value)}
            placeholder="诊断意见…"
            className="min-h-0 flex-1 resize-none bg-white px-4 py-2 text-[15px] leading-7 text-slate-800 outline-none"
          />
        </section>
      </div>
    </div>
  )
})

export default ReportEditor
