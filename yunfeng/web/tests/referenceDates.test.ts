/* 验证文献日期按出处标注解释，并且未知日期不会参与推断。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { orderReferences } from "../src/features/workbench/research-tools/referenceDates.ts";

function reference(id: string, citation: string) {
  return { id, title: id, citation, url: "", notes: "" };
}

test("只读取明确标注的日期并区分日期用途与精度", () => {
  const references = [
    reference("legacy", "示例作者 (2021)，示例期刊，第 8 册"),
    reference("confirmed", "示例作者；正式发表：2024-02-29；预印本公开: 2022-12；收录：2025"),
    reference("missing", "预印本公开：2023；收录：2025-01"),
  ];

  assert.deepEqual(orderReferences(references, "collection").map((row) => row.dates), [
    {},
    { 正式发表: "2024-02-29", 预印本公开: "2022-12", 收录: "2025" },
    { 预印本公开: "2023", 收录: "2025-01" },
  ]);
});

test("按正式发表时间正倒排序，同日和未知文献保留收纳顺序", () => {
  const references = [
    reference("ambiguous", "正式发表：2022；正式发表：2023"),
    reference("new", "正式发表：2025-01"),
    reference("badDate", "正式发表：2025-02-29"),
    reference("early", "正式发表：2022"),
    reference("same", "正式发表：2025-01"),
    reference("preprint", "预印本公开：2024-12-31"),
  ];
  const ids = (order: Parameters<typeof orderReferences>[1]) => orderReferences(references, order).map((row) => row.reference.id);

  assert.deepEqual(ids("publicationOldest"), ["early", "new", "same", "ambiguous", "badDate", "preprint"]);
  assert.deepEqual(ids("publicationNewest"), ["new", "same", "early", "ambiguous", "badDate", "preprint"]);
  assert.deepEqual(ids("collection"), ["ambiguous", "new", "badDate", "early", "same", "preprint"]);
});
