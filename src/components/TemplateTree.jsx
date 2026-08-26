import React, { useMemo, useState } from 'react'
import { ChevronRight, ChevronDown, FolderClosed, FolderOpen, FileText, Star, Search, Trash2, Pencil } from 'lucide-react'

// 过滤树：保留匹配节点及其祖先。匹配名称 + 关键词（searchText）。
function filterTree(nodes, keyword) {
  if (!keyword) return nodes
  const kw = keyword.toLowerCase()
  const result = []
  for (const node of nodes) {
    const filteredChildren = filterTree(node.children, keyword)
    const haystack = (node.searchText || node.title).toLowerCase()
    const selfMatch = haystack.includes(kw)
    if (selfMatch || filteredChildren.length > 0) {
      result.push({ ...node, children: filteredChildren, _forceOpen: filteredChildren.length > 0 })
    }
  }
  return result
}

function TreeNode({ node, level, selectedId, onSelect, expandedMap, toggle, forceOpen, onEdit, onDelete, onMove }) {
  // 用数据里确定的 isTemplate 标识来判断文件夹/叶子，而不是简单看 children.length：
  // 否则一个还没放模板的空分类（如刚创建的 DR/MR）会被误当成叶子模板，
  // 一点击就把当前报告内容清空。
  const isFolder = node.isTemplate === false
  const isOpen = forceOpen || expandedMap[node.id] || false
  const isLeaf = !isFolder
  const isSelected = selectedId === node.id
  const [dragOver, setDragOver] = useState(false)

  // 仅自定义模板支持拖拽移动到另一个自定义分类文件夹
  const draggable = Boolean(onMove && node.custom && isLeaf)
  const canDrop = Boolean(onMove && node.custom && isFolder)

  return (
    <div>
      <div
        draggable={draggable}
        onDragStart={(e) => {
          if (!draggable) return
          e.dataTransfer.setData('text/plain', node.id)
          e.dataTransfer.effectAllowed = 'move'
        }}
        onDragOver={(e) => {
          if (!canDrop) return
          e.preventDefault()
        }}
        onDragEnter={(e) => {
          if (!canDrop) return
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => canDrop && setDragOver(false)}
        onDrop={(e) => {
          if (!canDrop) return
          e.preventDefault()
          setDragOver(false)
          const templateId = e.dataTransfer.getData('text/plain')
          if (templateId) onMove(templateId, node.categoryPath ?? '')
        }}
        className={`group flex items-center gap-1 cursor-pointer select-none rounded-md pr-2 py-[3px] text-sm transition-colors ${
          isSelected ? 'bg-clinic-600 text-white' : dragOver ? 'bg-clinic-100 ring-1 ring-clinic-400' : 'hover:bg-clinic-50 text-slate-700'
        }`}
        style={{ paddingLeft: level * 14 + 6 }}
        onClick={() => (isFolder ? toggle(node.id) : onSelect(node))}
      >
        {isFolder ? (
          isOpen ? (
            <ChevronDown className="h-4 w-4 shrink-0 opacity-70" />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 opacity-70" />
          )
        ) : (
          <span className="w-4 shrink-0" />
        )}

        {isFolder ? (
          isOpen ? (
            <FolderOpen className={`h-4 w-4 shrink-0 ${isSelected ? 'text-white' : 'text-amber-500'}`} />
          ) : (
            <FolderClosed className={`h-4 w-4 shrink-0 ${isSelected ? 'text-white' : 'text-amber-500'}`} />
          )
        ) : (
          <FileText className={`h-4 w-4 shrink-0 ${isSelected ? 'text-white' : 'text-clinic-500'}`} />
        )}

        <span className="truncate flex-1">{node.title}</span>
        {node.frequentUse && isLeaf && (
          <Star className={`h-3.5 w-3.5 shrink-0 ${isSelected ? 'text-amber-200' : 'text-amber-400'}`} fill="currentColor" />
        )}
        {node.custom && isLeaf && (onEdit || onDelete) && (
          <span className="hidden shrink-0 items-center gap-1 group-hover:flex">
            {onEdit && (
              <button
                title="编辑"
                onClick={(e) => {
                  e.stopPropagation()
                  onEdit(node)
                }}
                className={`rounded p-0.5 ${isSelected ? 'hover:bg-clinic-500' : 'hover:bg-clinic-100'}`}
              >
                <Pencil className={`h-3.5 w-3.5 ${isSelected ? 'text-white' : 'text-slate-500'}`} />
              </button>
            )}
            {onDelete && (
              <button
                title="删除"
                onClick={(e) => {
                  e.stopPropagation()
                  onDelete(node)
                }}
                className={`rounded p-0.5 ${isSelected ? 'hover:bg-clinic-500' : 'hover:bg-red-100'}`}
              >
                <Trash2 className={`h-3.5 w-3.5 ${isSelected ? 'text-white' : 'text-red-500'}`} />
              </button>
            )}
          </span>
        )}
      </div>

      {isFolder && isOpen && (
        <div>
          {node.children.map((child) => (
            <TreeNode
              key={child.id}
              node={child}
              level={level + 1}
              selectedId={selectedId}
              onSelect={onSelect}
              expandedMap={expandedMap}
              toggle={toggle}
              forceOpen={child._forceOpen}
              onEdit={onEdit}
              onDelete={onDelete}
              onMove={onMove}
            />
          ))}
        </div>
      )}
    </div>
  )
}

export default function TemplateTree({
  nodes,
  selectedId,
  onSelect,
  loading,
  onEdit,
  onDelete,
  onMove,
  title = '报告模板',
  searchPlaceholder = '搜索模板…',
  loadingText = '正在加载模板…',
  emptyText = '未找到匹配模板',
  headerActions = null,
}) {
  const [keyword, setKeyword] = useState('')
  const [expandedMap, setExpandedMap] = useState({})

  const toggle = (id) => setExpandedMap((m) => ({ ...m, [id]: !m[id] }))

  const filtered = useMemo(() => filterTree(nodes, keyword.trim()), [nodes, keyword])

  return (
    <div className="flex h-full flex-col bg-white border-r border-slate-200">
      <div className="px-3 py-2 border-b border-slate-200">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-500 tracking-wide">{title}</span>
          {headerActions}
        </div>
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={searchPlaceholder}
            className="w-full rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2 text-sm outline-none focus:border-clinic-400 focus:bg-white"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto py-2">
        {loading ? (
          <div className="px-4 py-6 text-sm text-slate-400">{loadingText}</div>
        ) : filtered.length === 0 ? (
          <div className="px-4 py-6 text-sm text-slate-400">{emptyText}</div>
        ) : (
          filtered.map((node) => (
            <TreeNode
              key={node.id}
              node={node}
              level={0}
              selectedId={selectedId}
              onSelect={onSelect}
              expandedMap={expandedMap}
              toggle={toggle}
              forceOpen={node._forceOpen}
              onEdit={onEdit}
              onDelete={onDelete}
              onMove={onMove}
            />
          ))
        )}
      </div>
    </div>
  )
}
