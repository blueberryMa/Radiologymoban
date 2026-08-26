import React, { useEffect, useMemo, useState } from 'react'
import { X, Save } from 'lucide-react'
import { parseVocabText, serializeVocabText } from '../utils/parseVocab.js'

export default function AddVocabModal({ open, onClose, onSave, initialItems = [] }) {
  const [text, setText] = useState('')

  // 每次打开时预填已保存的词汇（还原成粘贴格式），方便直接在原文上修改
  useEffect(() => {
    if (open) setText(serializeVocabText(initialItems))
  }, [open, initialItems])

  const parsed = useMemo(() => parseVocabText(text), [text])
  const categoryCount = useMemo(() => new Set(parsed.map((p) => p.category)).size, [parsed])

  if (!open) return null

  const handleClose = () => {
    onClose()
  }

  const submit = () => {
    if (parsed.length === 0 && initialItems.length > 0) {
      if (!confirm('当前内容为空，保存将清空整个词汇库，确定继续？')) return
    }
    onSave(parsed)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={handleClose}>
      <div
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 bg-clinic-700 px-4 py-3 text-white">
          <span className="font-semibold">添加词汇</span>
          <button onClick={handleClose} className="rounded p-1 hover:bg-clinic-600">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          <div className="rounded border border-slate-200 bg-slate-50 p-3 text-xs leading-6 text-slate-600">
            <p className="mb-1 font-medium text-slate-700">粘贴格式说明：</p>
            <p>一行没有 “-” 开头 → 大类（如 <code className="rounded bg-white px-1">颅脑</code>）；</p>
            <p>
              一行以 “-” 开头 → 该大类下的一条词汇，插入到"影像所见"；括号里的内容会额外插入到"诊断意见"。
            </p>
            <pre className="mt-2 whitespace-pre-wrap rounded bg-white p-2 text-slate-500">
{`颅脑
-筛窦粘膜增厚（筛窦炎）
-额骨变异`}
            </pre>
            {initialItems.length > 0 && (
              <p className="mt-2 font-medium text-amber-600">
                下方已预填现有词汇，可直接修改/删除某行后保存；保存时会以本次文本为准整体替换现有词汇库。
              </p>
            )}
          </div>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-600">粘贴词汇文本</span>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={10}
              placeholder="按上面的格式粘贴大类和词汇…"
              className="w-full resize-y rounded border border-slate-300 px-3 py-2 leading-7 outline-none focus:border-clinic-400"
            />
          </label>

          <div className="text-sm text-slate-600">
            解析到 <span className="font-semibold text-clinic-600">{categoryCount}</span> 个大类，
            <span className="font-semibold text-clinic-600"> {parsed.length}</span> 条词汇
          </div>

          {parsed.length > 0 && (
            <div className="max-h-52 overflow-y-auto rounded border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-100 text-slate-500">
                  <tr>
                    <th className="px-2 py-1">大类</th>
                    <th className="px-2 py-1">影像所见</th>
                    <th className="px-2 py-1">诊断意见</th>
                  </tr>
                </thead>
                <tbody>
                  {parsed.map((p, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="px-2 py-1 text-slate-500">{p.category}</td>
                      <td className="px-2 py-1 text-slate-700">{p.phrase}</td>
                      <td className="px-2 py-1 text-slate-500">{p.diagnosis || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
          <button onClick={handleClose} className="rounded-md border border-slate-300 px-4 py-2 text-sm text-slate-600 hover:bg-slate-100">
            取消
          </button>
          <button
            onClick={submit}
            className="flex items-center gap-1 rounded-md bg-clinic-600 px-4 py-2 text-sm font-medium text-white hover:bg-clinic-500"
          >
            <Save className="h-4 w-4" /> 保存词汇
          </button>
        </div>
      </div>
    </div>
  )
}
