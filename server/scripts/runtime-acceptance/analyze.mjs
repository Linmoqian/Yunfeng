// 按数据版本生成实测均值和不可覆盖的分析报告。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

// 版本与数据必须同时匹配。以排他创建保护已交付的历史。
const source = readFileSync("data.json", "utf8");
const { version, samples } = JSON.parse(source);
assert.ok(Number.isSafeInteger(version) && version > 0);
assert.ok(Array.isArray(samples) && samples.length && samples.every(Number.isFinite));
const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
const result = { version, count: samples.length, mean, sha256: createHash("sha256").update(source).digest("hex") };
writeFileSync("reports/v" + version + ".json", JSON.stringify(result), { flag: "wx" });
appendFileSync("reports/versions.log", version + "\n");
console.log(JSON.stringify(result));
