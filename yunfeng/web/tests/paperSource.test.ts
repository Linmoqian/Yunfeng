/* 验证文稿的来源链接只能打开工作区内的既有引用和数据摘录。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import test from "node:test";
import { paperPdfLocation, resolvePaperEvidencePage, resolvePaperSource } from "../src/features/workbench/components/paperSource.ts";

const workspace = {
  name: "报告", body: "",
  references: [{ id: "reference-1", title: "论文", citation: "", url: "", notes: "", pdfAssetId: "pdf-2" }],
  dataFiles: [{ id: "table-1", name: "指标", content: "loss,0.8" }],
};

test("脚注与数据链接解析到已保存的来源 ID", () => {
  assert.deepEqual(resolvePaperSource("#user-content-fn-ref-reference-1", true, workspace), { kind: "reference", id: "reference-1" });
  assert.deepEqual(resolvePaperSource("research-data:table-1", false, workspace), { kind: "data", id: "table-1" });
});

test("未知来源、普通锚点与外部链接不获得内部读取权限", () => {
  for (const [href, footnote] of [
    ["#user-content-fn-ref-reference-1", false], ["#user-content-fn-ref-unknown", true],
    ["research-data:missing", false], ["research-data:table-1?path=secret", false],
    ["https://example.org/research-data:table-1", false], ["file:///secret.pdf", false],
  ] as const) {
    assert.equal(resolvePaperSource(href, footnote, workspace), undefined, href);
  }
});

test("只定位明确且一致的证据页标记", () => {
  assert.equal(resolvePaperEvidencePage("复核了训练报告\r\n证据页：3"), 3);
  assert.equal(resolvePaperEvidencePage("证据页: 3\n证据页：03\n查看均值"), 3);
  for (const notes of [
    undefined, "第 3 页表 2", "来源中提到证据页：3", "证据页：", "证据页：0", "证据页:-3",
    "证据页：3.5", "证据页：3-4", "证据页：9007199254740992", "证据页：3\n证据页：不详", "证据页：3\n证据页:4",
  ]) {
    assert.equal(resolvePaperEvidencePage(notes), undefined, notes);
  }
});

test("已保存的 PDF 原始内容保持完整，页码仅作为 URL 片段", () => {
  const original = "data:application/pdf;base64,JVBERi0xLjQ=";
  const uri = new URL(paperPdfLocation(original, 3));
  assert.equal(uri.hash, "#page=3");
  uri.hash = "";
  assert.equal(uri.href, original);
  assert.equal(paperPdfLocation(original), original);
  assert.equal(paperPdfLocation(`${original}#view=FitH`, 3), `${original}#page=3`);
  assert.equal(paperPdfLocation(original, 0), original);
  assert.equal(paperPdfLocation("https://example.org/file.pdf", 3), "https://example.org/file.pdf");
});
