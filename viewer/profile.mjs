import { count, parseBenchmark, requireValid } from "./replay.mjs";

export function loadProfile(text, header, total) {
  const [source, ...records] = parseBenchmark(text);
  const result = records.pop();
  const keys = ["type", "version", "algorithm", "n", "seed", "generator", "set", "order", "slots"];
  requireValid(keys.every(key => Object.is(source[key], header[key])),
    "計測プロファイルとトレースのヘッダーが一致しません。");
  requireValid(result?.type === "result" && result.sorted === true &&
    result.events === total && count(result.elapsed_ns) && count(result.every) &&
    result.every > 0 && records.length === Math.floor(total / result.every),
  "計測プロファイルの件数または終了結果が不正です。");

  const points = [{ event: 0, elapsed_ns: 0 }];
  for (const [index, record] of records.entries()) {
    requireValid(record.type === "checkpoint" && record.event === (index + 1) * result.every &&
      count(record.elapsed_ns) && record.elapsed_ns >= points.at(-1).elapsed_ns &&
      record.elapsed_ns <= result.elapsed_ns,
    `計測プロファイルのチェックポイント ${index + 1} が不正です。`);
    points.push(record);
  }
  if (result.elapsed_ns === 0 || total === 0) return null;
  if (points.at(-1).event === total) points.pop();
  points.push({ event: total, elapsed_ns: result.elapsed_ns });
  return points;
}
