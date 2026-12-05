import { startTransition, useMemo, useRef, useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { DndContext, PointerSensor, closestCenter, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { PencilSimple, Plus, X } from "@phosphor-icons/react";
import { api } from "../api";
import { useWorkspace } from "../WorkspaceContext";
import { classNames } from "../utils";
import { preloadRoute } from "../preloadRoutes";
import { Button, ConfirmDialog, Modal } from "./ui";
import { ModuleArtwork, type ModuleArtworkName } from "./ModuleArtwork";

export type SidebarLink = { to: string; label: string; module: ModuleArtworkName; tone: string };
export type SidebarGroup = { id: string; label: string; links: string[] };

const LINK_META: Record<string, SidebarLink> = {
  "/": { to: "/", label: "首页总览", module: "dashboard", tone: "sky" },
  "/today": { to: "/today", label: "今日计划", module: "today", tone: "cyan" },
  "/dayflow": { to: "/dayflow", label: "今日进程", module: "dayflow", tone: "amber" },
  "/study": { to: "/study", label: "学习记录", module: "study", tone: "violet" },
  "/knowledge": { to: "/knowledge", label: "知识库", module: "knowledge", tone: "teal" },
  "/applications": { to: "/applications", label: "求职投递", module: "applications", tone: "rose" },
  "/media": { to: "/media", label: "自媒体", module: "media", tone: "coral" },
  "/development": { to: "/development", label: "开发工作", module: "development", tone: "teal" },
  "/consulting": { to: "/consulting", label: "咨询工作", module: "consulting", tone: "amber" },
  "/fitness": { to: "/fitness", label: "健身计划", module: "fitness", tone: "sage" },
  "/diet": { to: "/diet", label: "饮食计划", module: "diet", tone: "apricot" },
  "/entertainment": { to: "/entertainment", label: "游戏娱乐", module: "entertainment", tone: "indigo" },
  "/settings": { to: "/settings", label: "数据与设置", module: "settings", tone: "graphite" },
};

export const DEFAULT_SIDEBAR: SidebarGroup[] = [
  { id: "g-daily", label: "日常", links: ["/", "/today", "/dayflow", "/study", "/knowledge"] },
  { id: "g-work", label: "工作", links: ["/applications", "/media", "/development", "/consulting"] },
  { id: "g-life", label: "生活", links: ["/fitness", "/diet", "/entertainment"] },
  { id: "g-system", label: "系统", links: ["/settings"] },
];

const KNOWN_ROUTES = new Set(Object.keys(LINK_META));

const defaultGroupFor = (route: string) =>
  DEFAULT_SIDEBAR.find((group) => group.links.includes(route))?.id ?? DEFAULT_SIDEBAR[DEFAULT_SIDEBAR.length - 1].id;

/** 存储里的配置可能缺新模块、也可能被手动改坏：这里补齐并丢弃无法识别的路由。 */
export function normalizeSidebar(raw: unknown): SidebarGroup[] {
  // 兼容两种存法：直接存数组，或存成 { groups: [...] }。
  const candidate = Array.isArray(raw) ? raw : (raw as any)?.groups;
  const stored = Array.isArray(candidate) ? candidate as SidebarGroup[] : [];
  const groups: SidebarGroup[] = stored
    .filter((group) => group && typeof group.id === "string" && typeof group.label === "string" && Array.isArray(group.links))
    .map((group) => ({ id: group.id, label: group.label, links: group.links.filter((link) => KNOWN_ROUTES.has(link)) }));
  const base = groups.length ? groups : DEFAULT_SIDEBAR.map((group) => ({ ...group, links: [...group.links] }));
  const seen = new Set(base.flatMap((group) => group.links));
  for (const route of Object.keys(LINK_META)) {
    if (seen.has(route)) continue;
    const fallback = base.find((group) => group.id === defaultGroupFor(route)) ?? base[base.length - 1];
    fallback?.links.push(route);
  }
  return base;
}

function NavItem({ link, appearance, dragging, active }: { link: SidebarLink; appearance: string; dragging: boolean; active: boolean }) {
  const { listeners, setNodeRef, transform } = useDraggable({ id: link.to });
  const { setNodeRef: setDropRef, isOver } = useDroppable({ id: `slot:${link.to}` });
  const navigate = useNavigate();
  const style = transform ? { transform: `translate3d(0, ${transform.y}px, 0)`, zIndex: 40 } : undefined;
  // 手机上拖拽手势会吞掉第一次点击：改用「按下→抬起且没移动」直接跳转
  const press = useRef<{ x: number; y: number } | null>(null);
  const handleDown = (event: React.PointerEvent) => { press.current = { x: event.clientX, y: event.clientY }; };
  const handleUp = (event: React.PointerEvent) => {
    const start = press.current;
    press.current = null;
    if (!start) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) return;
    if (window.location.pathname === link.to) return;
    // 用 transition 跳转：新页面没准备好时，旧页面保持不动，不会白屏/闪一下
    startTransition(() => navigate(link.to));
  };
  return (
    <div
      ref={(node) => { setNodeRef(node); setDropRef(node); }}
      style={style}
      className={classNames("nav-item", dragging && "is-dragging", isOver && !dragging && active && "is-drop-slot")}
      onPointerEnter={() => preloadRoute(link.to)}
      onTouchStart={() => preloadRoute(link.to)}
      {...listeners}
      onPointerDown={(event) => { handleDown(event); listeners?.onPointerDown?.(event); }}
      onPointerUp={handleUp}
    >
      <NavLink to={link.to} end={link.to === "/"} data-tone={link.tone} className={({ isActive }) => classNames("nav-link", isActive && "active")} title={`${link.label}（可拖到其他分组）`} draggable={false}>
        {appearance === "neo" ? <span className="neo-nav-emblem" data-module={link.module} aria-hidden="true" /> : <ModuleArtwork module={link.module} />}
        <span>{link.label}</span>
      </NavLink>
    </div>
  );
}

function SidebarGroupView({ group, appearance, activeRoute, onRename, onDelete }: {
  group: SidebarGroup;
  appearance: string;
  activeRoute: string | null;
  onRename: () => void;
  onDelete: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `group:${group.id}` });
  return (
    <div ref={setNodeRef} className={classNames("nav-group", isOver && activeRoute && "is-drop-target", activeRoute && "is-sorting")}>
      <div className="nav-label-row">
        <span className="nav-label">{group.label}</span>
        <span className="nav-group-tools">
          <button type="button" title="重命名分组" aria-label={`重命名分组 ${group.label}`} onClick={onRename}><PencilSimple size={12} /></button>
          <button type="button" title="删除分组" aria-label={`删除分组 ${group.label}`} onClick={onDelete}><X size={12} /></button>
        </span>
      </div>
      {group.links.map((route) => {
        const link = LINK_META[route];
        if (!link) return null;
        return <NavItem key={route} link={link} appearance={appearance} dragging={activeRoute === route} active={activeRoute !== null} />;
      })}
      {group.links.length === 0 ? <span className="nav-empty-hint">把模块拖到这里</span> : null}
    </div>
  );
}

export function SidebarNav({ appearance }: { appearance: string }) {
  const { data, run } = useWorkspace();
  const groups = useMemo(() => normalizeSidebar(data.settings.sidebarGroups), [data.settings.sidebarGroups]);
  const [activeRoute, setActiveRoute] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ mode: "new" | "rename"; id?: string; label: string } | null>(null);
  const [deleting, setDeleting] = useState<SidebarGroup | null>(null);
  // 长按 250ms 才开始拖动：普通上下滑动仍然是滚动，不会误触发排序
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { delay: 250, tolerance: 8 } }));

  const persist = (next: SidebarGroup[]) => run(() => api.saveSettings({ sidebarGroups: next }));

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveRoute(null);
    const { active, over } = event;
    if (!over) return;
    const route = String(active.id);
    const overId = String(over.id);
    const target = overId.startsWith("group:")
      ? groups.find((group) => group.id === overId.slice(6))
      : groups.find((group) => group.links.includes(overId.replace(/^slot:/, "")));
    if (!target) return;
    const insertAt = overId.startsWith("group:") ? target.links.length : target.links.indexOf(overId.replace(/^slot:/, ""));
    const next = groups.map((group) => ({ ...group, links: group.links.filter((link) => link !== route) }));
    const destination = next.find((group) => group.id === target.id);
    if (!destination) return;
    destination.links.splice(Math.max(0, Math.min(insertAt, destination.links.length)), 0, route);
    void persist(next);
  };

  const submitDialog = async () => {
    if (!dialog) return;
    const label = dialog.label.trim();
    if (!label) return;
    const next = dialog.mode === "new"
      ? [...groups, { id: `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, label, links: [] }]
      : groups.map((group) => (group.id === dialog.id ? { ...group, label } : group));
    setDialog(null);
    await persist(next);
  };

  return (
    <nav aria-label="主导航">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={(event) => setActiveRoute(String(event.active.id))}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setActiveRoute(null)}
      >
        {groups.map((group) => (
          <SidebarGroupView
            key={group.id}
            group={group}
            appearance={appearance}
            activeRoute={activeRoute}
            onRename={() => setDialog({ mode: "rename", id: group.id, label: group.label })}
            onDelete={() => setDeleting(group)}
          />
        ))}
      </DndContext>

      <button type="button" className="nav-group-add" onClick={() => setDialog({ mode: "new", label: "" })}>
        <Plus size={14} />新建分组
      </button>

      <Modal
        open={Boolean(dialog)}
        title={dialog?.mode === "new" ? "新建分组" : "重命名分组"}
        description="分组只影响左侧栏怎么归类，不影响任何数据。"
        onClose={() => setDialog(null)}
      >
        <div className="sidebar-group-dialog">
          <input
            autoFocus
            value={dialog?.label ?? ""}
            placeholder="例如：求职、副业、长期学习"
            onChange={(event) => setDialog(dialog ? { ...dialog, label: event.target.value } : dialog)}
            onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void submitDialog(); } }}
          />
          <footer className="modal-actions">
            <Button variant="ghost" onClick={() => setDialog(null)}>取消</Button>
            <Button onClick={() => void submitDialog()}>{dialog?.mode === "new" ? "建好" : "保存"}</Button>
          </footer>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title={`删除分组「${deleting?.label ?? ""}」？`}
        description="分组里的模块不会丢，会回到各自的默认分组。"
        confirmLabel="删除分组"
        danger
        onConfirm={async () => {
          if (!deleting) return;
          const target = deleting;
          setDeleting(null);
          await persist(groups.filter((group) => group.id !== target.id));
        }}
        onClose={() => setDeleting(null)}
      />
    </nav>
  );
}
