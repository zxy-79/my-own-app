import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, CaretDown, CaretRight, Check, CheckSquare, Eye, FileText, FolderSimple, Image as ImageIcon, MagnifyingGlass, PencilSimple, Plus, Trash, X } from "@phosphor-icons/react";
import { api } from "../api";
import { useWorkspace } from "../WorkspaceContext";
import { classNames, formatDate } from "../utils";
import { ConfirmDialog, PageHeader } from "../components/ui";
import { useIsMobile } from "../useIsMobile";
import { renderMarkdown } from "../lib/markdown";
import { compressImageFile } from "../lib/imageCompress";
import type { CollectionName, Entity } from "../types";

const PRIORITIES = [
  { value: "high", label: "高" },
  { value: "medium", label: "普通" },
  { value: "low", label: "低" },
] as const;

const text = (value: unknown) => String(value ?? "");

/** 极简 Markdown 渲染：标题、列表、代码块、行内代码、加粗、链接。 */

type CreateTarget = { kind: "base" } | { kind: "group"; baseId: string } | { kind: "note"; baseId: string; groupId: string };

export function KnowledgePage() {
  const { data, run } = useWorkspace();
  const bases = data.knowledgeBases;
  const groups = data.knowledgeGroups;
  const notes = data.knowledgeNotes;

  const lastNoteId = text(data.settings.knowledgeLastNoteId);
  const isMobile = useIsMobile();
  const [treeOpen, setTreeOpen] = useState(true);
  const [noteId, setNoteId] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [expandedBases, setExpandedBases] = useState<string[]>([]);
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<CreateTarget | null>(null);
  const [createValue, setCreateValue] = useState("");
  const [renaming, setRenaming] = useState<{ collection: CollectionName; id: string; value: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ collection: CollectionName; id: string; name: string; blocked: boolean } | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState(false);
  const [previewHtml, setPreviewHtml] = useState("");
  const [uploading, setUploading] = useState(0);
  const [flashNoteId, setFlashNoteId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const contentRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // 只有刚新建的笔记直接进入编辑；点击/切换已有笔记默认显示预览。
  const openInEditRef = useRef(false);
  const [draft, setDraft] = useState<{ title: string; content: string; tags: string; priority: string } | null>(null);

  // 新建笔记后让它高亮一会儿，方便在列表里找到
  const flashNewNote = (id: string) => {
    setFlashNoteId(id);
    window.setTimeout(() => setFlashNoteId((current) => (current === id ? null : current)), 1600);
  };
  // 把图片地址插到光标位置；没有光标就追加到末尾
  const insertImageMarkdown = (url: string) => {
    setDraft((current) => {
      if (!current) return current;
      const textarea = contentRef.current;
      const start = textarea?.selectionStart ?? current.content.length;
      const end = textarea?.selectionEnd ?? current.content.length;
      const snippet = `\n![](${url})\n`;
      return { ...current, content: current.content.slice(0, start) + snippet + current.content.slice(end) };
    });
  };

  const uploadImages = async (files: File[]) => {
    const images = files.filter((file) => file.type.startsWith("image/"));
    if (!images.length) return;
    setUploading(images.length);
    try {
      for (const file of images) {
        const data = await compressImageFile(file);
        const { url } = await api.uploadImage(data);
        insertImageMarkdown(url);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "图片上传失败，请重试";
      window.dispatchEvent(new CustomEvent("muzi:error", { detail: message }));
    } finally {
      setUploading(0);
    }
  };
  // 预览时才渲染（含公式），公式渲染库会在这里按需加载
  useEffect(() => {
    if (!preview || !draft) return;
    let alive = true;
    void renderMarkdown(draft.content)
      .then((html) => { if (alive) setPreviewHtml(html); })
      .catch(() => { if (alive) setPreviewHtml(""); });
    return () => { alive = false; };
  }, [preview, draft]);

  const currentNote = notes.find((note) => note.id === noteId) ?? null;
  const currentGroupName = currentNote
    ? String(groups.find((group) => group.id === currentNote.group_id)?.name ?? "")
    : String(groups.find((group) => expandedGroups.includes(group.id))?.name ?? "");
  const keyword = query.trim().toLowerCase();

  const sortedBases = useMemo(
    () => [...bases].sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || text(a.name).localeCompare(text(b.name))),
    [bases],
  );

  const groupsOf = (baseId: string) => groups
    .filter((group) => group.base_id === baseId)
    .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || text(a.name).localeCompare(text(b.name)));

  const notesOf = (groupId: string) => notes
    .filter((note) => note.group_id === groupId)
    // 按创建时间排序：早建的在上面，新建的排到最下面
    .sort((a, b) => text(a.created_at).localeCompare(text(b.created_at)));

  const matches = (note: Entity) => !keyword || [note.title, note.content, note.tags].some((value) => text(value).toLowerCase().includes(keyword));

  const toggleBase = (id: string) => setExpandedBases((list) => list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);
  const toggleGroup = (id: string) => setExpandedGroups((list) => list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);

  // 重新打开时回到上次编辑的那篇笔记，并把它的父级展开
  useEffect(() => {
    if (restored) return;
    if (!bases.length && !notes.length) return;
    setRestored(true);
    if (!lastNoteId) return;
    const target = notes.find((note) => note.id === lastNoteId);
    if (!target) return;
    setNoteId(target.id);
    setExpandedBases((list) => list.includes(text(target.base_id)) ? list : [...list, text(target.base_id)]);
    setExpandedGroups((list) => list.includes(text(target.group_id)) ? list : [...list, text(target.group_id)]);
  }, [bases.length, notes, restored, lastNoteId]);

  useEffect(() => {
    if (!currentNote) { setDraft(null); return; }
    setDraft({ title: text(currentNote.title), content: text(currentNote.content), tags: text(currentNote.tags), priority: text(currentNote.priority || "medium") });
    const openInEdit = openInEditRef.current;
    openInEditRef.current = false;
    setPreview(!openInEdit);
  }, [currentNote?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveTimer = useRef<number | null>(null);
  const skipSave = useRef(true);
  useEffect(() => {
    if (!draft || !noteId) return;
    if (skipSave.current) { skipSave.current = false; return; }
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void run(() => api.update("knowledgeNotes", noteId, { ...draft }), { quiet: true }).catch(() => undefined);
    }, 800);
    return () => { if (saveTimer.current) window.clearTimeout(saveTimer.current); };
  }, [draft, noteId, run]);

  const submittingRef = useRef(false);
  const submitCreate = async () => {
    const name = createValue.trim();
    if (!name) { setCreating(null); setCreateValue(""); return; }
    if (!creating || submittingRef.current) return;
    submittingRef.current = true;
    try {
    const target = creating;
    setCreating(null);
    setCreateValue("");
    if (target.kind === "base") {
      const created = await run(() => api.create("knowledgeBases", { name, sort_order: bases.length }));
      setExpandedBases((list) => [...list, created.id]);
    }
    if (target.kind === "group") {
      const created = await run(() => api.create("knowledgeGroups", { base_id: target.baseId, name, sort_order: groupsOf(target.baseId).length }));
      setExpandedGroups((list) => [...list, created.id]);
    }
    if (target.kind === "note") {
      const created = await run(() => api.create("knowledgeNotes", { base_id: target.baseId, group_id: target.groupId, title: name, content: "", tags: "", priority: "medium", sort_order: notesOf(target.groupId).length }));
      openInEditRef.current = true;
      setNoteId(created.id);
      flashNewNote(created.id);
      void run(() => api.saveSettings({ knowledgeLastNoteId: created.id }), { quiet: true }).catch(() => undefined);
    }
    } finally {
      submittingRef.current = false;
    }
  };

  const askDelete = (collection: CollectionName, id: string, name: string) => {
    const blocked = collection === "knowledgeBases"
      ? groups.some((group) => group.base_id === id) || notes.some((note) => note.base_id === id)
      : collection === "knowledgeGroups"
        ? notes.some((note) => note.group_id === id)
        : false;
    setConfirmDelete({ collection, id, name, blocked });
  };

  const removeNode = async (collection: CollectionName, id: string) => {
    await run(() => api.remove(collection, id));
    if (collection === "knowledgeNotes") setNoteId(null);
    if (collection === "knowledgeGroups") setExpandedGroups((list) => list.filter((item) => item !== id));
    if (collection === "knowledgeBases") setExpandedBases((list) => list.filter((item) => item !== id));
  };

  const removeSelected = async () => {
    const ids = [...selected];
    setSelected([]);
    setSelecting(false);
    for (const id of ids) await run(() => api.remove("knowledgeNotes", id));
    if (ids.includes(String(noteId))) setNoteId(null);
  };

  const confirmRename = () => {
    if (!renaming) return;
    const { collection, id, value } = renaming;
    if (!value.trim()) return;
    setRenaming(null);
    void run(() => api.update(collection, id, collection === "knowledgeNotes" ? { title: value.trim() } : { name: value.trim() }));
  };

  const renderCreateInput = (target: CreateTarget, depth: number, placeholder: string) => (
    <div className="kb-create" style={{ paddingLeft: 10 + depth * 14 }} key={`create-${placeholder}`}>
      <input autoFocus value={createValue} placeholder={placeholder}
        onChange={(event) => setCreateValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") { setCreating(null); setCreateValue(""); }
          if (event.key === "Enter") void submitCreate();
        }}
        onBlur={() => { void submitCreate(); }}
        data-target={target.kind}
      />
      <button type="button" className="kb-create-save" title="保存" aria-label="保存" onMouseDown={(event) => event.preventDefault()} onClick={() => void submitCreate()}>
        <Check size={14} weight="bold" />
      </button>
    </div>
  );

  return (
    <div className="kb-page">
      <PageHeader eyebrow="随手记下的知识" title="知识库" description="库 → 分组 → 笔记，逐级展开；写下的内容自动保存，支持标签与优先级。"
        actions={<div className="kb-search"><MagnifyingGlass size={14} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜笔记标题、正文、标签" />{query ? <button type="button" aria-label="清空搜索" onClick={() => setQuery("")}><X size={12} /></button> : null}</div>}
      />

      {isMobile && !treeOpen ? (
        <button type="button" className="kb-collapsed-bar" onClick={() => setTreeOpen(true)}>
          <FolderSimple size={14} />
          <span>{currentGroupName || "知识库"}</span>
          <small>点这里切换</small>
          <CaretDown size={14} />
        </button>
      ) : null}
      <div className="kb-workspace" data-tree-open={treeOpen ? "true" : "false"}>
        <section className="kb-tree-panel">
          <header className="kb-tree-head">
            <span className="kb-tree-title"><BookOpen size={14} />知识库</span>
            <div className="kb-tree-actions">
              {notes.length ? <button type="button" title="多选删除" className={classNames(selecting && "is-on")} onClick={() => { setSelecting(!selecting); setSelected([]); }}><CheckSquare size={14} /></button> : null}
              <button type="button" title="新建知识库" onClick={() => { setCreating({ kind: "base" }); setCreateValue(""); }}><Plus size={14} /></button>
            </div>
          </header>

          {selecting ? (
            <div className="kb-select-bar">
              <span>已选 {selected.length} 篇</span>
              <button type="button" onClick={() => { setSelecting(false); setSelected([]); }}>取消</button>
              <button type="button" className="danger" disabled={!selected.length} onClick={() => void removeSelected()}>删除</button>
            </div>
          ) : null}

          <div className="kb-tree">
            {creating?.kind === "base" ? renderCreateInput(creating, 0, "知识库名称，如：木子项目") : null}

            {sortedBases.map((base) => {
              const baseGroups = groupsOf(base.id);
              const visibleGroups = keyword
                ? baseGroups.filter((group) => notesOf(group.id).some(matches))
                : baseGroups;
              const expanded = keyword ? visibleGroups.length > 0 : expandedBases.includes(base.id);
              const total = notes.filter((note) => note.base_id === base.id).length;
              if (keyword && !visibleGroups.length) return null;
              return (
                <div className="kb-node" key={base.id}>
                  <div className={classNames("kb-row", "kb-row-base", expanded && "is-open")}>
                    <button type="button" className="kb-caret" onClick={() => toggleBase(base.id)} aria-label={expanded ? "收起" : "展开"}>{expanded ? <CaretDown size={12} /> : <CaretRight size={12} />}</button>
                    <button type="button" className="kb-row-main" onClick={() => toggleBase(base.id)} onDoubleClick={() => setRenaming({ collection: "knowledgeBases", id: base.id, value: text(base.name) })}>
                      <span className="kb-row-name" title={text(base.name)}>{text(base.name)}</span>
                      <small>{baseGroups.length} 组 · {total} 篇</small>
                    </button>
                    <div className="kb-row-actions">
                      <button type="button" title="新建分组" onClick={() => { setExpandedBases((list) => list.includes(base.id) ? list : [...list, base.id]); setCreating({ kind: "group", baseId: base.id }); setCreateValue(""); }}><Plus size={12} /></button>
                      <button type="button" title="重命名" onClick={() => setRenaming({ collection: "knowledgeBases", id: base.id, value: text(base.name) })}><PencilSimple size={12} /></button>
                      <button type="button" title="删除" onClick={() => askDelete("knowledgeBases", base.id, text(base.name))}><Trash size={12} /></button>
                    </div>
                  </div>

                  {expanded ? (
                    <div className="kb-children">
                      {creating?.kind === "group" && creating.baseId === base.id ? renderCreateInput(creating, 1, "分组名称，如：Git 指令") : null}
                      {visibleGroups.length === 0 && !(creating?.kind === "group" && creating.baseId === base.id)
                        ? <p className="kb-hint" style={{ paddingLeft: 34 }}>还没有分组，点这一行右侧的 ＋</p>
                        : null}
                      {visibleGroups.map((group) => {
                        const groupNotes = notesOf(group.id).filter(matches);
                        const groupExpanded = keyword ? groupNotes.length > 0 : expandedGroups.includes(group.id);
                        return (
                          <div className="kb-node" key={group.id}>
                            <div className={classNames("kb-row", "kb-row-group", groupExpanded && "is-open")} style={{ paddingLeft: 18 }}>
                              <button type="button" className="kb-caret" onClick={() => toggleGroup(group.id)} aria-label={groupExpanded ? "收起" : "展开"}>{groupExpanded ? <CaretDown size={12} /> : <CaretRight size={12} />}</button>
                              <button type="button" className="kb-row-main" onClick={() => toggleGroup(group.id)} onDoubleClick={() => setRenaming({ collection: "knowledgeGroups", id: group.id, value: text(group.name) })}>
                                <FolderSimple size={12} />
                                <span className="kb-row-name" title={text(group.name)}>{text(group.name)}</span>
                                <small>{notesOf(group.id).length}</small>
                              </button>
                              <div className="kb-row-actions">
                                <button type="button" title="新建笔记" onClick={() => { setExpandedGroups((list) => list.includes(group.id) ? list : [...list, group.id]); setCreating({ kind: "note", baseId: base.id, groupId: group.id }); setCreateValue(""); }}><Plus size={12} /></button>
                                <button type="button" title="重命名" onClick={() => setRenaming({ collection: "knowledgeGroups", id: group.id, value: text(group.name) })}><PencilSimple size={12} /></button>
                                <button type="button" title="删除" onClick={() => askDelete("knowledgeGroups", group.id, text(group.name))}><Trash size={12} /></button>
                              </div>
                            </div>

                            {groupExpanded ? (
                              <div className="kb-children">
                                {creating?.kind === "note" && creating.groupId === group.id ? renderCreateInput(creating, 2, "笔记名称，如：撤销最近一次提交") : null}
                                {groupNotes.length === 0 && !(creating?.kind === "note" && creating.groupId === group.id)
                                  ? <p className="kb-hint" style={{ paddingLeft: 46 }}>还没有笔记，点分组右侧的 ＋</p>
                                  : null}
                                {groupNotes.map((note) => (
                                  <div className={classNames("kb-row", "kb-row-note", note.id === noteId && "is-active", note.id === flashNoteId && "is-new")} key={note.id} style={{ paddingLeft: 34 }}>
                                    {selecting ? <input type="checkbox" checked={selected.includes(note.id)} onChange={(event) => setSelected((list) => event.target.checked ? [...list, note.id] : list.filter((item) => item !== note.id))} /> : <FileText size={11} />}
                                    <button type="button" className="kb-row-main" onClick={() => { openInEditRef.current = false; setNoteId(note.id); if (isMobile) setTreeOpen(false); void run(() => api.saveSettings({ knowledgeLastNoteId: note.id }), { quiet: true }).catch(() => undefined); }} onDoubleClick={() => setRenaming({ collection: "knowledgeNotes", id: note.id, value: text(note.title) })}>
                                      <span className="kb-row-name" title={text(note.title)}>{text(note.title)}</span>
                                    </button>
                                    <div className="kb-row-actions">
                                      <button type="button" title="重命名" onClick={() => setRenaming({ collection: "knowledgeNotes", id: note.id, value: text(note.title) })}><PencilSimple size={12} /></button>
                                      <button type="button" title="删除" onClick={() => askDelete("knowledgeNotes", note.id, text(note.title))}><Trash size={12} /></button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}

            {!sortedBases.length && creating?.kind !== "base" ? (
              <p className="kb-hint">还没有知识库，点右上角 ＋ 建一个，比如「木子工作台项目」</p>
            ) : null}
            {keyword && !sortedBases.some((base) => groupsOf(base.id).some((group) => notesOf(group.id).some(matches))) ? (
              <p className="kb-hint">没有找到包含「{query.trim()}」的笔记</p>
            ) : null}
          </div>
        </section>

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
                  <button type="button" className="kb-image-button" title="插入图片（也可以直接粘贴或拖进来）" onClick={() => fileInputRef.current?.click()} disabled={uploading > 0}><ImageIcon size={13} />{uploading > 0 ? "上传中…" : "图片"}</button>
                  <button type="button" className={classNames("kb-preview-toggle", preview && "is-on")} onClick={() => setPreview(!preview)}><Eye size={13} />{preview ? "编辑" : "预览"}</button>
                  <button type="button" title="删除这篇" onClick={() => askDelete("knowledgeNotes", currentNote.id, draft.title)}><Trash size={13} /></button>
                </div>
              </header>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="kb-file-input"
                onChange={(event) => { void uploadImages([...(event.target.files ?? [])]); event.target.value = ""; }}
              />
              {preview
                ? <div
                    className="kb-preview"
                    onClick={(event) => {
                      const target = event.target as HTMLElement;
                      if (target.tagName === "IMG") setLightbox(target.getAttribute("src"));
                    }}
                    dangerouslySetInnerHTML={{ __html: previewHtml }}
                  />
                : <textarea
                    ref={contentRef}
                    className="kb-content"
                    value={draft.content}
                    onChange={(event) => setDraft({ ...draft, content: event.target.value })}
                    onPaste={(event) => {
                      const files = [...event.clipboardData.files];
                      if (!files.length) return;
                      event.preventDefault();
                      void uploadImages(files);
                    }}
                    onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
                    onDrop={(event) => {
                      const files = [...event.dataTransfer.files];
                      if (!files.length) return;
                      event.preventDefault();
                      void uploadImages(files);
                    }}
                    placeholder={"写点什么…\n支持 Markdown：# 标题、- 列表、`代码`、**加粗**\n图片：直接粘贴截图，或把图片文件拖进来"}
                  />}
              <footer className="kb-editor-foot">
                <span>创建于 {formatDate(text(currentNote.created_at))}</span>
                <span>更新于 {formatDate(text(currentNote.updated_at))}</span>
                <span className="kb-saved">自动保存</span>
              </footer>
              {lightbox ? (
                <div className="kb-lightbox" role="presentation" onClick={() => setLightbox(null)}>
                  <img src={lightbox} alt="图片预览" />
                  <button type="button" aria-label="关闭" onClick={() => setLightbox(null)}><X size={20} /></button>
                </div>
              ) : null}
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
              if (event.key === "Enter") confirmRename();
            }} />
            <div className="kb-rename-actions">
              <button type="button" onClick={() => setRenaming(null)}>取消</button>
              <button type="button" className="primary" onClick={confirmRename}>保存</button>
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
