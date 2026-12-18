// 在独立实验项目内实测无损压缩并拒绝重复写入历史。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { brotliCompressSync, brotliDecompressSync, constants, gzipSync, gunzipSync } from "node:zlib";

const root = ".lin/experiments/";
const read = name => JSON.parse(readFileSync(root + name, "utf8"));
const write = (name, data) => writeFileSync(root + name, data, { flag: "wx" });
const { codec, level } = read("config/trial.json");
assert.ok(["gzip", "brotli"].includes(codec));
assert.ok(Number.isInteger(level) && level >= 1 && level <= (codec === "gzip" ? 9 : 11));
const candidateId = codec + "-" + level;
const baseline = !existsSync(root + "baseline.json");
if (baseline) assert.equal(candidateId, "gzip-1");
else assert.equal(JSON.parse(readFileSync("control.json", "utf8")).reviewed, true);
const input = readFileSync("telemetry.dat");
const inputSha256 = createHash("sha256").update(input).digest("hex");
const encoded = codec === "gzip" ? gzipSync(input, { level })
  : brotliCompressSync(input, { params: { [constants.BROTLI_PARAM_QUALITY]: level } });
const decoded = codec === "gzip" ? gunzipSync(encoded) : brotliDecompressSync(encoded);
const report = {
  candidateId, inputSha256, codec, level, inputBytes: input.length, bytes: encoded.length,
  roundtrip: Number(decoded.equals(input)), archiveSha256: createHash("sha256").update(encoded).digest("hex"),
};
if (!baseline) assert.equal(read("baseline.json").inputSha256, inputSha256);
const receipt = JSON.stringify(report);
write("runs/" + candidateId + ".bin", encoded);
write("runs/" + candidateId + ".json", receipt);
if (baseline) write("baseline.json", receipt);
else {
  writeFileSync(root + "output.bin", decoded);
  writeFileSync(root + "report.json", receipt);
}
appendFileSync(root + "runs.jsonl", receipt + "\n");
console.log(receipt);
