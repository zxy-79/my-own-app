import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, CaretRight, CheckSquare, Eye, FolderSimple, MagnifyingGlass, PencilSimple, Plus, Trash, X } from "@phosphor-icons/react";
import { api } from "../api";
import type { CollectionName } from "../types";
import { useWorkspace } from "../WorkspaceContext";
import { classNames, formatDate } from "../utils";
import { ConfirmDialog, PageHeader } from "../components/ui";

const PRIORITIES = [
  { value: "high", label: "高" },
  { value: "medium", label: "普通" },
  { value: "low", label: "低" },
] as const;

const priorityRank = (value: string) => (value === "high" ? 0 : value === "low" ? 2 : 1);
const stamp = () => new Date().toISOString();

/** 极简 Markdown 渲染：标题、列表、代码块、行内代码、加粗。够用即可。 */
function renderMarkdown(source: string): string {
  const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const blocks = escape(source).split(/```/);
  return blocks.map((block, index) => {
    if (index % 2 === 1) return `<pre class="kb-code"><code>${block.replace(/^\n/, "")}</code></pre>`;
    return block.split(/\n{2,}/).map((paragraph) => {
      const lines = paragraph.split("\n").filter((line) => line.trim().length > 0);
      if (!lines.length) return "";
      if (lines.every((line) => /^[-*]\s+/.test(line))) {
        return `<ul>${lines.map((line) => `<li>${inline(line.replace(/^[-*]\s+/, ""))}</li>`).join("")}</ul>`;
      }
      const heading = lines[0].match(/^(#{1,3})\s+(.*)$/);
      if (heading && lines.length === 1) {
        const level = heading[1].length;
        return `<h${level + 1}>${inline(heading[2])}</h${level + 1}>`;
      }
      return `<p>${lines.map(inline).join("<br/>")}</p>`;
    }).join("");
  }).join("");
}

function inline(text: string): string {
  return text
    .replace(/`([^`]+)`/g, '<code class="kb-inline-code">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
}

export function KnowledgePage() {
  const { data, run } = useWorkspace();
  const bases = data.knowledgeBases;
  const groups = data.knowledgeGroups;
  const notes = data.knowledgeNotes;

  const [baseId, setBaseId] = useState<string | null>(null);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [noteId, setNoteId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<string | null>(null);
  const [createValue, setCreateValue] = useState("");
  const [renaming, setRenaming] = useState<{ collection: CollectionName; id: string; value: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ collection: CollectionName; id: string; name: string; blocked: boolean } | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState(false);
  const [draft, setDraft] = useState<{ title: string; content: string; tags: string; priority: string } | null>(null);

  const currentNote = notes.find((note) => note.id === noteId) ?? null;
  const hideGroups = !baseId;
  const hideNotes = !groupId;

  const baseGroups = useMemo(
    () => groups.filter((group) => group.base_id === baseId).sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || String(a.name).localeCompare(String(b.name))),
    [groups, baseId],
  );

  const groupNotes = useMemo(() => {
    const scoped = notes.filter((note) => (groupId ? note.group_id === groupId : false));
    const keyword = query.trim().toLowerCase();
    const filtered = keyword
      ? scoped.filter((note) => [note.title, note.content, note.tags].some((value) => String(value ?? "").toLowerCase().includes(keyword)))
      : scoped;
    return [...filtered].sort((a, b) => priorityRank(String(a.priority ?? "medium")) - priorityRank(String(b.priority ?? "medium")) || String(a.title).localeCompare(String(b.title)));
  }, [notes, groupId, query]);

  // 选中笔记时把内容装进编辑区
  useEffect(() => {
    if (!currentNote) { setDraft(null); return; }
    setDraft({ title: String(currentNote.title ?? ""), content: String(currentNote.content ?? ""), tags: String(currentNote.tags ?? ""), priority: String(currentNote.priority ?? "medium") });
    setPreview(false);
  }, [currentNote?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 自动保存：停手 800ms 落库
  const saveTimer = useRef<number | null>(null);
  const skipSave = useRef(true);
  useEffect(() => {
    if (!draft || !noteId) return;
    if (skipSave.current) { skipSave.current = false; return; }
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void run(() => api.update("knowledgeNotes", noteId, { ...draft }));
    }, 800);
    return () => { if (saveTimer.current) window.clearTimeout(saveTimer.current); };
  }, [draft, noteId, run]);

  const createNode = async (collection: "knowledgeBases" | "knowledgeGroups" | "knowledgeNotes", values: Record<string, unknown>) => {
    const created = await run(() => api.create(collection, { ...values, created_at: stamp() }));
    if (collection === "knowledgeBases") { setBaseId(created.id); setGroupId(null); setNoteId(null); }
    if (collection === "knowledgeGroups") { setGroupId(created.id); setNoteId(null); }
    if (collection === "knowledgeNotes") { setNoteId(created.id); }
    return created;
  };

  const removeNode = async (collection: CollectionName, id: string) => {
    await run(() => api.remove(collection, id));
    if (collection === "knowledgeBases") { setBaseId(null); setGroupId(null); setNoteId(null); }
    if (collection === "knowledgeGroups") { setGroupId(null); setNoteId(null); }
    if (collection === "knowledgeNotes") { setNoteId(null); setSelected((list) => list.filter((item) => item !== id)); }
  };

  const askDelete = (collection: CollectionName, id: string, name: string) => {
    const blocked = collection === "knowledgeBases"
      ? groups.some((group) => group.base_id === id) || notes.some((note) => note.base_id === id)
      : collection === "knowledgeGroups"
        ? notes.some((note) => note.group_id === id)
        : false;
    setConfirmDelete({ collection, id, name, blocked });
  };

  const removeSelected = async () => {
    const ids = [...selected];
    setSelected([]);
    setSelecting(false);
    for (const id of ids) await run(() => api.remove("knowledgeNotes", id));
  };

  const columns = [
    {
      key: "bases",
      title: "知识库",
      icon: <BookOpen size={14} />,
      visible: true,
      items: bases.map((base) => ({ id: base.id, name: String(base.name), sub: `${groups.filter((group) => group.base_id === base.id).length} 组` })),
      activeId: baseId,
      onSelect: (id: string) => { setBaseId(id); setGroupId(null); setNoteId(null); },
      onCollapse: () => undefined,
      create: (name: string) => createNode("knowledgeBases", { name, sort_order: bases.length }),
      emptyHint: "还没有知识库，点右上角新建",
    },
    {
      key: "groups",
      title: "分组",
      icon: <FolderSimple size={14} />,
      visible: !hideGroups,
      items: baseGroups.map((group) => ({ id: group.id, name: String(group.name), sub: `${notes.filter((note) => note.group_id === group.id).length} 篇` })),
      activeId: groupId,
      onSelect: (id: string) => { setGroupId(id); setNoteId(null); },
      onCollapse: () => { setGroupId(null); setNoteId(null); },
      create: (name: string) => createNode("knowledgeGroups", { base_id: baseId, name, sort_order: baseGroups.length }),
      emptyHint: "这个库还没有分组，点右上角新建",
    },
    {
      key: "notes",
      title: "笔记",
      icon: <PencilSimple size={14} />,
      visible: !hideNotes,
      items: groupNotes.map((note) => ({ id: note.id, name: String(note.title), sub: String(note.tags || "").trim() })),
      activeId: noteId,
      onSelect: (id: string) => setNoteId(id),
      onCollapse: () => { setNoteId(null); },
      create: (name: string) => createNode("knowledgeNotes", { base_id: baseId, group_id: groupId, title: name, content: "", tags: "", priority: "medium", sort_order: groupNotes.length }),
      emptyHint: "这个分组还没有笔记，点右上角新建",
    },
  ].filter((column) => column.visible);

  return (
    <div className="kb-page">
      <PageHeader eyebrow="随手记下的知识" title="知识库" description="按库、分组整理知识点；写下的内容自动保存，支持标签与优先级。"
        actions={<div className="kb-search"><MagnifyingGlass size={14} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜笔记标题、正文、标签" />{query ? <button type="button" aria-label="清空搜索" onClick={() => setQuery("")}><X size={12} /></button> : null}</div>}
      />

      <div className="kb-workspace">
        {columns.map((column) => (
          <section className="kb-column" key={column.key}>
            <header className="kb-column-head">
              <span className="kb-column-title">{column.icon}{column.title}</span>
              <div className="kb-column-actions">
                {column.key !== "bases" && column.activeId ? <button type="button" title="收起这一栏" onClick={column.onCollapse}><CaretRight size={14} /></button> : null}
                <button type="button" title={`新建${column.title}`} onClick={() => { setCreating(column.key); setCreateValue(""); }}><Plus size={14} /></button>
              </div>
            </header>
            <div className="kb-column-body">
              {creating === column.key ? (
                <form className="kb-create" onSubmit={(event) => { event.preventDefault(); const name = createValue.trim(); if (!name) return; setCreating(null); void column.create(name); }}>
                  <input autoFocus value={createValue} placeholder={`新建${column.title}名称`} onChange={(event) => setCreateValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setCreating(null); }} />
                </form>
              ) : null}
              {column.items.length ? column.items.map((item) => (
                <div className={classNames("kb-item", column.activeId === item.id && "is-active")} key={item.id}>
                  <button type="button" className="kb-item-main" onClick={() => column.onSelect(item.id)} onDoubleClick={() => setRenaming({ collection: column.key === "bases" ? "knowledgeBases" : column.key === "groups" ? "knowledgeGroups" : "knowledgeNotes", id: item.id, value: item.name })}>
                    {column.key === "notes" && selecting ? (
                      <input type="checkbox" checked={selected.includes(item.id)} onChange={(event) => setSelected((list) => event.target.checked ? [...list, item.id] : list.filter((id) => id !== item.id))} onClick={(event) => event.stopPropagation()} />
                    ) : null}
                    <span className="kb-item-name">{item.name}</span>
                    {item.sub ? <small>{item.sub}</small> : null}
                  </button>
                  <div className="kb-item-actions">
                    <button type="button" title="重命名" onClick={() => setRenaming({ collection: column.key === "bases" ? "knowledgeBases" : column.key === "groups" ? "knowledgeGroups" : "knowledgeNotes", id: item.id, value: item.name })}><PencilSimple size={12} /></button>
                    <button type="button" title="删除" onClick={() => askDelete(column.key === "bases" ? "knowledgeBases" : column.key === "groups" ? "knowledgeGroups" : "knowledgeNotes", item.id, item.name)}><Trash size={12} /></button>
                  </div>
                </div>
              )) : <p className="kb-empty">{column.emptyHint}</p>}
            </div>
            {column.key === "notes" && groupNotes.length ? (
              <footer className="kb-column-foot">
                {selecting ? (
                  <>
                    <button type="button" onClick={() => { setSelecting(false); setSelected([]); }}>退出多选</button>
                    <button type="button" className="danger" disabled={!selected.length} onClick={() => void removeSelected()}>删除 {selected.length} 篇</button>
                  </>
                ) : <button type="button" onClick={() => setSelecting(true)}><CheckSquare size={13} />多选删除</button>}
              </footer>
            ) : null}
          </section>
        ))}

        <section className={classNames("kb-editor", !currentNote && "is-idle")}>
          {currentNote && draft ? (
            <>
              <header className="kb-editor-head">
                <input className="kb-title" value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="知识点名称" />
                <div className="kb-editor-meta">
                  <select value={draft.priority} onChange={(event) => setDraft({ ...draft, priority: event.target.value })}>
                    {PRIORITIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                  <input className="kb-tags" value={draft.tags} onChange={(event) => setDraft({ ...draft, tags: event.target.value })} placeholder="标签，用逗号分隔" />
                  <button type="button" className={classNames("kb-preview-toggle", preview && "is-on")} onClick={() => setPreview(!preview)}><Eye size={13} />{preview ? "编辑" : "预览"}</button>
                  <button type="button" title="删除这篇" onClick={() => askDelete("knowledgeNotes", currentNote.id, draft.title)}><Trash size={13} /></button>
                </div>
              </header>
              {preview
                ? <div className="kb-preview" dangerouslySetInnerHTML={{ __html: renderMarkdown(draft.content) }} />
                : <textarea className="kb-content" value={draft.content} onChange={(event) => setDraft({ ...draft, content: event.target.value })} placeholder={"写点什么…\n支持 Markdown：# 标题、- 列表、`代码`、**加粗**"} />}
              <footer className="kb-editor-foot">
                <span>创建于 {formatDate(String(currentNote.created_at ?? ""))}</span>
                <span>更新于 {formatDate(String(currentNote.updated_at ?? ""))}</span>
                <span className="kb-saved">自动保存</span>
              </footer>
            </>
          ) : (
            <div className="kb-idle-hint">
              <BookOpen size={22} />
              <p>{bases.length ? "从左边选一条笔记，或新建一篇" : "先建一个知识库，比如「木子项目」"}</p>
            </div>
          )}
        </section>
      </div>

      {renaming ? (
        <div className="kb-rename-mask" onClick={() => setRenaming(null)}>
          <div className="kb-rename" onClick={(event) => event.stopPropagation()}>
            <input autoFocus value={renaming.value} onChange={(event) => setRenaming({ ...renaming, value: event.target.value })} onKeyDown={(event) => {
              if (event.key === "Escape") setRenaming(null);
              if (event.key === "Enter" && renaming.value.trim()) {
                const { collection, id, value } = renaming;
                setRenaming(null);
                void run(() => api.update(collection, id, collection === "knowledgeNotes" ? { title: value.trim() } : { name: value.trim() }));
              }
            }} />
            <div className="kb-rename-actions">
              <button type="button" onClick={() => setRenaming(null)}>取消</button>
              <button type="button" className="primary" onClick={() => {
                if (!renaming.value.trim()) return;
                const { collection, id, value } = renaming;
                setRenaming(null);
                void run(() => api.update(collection, id, collection === "knowledgeNotes" ? { title: value.trim() } : { name: value.trim() }));
              }}>保存</button>
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title={confirmDelete?.blocked ? "先清空再删" : `删除「${confirmDelete?.name ?? ""}」？`}
        description={confirmDelete?.blocked ? "这一层里还有内容，先把它里面的东西删掉再删这一层。" : "会移到回收站，之后可以在数据与设置里恢复。"}
        confirmLabel={confirmDelete?.blocked ? "知道了" : "删除"}
        danger={!confirmDelete?.blocked}
        onConfirm={async () => {
          if (!confirmDelete) return;
          const target = confirmDelete;
          setConfirmDelete(null);
          if (!target.blocked) await removeNode(target.collection, target.id);
        }}
        onClose={() => setConfirmDelete(null)}
      />
    </div>
  );
}
