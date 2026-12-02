import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Briefcase, CalendarBlank, CaretDown, LinkSimple, MapPin, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { api } from "../api";
import { useWorkspace } from "../WorkspaceContext";
import { classNames, formatDate, formatDateTime, localDate } from "../utils";
import { Button, ConfirmDialog, EmptyState, EntityForm, Modal, PageHeader, Section, type FieldDefinition } from "../components/ui";
import { ModuleArtwork } from "../components/ModuleArtwork";

const STATUSES = [
  { value: "applied", label: "已投递·待回应", tone: "neutral" },
  { value: "scheduled", label: "待面试", tone: "accent" },
  { value: "first_round", label: "一面中", tone: "accent" },
  { value: "second_round", label: "二面中", tone: "accent" },
  { value: "passed", label: "已通过", tone: "success" },
  { value: "failed", label: "未通过", tone: "danger" },
  { value: "dropped", label: "已放弃", tone: "warning" },
] as const;

type StatusValue = (typeof STATUSES)[number]["value"];

function statusMeta(value: string) {
  return STATUSES.find((status) => status.value === value) ?? STATUSES[0];
}

const fields: FieldDefinition[] = [
  { name: "company", label: "公司名", required: true, placeholder: "例如：字节跳动" },
  { name: "position", label: "岗位名", required: true, placeholder: "例如：前端工程师" },
  { name: "location", label: "地点", placeholder: "北京 / 远程 / 线上" },
  { name: "channel", label: "投递渠道", placeholder: "Boss 直聘 / 官网 / 内推" },
  { name: "applied_date", label: "投递日期", type: "date" },
  { name: "status", label: "当前进度", type: "select", options: STATUSES.map((status) => ({ value: status.value, label: status.label })) },
  { name: "job_duties", label: "工作内容", type: "textarea", placeholder: "这个岗位日常做什么，可以直接粘贴 JD 正文" },
  { name: "requirements", label: "岗位需求", type: "textarea", placeholder: "任职要求、技术栈、年限等" },
  { name: "interview_at", label: "面试时间", type: "datetime-local", helper: "填了时间会自动在当天「今日计划」里放一条面试事项" },
  { name: "interview_round", label: "面试轮次", placeholder: "一面 / 二面 / HR 面" },
  { name: "interview_mode", label: "面试方式", type: "select", options: [{ value: "现场", label: "现场" }, { value: "远程", label: "远程" }, { value: "电话", label: "电话" }] },
  { name: "notes", label: "复盘与备注", type: "textarea", placeholder: "问了什么、答得如何、下次注意什么" },
];

export function ApplicationsPage() {
  const { data, run } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const newOpen = params.get("new") === "1";
  const closeForm = () => { setFormOpen(false); setEditing(null); setParams({}); };
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Record<string, any> | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [statusMenu, setStatusMenu] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | StatusValue>("all");
  const [deleting, setDeleting] = useState<Record<string, any> | null>(null);

  const items = useMemo(
    () => [...data.applications].sort((a, b) => String(b.applied_date ?? b.created_at).localeCompare(String(a.applied_date ?? a.created_at))),
    [data.applications],
  );
  const visible = filter === "all" ? items : items.filter((item) => item.status === filter);
  const detail = detailId ? items.find((item) => item.id === detailId) ?? null : null;

  const counts = {
    total: items.length,
    waiting: items.filter((item) => item.status === "applied").length,
    upcoming: items.filter((item) => ["scheduled", "first_round", "second_round"].includes(item.status)).length,
    passed: items.filter((item) => item.status === "passed").length,
    failed: items.filter((item) => item.status === "failed").length,
  };

  const linkedPlan = (applicationId: string) =>
    data.planItems.find((item) => item.source_entity_type === "application" && item.source_entity_id === applicationId);

  const openForm = (item: Record<string, any> | null) => {
    setEditing(item);
    setFormOpen(true);
    setStatusMenu(null);
  };

  const setStatus = async (application: Record<string, any>, status: StatusValue) => {
    setStatusMenu(null);
    if (application.status === status) return;
    await run(() => api.update("applications", application.id, { status }));
  };

  return (
    <div>
      <PageHeader
        icon={<ModuleArtwork module="applications" />}
        eyebrow="求职进度"
        title="求职投递"
        description="记录投递过哪些岗位，岗位信息和进度一目了然。"
        actions={<Button onClick={() => openForm(null)}><Plus size={18} />添加岗位</Button>}
      />

      <div className="application-strip">
        <div className="application-stats">
          <div><span>总投递</span><strong>{counts.total}</strong></div>
          <div><span>待回应</span><strong>{counts.waiting}</strong></div>
          <div><span>面试进行中</span><strong>{counts.upcoming}</strong></div>
          <div><span>已通过</span><strong>{counts.passed}</strong></div>
          <div><span>未通过</span><strong>{counts.failed}</strong></div>
        </div>
        <div className="application-filters" role="group" aria-label="按进度筛选">
          <button className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>全部 {items.length}</button>
          {STATUSES.map((status) => (
            <button key={status.value} className={filter === status.value ? "active" : ""} onClick={() => setFilter(status.value)}>
              {status.label}
            </button>
          ))}
        </div>
      </div>

      <Section title="投递列表" description="点卡片看完整的岗位内容；点右上角进度标签可直接切换。">
        {visible.length ? (
          <div className="application-grid">
            {visible.map((item) => {
              const meta = statusMeta(item.status);
              const plan = linkedPlan(item.id);
              return (
                <article className={classNames("application-card", item.status === "dropped" && "is-dropped")} key={item.id}>
                  <header className="application-card-head">
                    <button className="application-title" onClick={() => setDetailId(item.id)}>
                      <strong>{item.position || "未填写岗位"}</strong>
                      <span>{item.company}</span>
                    </button>
                    <div className="application-status-wrap">
                      <button
                        className={classNames("application-status", `tone-${meta.tone}`)}
                        aria-haspopup="menu"
                        aria-expanded={statusMenu === item.id}
                        onClick={() => setStatusMenu(statusMenu === item.id ? null : item.id)}
                      >
                        {meta.label}
                        <CaretDown size={12} weight="bold" />
                      </button>
                      {statusMenu === item.id ? (
                        <div className="application-status-menu" role="menu">
                          {STATUSES.map((status) => (
                            <button
                              key={status.value}
                              role="menuitemradio"
                              aria-checked={item.status === status.value}
                              className={classNames(status.value === item.status && "active", `tone-${status.tone}`)}
                              onClick={() => void setStatus(item, status.value)}
                            >
                              <span className="status-dot-mini" />{status.label}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </header>

                  <div className="application-meta">
                    {item.location ? <span><MapPin size={13} />{item.location}</span> : null}
                    {item.channel ? <span><Briefcase size={13} />{item.channel}</span> : null}
                    {item.applied_date ? <span><CalendarBlank size={13} />{formatDate(item.applied_date)}</span> : null}
                    {plan && plan.status !== "done" ? <span className="application-linked"><LinkSimple size={13} />已排入今日计划</span> : null}
                  </div>

                  {item.job_duties ? <p className="application-block"><em>工作内容</em>{item.job_duties}</p> : null}
                  {item.requirements ? <p className="application-block"><em>岗位需求</em>{item.requirements}</p> : null}

                  <footer className="application-card-foot">
                    <button className="text-button" onClick={() => setDetailId(item.id)}>查看详情</button>
                    <button className="text-button" onClick={() => openForm(item)}><PencilSimple size={13} />编辑</button>
                  </footer>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title={filter === "all" ? "还没有投递记录" : "这个进度下没有岗位"}
            description={filter === "all" ? "把投过的岗位加进来，工作内容和岗位需求都能整段粘贴。" : "换一个筛选条件看看。"}
            action={filter === "all" ? <Button variant="secondary" onClick={() => openForm(null)}>添加岗位</Button> : undefined}
          />
        )}
      </Section>

      <Modal
        open={formOpen || newOpen}
        title={editing?.id ? "编辑投递" : "添加岗位"}
        description="公司名和岗位名必填，其余可以慢慢补。"
        wide
        onClose={closeForm}
      >
        <EntityForm
          fields={fields}
          initial={{ status: "applied", applied_date: localDate(), ...editing }}
          onCancel={closeForm}
          onSubmit={async (values) => {
            if (editing?.id) await run(() => api.update("applications", editing.id, values));
            else await run(() => api.create("applications", values));
            closeForm();
          }}
        />
      </Modal>

      <Modal open={Boolean(detail)} title={detail ? `${detail.company} · ${detail.position}` : ""} description="岗位信息与面试进度" wide onClose={() => setDetailId(null)}>
        {detail ? (
          <div className="application-detail">
            <div className="application-detail-tags">
              <span className={classNames("application-status", `tone-${statusMeta(detail.status).tone}`)}>{statusMeta(detail.status).label}</span>
              {detail.interview_at ? <span className="application-detail-chip"><CalendarBlank size={13} />{formatDateTime(detail.interview_at)}</span> : null}
              {detail.interview_round ? <span className="application-detail-chip">{detail.interview_round}</span> : null}
              {detail.interview_mode ? <span className="application-detail-chip">{detail.interview_mode}</span> : null}
            </div>
            <dl className="application-detail-grid">
              <div><dt>地点</dt><dd>{detail.location || "未填写"}</dd></div>
              <div><dt>投递渠道</dt><dd>{detail.channel || "未填写"}</dd></div>
              <div><dt>投递日期</dt><dd>{detail.applied_date ? formatDate(detail.applied_date) : "未填写"}</dd></div>
            </dl>
            <section className="application-detail-section"><h3>工作内容</h3><p>{detail.job_duties || "还没有填写。"}</p></section>
            <section className="application-detail-section"><h3>岗位需求</h3><p>{detail.requirements || "还没有填写。"}</p></section>
            <section className="application-detail-section"><h3>复盘与备注</h3><p>{detail.notes || "还没有填写。"}</p></section>
            <footer className="modal-actions">
              <Button variant="ghost" onClick={() => { setDeleting(detail); setDetailId(null); }}><Trash size={16} />移到回收站</Button>
              <Button onClick={() => { const target = detail; setDetailId(null); openForm(target); }}><PencilSimple size={16} />编辑这条</Button>
            </footer>
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="把这条投递移到回收站？"
        description={deleting && linkedPlan(deleting.id) ? "这个岗位还挂着一条面试计划，会一起移到回收站。" : "删除后可以在「数据与设置」的回收站里恢复。"}
        confirmLabel="移到回收站"
        danger
        onConfirm={async () => {
          if (!deleting) return;
          const target = deleting;
          setDeleting(null);
          await run(() => api.remove("applications", target.id));
        }}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}
