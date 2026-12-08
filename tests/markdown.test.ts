import { describe, expect, it } from "vitest";
import { extractFormulas } from "../src/lib/markdown";

describe("知识库公式解析", () => {
  it("识别 \\( ... \\) 行内公式并换掉原文", () => {
    const result = extractFormulas("等效信号：\\(S=J\\cdot \\overline Q\\)");
    expect(result.formulas).toHaveLength(1);
    expect(result.formulas[0]).toEqual({ raw: "S=J\\cdot \\overline Q", display: false });
    expect(result.text).not.toContain("\\cdot");
    expect(result.text).toContain("@@MUZIMATH0@@");
  });

  it("识别 $$ ... $$ 为块级公式", () => {
    const result = extractFormulas("$$\na+b\n$$");
    expect(result.formulas[0]).toMatchObject({ raw: "a+b", display: true });
  });

  it("识别 \\[ ... \\] 为块级公式", () => {
    const result = extractFormulas("\\[ x^2 \\]");
    expect(result.formulas[0]).toMatchObject({ raw: "x^2", display: true });
  });

  it("识别 $ ... $ 行内公式，但不误伤单独出现的美元符号", () => {
    const result = extractFormulas("价格是 $5，公式是 $a+b$");
    expect(result.formulas).toHaveLength(1);
    expect(result.formulas[0]).toMatchObject({ raw: "a+b", display: false });
    expect(result.text).toContain("价格是 $5");
  });

  it("多段公式按顺序编号", () => {
    const result = extractFormulas("\\(a\\) 和 $b$");
    expect(result.formulas.map((formula) => formula.raw)).toEqual(["a", "b"]);
    expect(result.text).toContain("@@MUZIMATH0@@");
    expect(result.text).toContain("@@MUZIMATH1@@");
  });

  it("没有公式时原样返回", () => {
    const result = extractFormulas("普通的一段笔记，没有任何公式。");
    expect(result.formulas).toHaveLength(0);
    expect(result.text).toBe("普通的一段笔记，没有任何公式。");
  });
});
