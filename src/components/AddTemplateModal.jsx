import React, { useEffect, useState } from 'react'
import { X, Save, ClipboardPaste } from 'lucide-react'

export default function AddTemplateModal({ open, onClose, onSave, initial, categories = [], currentReport }) {
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('')
  const [keyword, setKeyword] = useState('')
  const [describe, setDescribe] = useState('')
  const [diagnose, setDiagnose] = useState('')

  useEffect(() => {
    if (open) {
      setTitle(initial?.title || '')
      setCategory(initial?.category || '')
      setKeyword(initial?.keyword || '')
      setDescribe(initial?.sections?.DESCRIBE || '')
      setDiagnose(initial?.sections?.DIAGNOSE || '')
    }
  }, [open, initial])

  if (!open) return null

  const submit = () => {
    if (!title.trim()) {
      alert('请填写模板名称')
      return
    }
    onSave({
      id: initial?.id,
      title: title.trim(),
      category: category.trim(),
      keyword: keyword.trim(),
      describe,
      diagnose,
    })
  }

  // 强制以纯文本方式粘贴：剪贴板里若混有图片/富文本（如从PACS截图工具或Word复制的内容），
  // Chromium 在已禁用GPU加速的情况下处理这类富粘贴偶发会导致渲染进程崩溃（表现为闪退）。
  // 这里拦截默认粘贴，改为手动读取纯文本并插入，从根源上避免触发该路径。
  const handlePlainPaste = (setter) => (e) => {
    e.preventDefault()
    const text = e.clipboardData?.getData('text/plain') ?? ''
    const el = e.target
    const start = el.selectionStart ?? el.value.length
    const end = el.selectionEnd ?? el.value.length
    const next = el.value.slice(0, start) + text + el.value.slice(end)
    setter(next)
    requestAnimationFrame(() => {
      const pos = start + text.length
      el.setSelectionRange(pos, pos)
    })
  }

  const hasCurrentReport = Boolean((currentReport?.describe || '').trim() || (currentReport?.diagnose || '').trim())

  const pasteFromCurrentReport = () => {
    setDescribe(currentReport?.describe || '')
    setDiagnose(currentReport?.diagnose || '')
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 bg-clinic-700 px-4 py-3 text-white">
          <span className="font-semibold">{initial?.id ? '编辑模板' : '添加模板'}</span>
          <button onClick={onClose} className="rounded p-1 hover:bg-clinic-600">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="text-sm">
              <span className="mb-1 block font-medium text-slate-600">模板名称 *</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onPaste={handlePlainPaste(setTitle)}
                placeholder="如 肝囊肿"
                className="w-full rounded border border-slate-300 px-3 py-2 outline-none focus:border-clinic-400"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium text-slate-600">所属分类（可用 / 分多级，留空则放在“我的模板”）</span>
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                onPaste={handlePlainPaste(setCategory)}
                placeholder="如 胸部 或 胸部/CT"
                className="w-full rounded border border-slate-300 px-3 py-2 outline-none focus:border-clinic-400"
              />
              {categories.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {categories.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCategory(c)}
                      className="rounded border border-slate-200 px-1.5 py-0.5 text-xs text-slate-500 hover:border-clinic-400 hover:text-clinic-600"
                    >
                      {c}
                    </button>
                  ))}
                </div>
              )}
            </label>
            <label className="text-sm md:col-span-2">
              <span className="mb-1 block font-medium text-slate-600">关键词（调用时可搜索，多个用空格/逗号分隔）</span>
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onPaste={handlePlainPaste(setKeyword)}
                placeholder="如 囊肿 肝 低密度"
                className="w-full rounded border border-slate-300 px-3 py-2 outline-none focus:border-clinic-400"
              />
            </label>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-600">影像所见 / 诊断意见</span>
            <button
              type="button"
              onClick={pasteFromCurrentReport}
              disabled={!hasCurrentReport}
              title={hasCurrentReport ? '把当前报告编辑区的描述和诊断一键粘贴到这里' : '当前报告编辑区暂无内容'}
              className="flex items-center gap-1 rounded border border-clinic-300 px-2 py-1 text-xs text-clinic-600 hover:bg-clinic-50 disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-400 disabled:hover:bg-transparent"
            >
              <ClipboardPaste className="h-3.5 w-3.5" /> 从当前报告一键粘贴
            </button>
          </div>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-600">影像所见 / 描述</span>
            <textarea
              value={describe}
              onChange={(e) => setDescribe(e.target.value)}
              onPaste={handlePlainPaste(setDescribe)}
              rows={7}
              placeholder="输入该模板的影像所见…"
              className="w-full resize-y rounded border border-slate-300 px-3 py-2 leading-7 outline-none focus:border-clinic-400"
            />
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-600">诊断意见</span>
            <textarea
              value={diagnose}
              onChange={(e) => setDiagnose(e.target.value)}
              onPaste={handlePlainPaste(setDiagnose)}
              rows={4}
              placeholder="输入该模板的诊断意见…"
              className="w-full resize-y rounded border border-slate-300 px-3 py-2 leading-7 outline-none focus:border-clinic-400"
            />
          </label>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
          <button onClick={onClose} className="rounded-md border border-slate-300 px-4 py-2 text-sm text-slate-600 hover:bg-slate-100">
            取消
          </button>
          <button
            onClick={submit}
            className="flex items-center gap-1 rounded-md bg-clinic-600 px-4 py-2 text-sm font-medium text-white hover:bg-clinic-500"
          >
            <Save className="h-4 w-4" /> 保存模板
          </button>
        </div>
      </div>
    </div>
  )
}
