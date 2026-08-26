import React from 'react'
import { X, Wand2, CheckCircle2, AlertTriangle, Send } from 'lucide-react'
import { STRICTNESS_LEVELS } from '../utils/textCheck.js'

function IssueList({ title, issues }) {
  return (
    <div>
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700">
        {title}
        <span className={`rounded px-1.5 py-0.5 text-xs ${issues.length ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
          {issues.length} 处
        </span>
      </div>
      {issues.length === 0 ? (
        <div className="flex items-center gap-1 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-600">
          <CheckCircle2 className="h-4 w-4" /> 未发现明显问题
        </div>
      ) : (
        <ul className="space-y-1">
          {issues.map((it, i) => (
            <li key={i} className="flex items-start gap-2 rounded border border-slate-100 bg-slate-50 px-3 py-1.5 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              <span className="text-slate-700">
                {it.message}
                <span className="ml-1 text-xs text-slate-400">（第 {it.index + 1} 字）</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default function CheckResultModal({
  open,
  onClose,
  describeIssues,
  diagnoseIssues,
  onApplyFix,
  strictLevel,
  showForcePush,
  onForcePush,
}) {
  if (!open) return null
  const total = describeIssues.length + diagnoseIssues.length
  const levelLabel = STRICTNESS_LEVELS.find((l) => l.level === strictLevel)?.label || '标准'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 bg-clinic-700 px-4 py-3 text-white">
          <span className="font-semibold">
            文本检查结果（共 {total} 处，严苛等级：{levelLabel}）
          </span>
          <button onClick={onClose} className="rounded p-1 hover:bg-clinic-600">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <IssueList title="影像所见 / 描述" issues={describeIssues} />
          <IssueList title="诊断意见" issues={diagnoseIssues} />
          <p className="text-xs text-slate-400">
            说明：检查基于本地规则（常见错别字词表 + 全角标点规范 + 明显语病：重复词/多余虚词/“约…左右”等），仅供参考，请人工确认后再修正；可在编辑区“查错”按钮旁的滑块调整严苛等级。
          </p>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
          <button onClick={onClose} className="rounded-md border border-slate-300 px-4 py-2 text-sm text-slate-600 hover:bg-slate-100">
            关闭
          </button>
          {showForcePush && (
            <button
              onClick={onForcePush}
              className="flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-700 hover:bg-amber-100"
            >
              <Send className="h-4 w-4" /> 仍然推送
            </button>
          )}
          <button
            onClick={onApplyFix}
            disabled={total === 0}
            className="flex items-center gap-1 rounded-md bg-clinic-600 px-4 py-2 text-sm font-medium text-white hover:bg-clinic-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Wand2 className="h-4 w-4" /> 一键修正全部
          </button>
        </div>
      </div>
    </div>
  )
}
