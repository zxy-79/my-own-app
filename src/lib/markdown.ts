/**
 * 知识库正文的 Markdown 渲染（含公式）。
 *
 * 公式支持四种写法：
 *   \( ... \)   行内
 *   $ ... $     行内
 *   \[ ... \]   块级（居中）
 *   $$ ... $$   块级（居中）
 *
 * KaTeX 体积不小，所以只有正文里真的出现公式时才动态加载它。
 */

type Formula = { raw: string; display: boolean };

const TOKEN_PREFIX = "@@MUZIMATH";
const TOKEN_PATTERN = /@@MUZIMATH(\d+)@@/g;

/** 把公式从正文里摘出来，换成占位符，避免被 Markdown 转义/加粗等规则破坏。 */
export function extractFormulas(source: string, collector: Formula[] = []): { text: string; formulas: Formula[] } {
  const formulas = collector;
  const stash = (raw: string, display: boolean) => {
    const index = formulas.push({ raw, display }) - 1;
    return `${TOKEN_PREFIX}${index}@@`;
  };
  const text = source
    // 块级：\[ ... \]
    .replace(/\\\[([\s\S]+?)\\\]/g, (_match, body: string) => stash(body.trim(), true))
    // 块级：$$ ... $$
    .replace(/\$\$([\s\S]+?)\$\$/g, (_match, body: string) => stash(body.trim(), true))
    // 行内：\( ... \)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_match, body: string) => stash(body.trim(), false))
    // 行内：$ ... $（不跨行、不匹配已经成对的 $$）
    // 行内公式：开头 $ 后不能是空格，结尾 $ 前不能是空格、后面不能紧跟数字（避免把“价格 $5”当公式）
    .replace(/(^|[^\\$])\$(?![\s$])((?:[^$\\]|\\.)+?)(?<![\s\\])\$(?!\d)/g, (_match, lead: string, body: string) => `${lead}${stash(body.trim(), false)}`);
  return { text, formulas };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function inlineMarkdown(value: string): string {
  return value
    .replace(/`([^`]+)`/g, '<code class="kb-inline-code">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    // 图片要放在链接之前，否则 ![alt](url) 会先被链接规则吃掉
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img class="kb-image" alt="$1" src="$2" loading="lazy" />')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
}

/** 纯 Markdown 部分（不含公式渲染），公式位置暂时保留占位符。 */
function renderMarkdownBody(source: string): string {
  return escapeHtml(source).split(/```/).map((block, index) => {
    if (index % 2 === 1) return `<pre class="kb-code"><code>${block.replace(/^\n/, "")}</code></pre>`;
    return block.split(/\n{2,}/).map((paragraph) => {
      const lines = paragraph.split("\n").filter((line) => line.trim().length > 0);
      if (!lines.length) return "";
      if (lines.every((line) => /^[-*]\s+/.test(line))) {
        return `<ul>${lines.map((line) => `<li>${inlineMarkdown(line.replace(/^[-*]\s+/, ""))}</li>`).join("")}</ul>`;
      }
      const heading = lines[0].match(/^(#{1,3})\s+(.*)$/);
      if (heading && lines.length === 1) {
        const level = heading[1].length;
        return `<h${level + 1}>${inlineMarkdown(heading[2])}</h${level + 1}>`;
      }
      return `<p>${lines.map(inlineMarkdown).join("<br/>")}</p>`;
    }).join("");
  }).join("");
}

let katexLoader: Promise<typeof import("katex").default> | null = null;

function loadKatex() {
  if (!katexLoader) {
    // 样式跟着脚本一起按需加载，没公式的笔记不会下载
    katexLoader = Promise.all([import("katex"), import("katex/dist/katex.min.css")])
      .then(([module]) => module.default);
  }
  return katexLoader;
}

function renderFormula(katex: typeof import("katex").default, formula: Formula): string {
  try {
    const html = katex.renderToString(formula.raw, {
      displayMode: formula.display,
      throwOnError: true,
      strict: false,
      trust: false,
    });
    return formula.display ? `<span class="kb-math-block">${html}</span>` : html;
  } catch {
    // 写错的公式保留原文，方便用户改
    return `<code class="kb-inline-code kb-math-error">${escapeHtml(formula.display ? `\\[${formula.raw}\\]` : `\\(${formula.raw}\\)`)}</code>`;
  }
}

/** 渲染整段正文；没有公式时不会加载 KaTeX。 */
export async function renderMarkdown(source: string): Promise<string> {
  // 先按代码块切开：代码块里的 $ 和 \ 不当公式处理
  const formulas: Formula[] = [];
  const prepared = source
    .split(/```/)
    .map((segment, index) => (index % 2 === 1 ? segment : extractFormulas(segment, formulas).text))
    .join("```");
  const html = renderMarkdownBody(prepared);
  if (!formulas.length) return html;
  const katex = await loadKatex();
  return html.replace(TOKEN_PATTERN, (_match, index: string) => {
    const formula = formulas[Number(index)];
    return formula ? renderFormula(katex, formula) : "";
  });
}
