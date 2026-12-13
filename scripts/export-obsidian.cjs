// 把木子工作台的知识库导出成 Obsidian 仓库
// 用法：node export.cjs <state.json> <uploadsDir> <outDir>
const fs = require("node:fs");
const path = require("node:path");

const [, , statePath, uploadsDir, outDir] = process.argv;
if (!statePath || !uploadsDir || !outDir) {
  console.error("用法: node export.cjs <state.json> <uploadsDir> <outDir>");
  process.exit(1);
}

const state = JSON.parse(fs.readFileSync(statePath, "utf8")).data;
const bases = state.knowledgeBases ?? [];
const groups = state.knowledgeGroups ?? [];
const notes = state.knowledgeNotes ?? [];

const PRIORITY_LABEL = { high: "高", medium: "普通", low: "低" };

/** 文件名里不能出现的字符换成短横线 */
function safeName(raw, fallback) {
  const cleaned = String(raw ?? "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/-+/g, "-")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 80);
  return cleaned || fallback;
}

/** YAML 值统一加引号，避免冒号、井号之类的坑 */
function yaml(value) {
  return `"${String(value ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** 代码块和行内代码里的内容不动 */
function convertMath(text) {
  const transform = (segment) => segment
    .replace(/\\\[([\s\S]+?)\\\]/g, (_m, body) => `\n$$\n${String(body).trim()}\n$$\n`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_m, body) => `$${String(body).trim()}$`);
  return text
    .split(/(```[\s\S]*?```)/g)
    .map((block, index) => {
      if (index % 2 === 1) return block;
      return block.split(/(`[^`]*`)/g).map((part, i) => (i % 2 === 1 ? part : transform(part))).join("");
    })
    .join("");
}

fs.mkdirSync(outDir, { recursive: true });
const attachmentsDir = path.join(outDir, "attachments");
fs.mkdirSync(attachmentsDir, { recursive: true });

const usedPaths = new Set();
const stats = { notes: 0, images: 0, missingImages: 0, emptyGroups: 0, emptyBases: 0 };

function uniquePath(dir, name) {
  let candidate = path.join(dir, `${name}.md`);
  let counter = 2;
  while (usedPaths.has(candidate)) {
    candidate = path.join(dir, `${name}-${counter}.md`);
    counter += 1;
  }
  usedPaths.add(candidate);
  return candidate;
}

function copyImage(rest, targetBase) {
  const source = path.join(uploadsDir, rest);
  if (!fs.existsSync(source)) {
    stats.missingImages += 1;
    return null;
  }
  const ext = path.extname(source);
  let name = `${targetBase}${ext}`;
  let counter = 2;
  while (fs.existsSync(path.join(attachmentsDir, name))) {
    name = `${targetBase}-${counter}${ext}`;
    counter += 1;
  }
  fs.copyFileSync(source, path.join(attachmentsDir, name));
  stats.images += 1;
  return name;
}

const groupIdsWithNotes = new Set(notes.map((note) => note.group_id));
const baseIdsWithNotes = new Set(notes.map((note) => note.base_id));

for (const base of bases) {
  const baseDir = path.join(outDir, safeName(base.name, `知识库-${String(base.id).slice(0, 6)}`));
  fs.mkdirSync(baseDir, { recursive: true });

  const baseGroups = groups.filter((group) => group.base_id === base.id);
  for (const group of baseGroups) {
    const groupDir = path.join(baseDir, safeName(group.name, `分组-${String(group.id).slice(0, 6)}`));
    fs.mkdirSync(groupDir, { recursive: true });
    if (!groupIdsWithNotes.has(group.id)) {
      stats.emptyGroups += 1;
      fs.writeFileSync(
        path.join(groupDir, "_空分组（工作台里还没有笔记）.md"),
        `# ${group.name}\n\n这个分组在木子工作台里还没有笔记。\n`,
        "utf8",
      );
    }
  }

  if (!baseIdsWithNotes.has(base.id)) {
    stats.emptyBases += 1;
    fs.writeFileSync(
      path.join(baseDir, "_空知识库（工作台里还没有内容）.md"),
      `# ${base.name}\n\n这个知识库在木子工作台里还没有笔记。\n`,
      "utf8",
    );
  }

  for (const note of notes.filter((item) => item.base_id === base.id)) {
    const group = groups.find((item) => item.id === note.group_id);
    const groupDir = group ? path.join(baseDir, safeName(group.name, `分组-${String(group.id).slice(0, 6)}`)) : baseDir;
    fs.mkdirSync(groupDir, { recursive: true });

    const title = safeName(note.title, `笔记-${String(note.id).slice(0, 6)}`);
    let content = String(note.content ?? "");
    content = convertMath(content);
    // 按笔记所在层级算相对路径，兼容“笔记直接挂在知识库下”
    const depth = path.relative(outDir, groupDir).split(path.sep).filter(Boolean).length;
    const imagePrefix = `${"../".repeat(depth)}attachments/`;

    // 图片：按出现顺序复制到 attachments，并把路径改成相对路径
    let imageIndex = 0;
    content = content.replace(/!\[([^\]]*)\]\(\/api\/uploads\/([^)\s]+)\)/g, (_match, alt, rest) => {
      imageIndex += 1;
      const copied = copyImage(rest, `${title}-${imageIndex}`);
      if (!copied) return `![${alt || "图片缺失"}](图片缺失)`;
      return `![${alt || title}](${imagePrefix}${copied})`;
    });

    const tags = String(note.tags ?? "").split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
    const frontmatter = [
      "---",
      `title: ${yaml(note.title ?? "")}`,
      `base: ${yaml(base.name ?? "")}`,
      `group: ${yaml(group?.name ?? "")}`,
      `priority: ${yaml(PRIORITY_LABEL[String(note.priority)] ?? "普通")}`,
      `created: ${yaml(String(note.created_at ?? "").slice(0, 10))}`,
      `updated: ${yaml(String(note.updated_at ?? "").slice(0, 10))}`,
      tags.length ? `tags: [${tags.map((tag) => yaml(tag)).join(", ")}]` : "tags: []",
      `muzi_id: ${yaml(String(note.id ?? ""))}`,
      "---",
      "",
    ].join("\n");

    const file = uniquePath(groupDir, title);
    fs.writeFileSync(file, `${frontmatter}${content}\n`, "utf8");
    stats.notes += 1;
  }
}

const readme = `# 木子知识库（从工作台导出）

导出时间：${new Date().toISOString().slice(0, 10)}

## 结构对应

| 工作台 | 这里 |
|---|---|
| 知识库 | 顶层文件夹 |
| 分组 | 子文件夹 |
| 笔记 | 一个 \`.md\` 文件 |

## 已经处理好的东西

- **公式**：\`\\( ... \\)\` 已转成 \`$ ... $\`，Obsidian 直接显示（不需要插件）
- **图片**：全部放在 \`attachments/\`，正文里用相对路径引用
- **标题里的非法字符**：\`/\` 等已换成 \`-\`

## 注意

- 这是**单向导出**：在 Obsidian 里改动**不会**同步回木子工作台
- 工作台以后再更新，请重新导出一个新的日期文件夹，避免覆盖这里的批注
- 每篇笔记的 frontmatter 里保留了 \`muzi_id\`，方便以后对回去
`;

fs.writeFileSync(path.join(outDir, "_导出说明.md"), readme, "utf8");

console.log(JSON.stringify({
  outDir,
  ...stats,
  attachments: fs.readdirSync(attachmentsDir).length,
}, null, 2));
