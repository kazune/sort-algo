import { count, inside, parseBenchmark, requireValid, summarizeBenchmark } from "./replay.mjs";

async function* records(body, Decompress) {
  const reader = body.getReader();
  const text = new TextDecoder("utf-8", { fatal: true });
  let decoded = "";
  let pending = "";
  let finished = false;
  let line = 0;
  const decoder = new Decompress(bytes => {
    decoded += text.decode(bytes, { stream: true });
  });

  function* lines() {
    const data = pending + decoded;
    decoded = "";
    let start = 0;
    let end;
    while ((end = data.indexOf("\n", start)) !== -1) {
      line++;
      let record;
      try {
        record = JSON.parse(data.slice(start, end));
        if (!record || typeof record.type !== "string") throw new Error();
      } catch {
        throw new Error(`${line} 行目の JSON レコードが不正です。`);
      }
      start = end + 1;
      yield record;
    }
    pending = data.slice(start);
  }

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      for (let offset = 0; offset < value.length; offset += 4096) {
        decoder.push(value.subarray(offset, offset + 4096));
        yield* lines();
      }
    }
    decoder.push(new Uint8Array(), true);
    decoded += text.decode();
    yield* lines();
    requireValid(pending === "", "末尾の JSONL レコードが途中で切れています。");
    finished = true;
  } finally {
    try {
      if (!finished) await reader.cancel();
    } finally {
      reader.releaseLock();
    }
  }
}

export async function openFiltered(algorithm, benchmark, body, Decompress) {
  const source = records(body, Decompress);
  try {
    const { value: header } = await source.next();
    requireValid(header?.type === "filtered-header" && header.version === 1 &&
      header.algorithm === algorithm && header.n === 10000 &&
      (header.slots === header.n || header.slots === 2 * header.n) &&
      header.seed === 42 && header.set === "rand" && header.order === "generated" &&
      Array.isArray(header.cells) && header.cells.length === 64 &&
      header.cells.every((cell, index) => Array.isArray(cell) && cell.length === 2 &&
        cell[0] === Math.floor(index * (header.n - 1) / 63) && count(cell[1])),
    "絞り込みトレースのヘッダーが不正です。");

    const measured = parseBenchmark(benchmark);
    const first = measured[0];
    requireValid(first.type === "header" && first.generator === "lcg32-high15-v1" &&
      (first.slots ?? first.n) === header.slots,
    "計測ヘッダーの入力生成方式または配列サイズが不正です。");
    const timing = summarizeBenchmark(measured, {
      ...first, algorithm, n: header.n, seed: header.seed, set: header.set, order: header.order,
    }, ["type", "version", "algorithm", "n", "seed", "generator", "set", "order", "slots"], 5);
    const indices = header.cells.map(([index]) => index);
    return {
      header, slots: header.slots, indices, initial: header.cells.map(([, value]) => value),
      positions: new Map(indices.map((index, position) => [index, position])),
      source, ...timing,
    };
  } catch (error) {
    await source.return().catch(() => {});
    throw error;
  }
}

export async function advanceFiltered(sample, state) {
  if (state.result) return null;
  const { value: event } = await sample.source.next();
  requireValid(event, "トレースの末尾に result がありません。");
  const { type, i, j, lo, hi, from, value, left, right, updates, phase } = event;
  const cell = index => inside(index, 0, sample.slots);
  const positions = sample.positions;
  const values = state.array;
  const matches = (index, expected) => !positions.has(index) ||
    values[positions.get(index)] === expected;
  let valid;
  switch (type) {
    case "range":
      valid = count(lo) && count(hi) && lo <= hi && hi <= sample.header.n &&
        (sample.header.algorithm !== "intro" || ["partition", "insertion", "heap"].includes(phase));
      break;
    case "pivot":
      valid = inside(i, 0, sample.header.n) && count(value) && matches(i, value);
      break;
    case "compare":
      valid = cell(i) && (j === null || cell(j)) &&
        (positions.has(i) || positions.has(j)) && count(left) && count(right) &&
        matches(i, left) && matches(j, right);
      if (valid) state.comparisons++;
      break;
    case "swap": {
      const tracked = [...new Set([i, j])].filter(index => positions.has(index));
      valid = cell(i) && cell(j) && tracked.length > 0 &&
        Array.isArray(updates) && updates.length === tracked.length &&
        tracked.every(index => updates.some(update => Array.isArray(update) &&
          update.length === 2 && update[0] === index && count(update[1]) &&
          matches(index === i ? j : i, update[1])));
      if (valid) {
        for (const [index, next] of updates) values[positions.get(index)] = next;
        state.swaps++;
      }
      break;
    }
    case "write":
      valid = positions.has(i) && count(value) &&
        (sample.slots > sample.header.n ?
          (from === null || (cell(from) && matches(from, value))) : from === undefined);
      if (valid) {
        values[positions.get(i)] = value;
        state.writes++;
      }
      break;
    case "result":
      requireValid(event.sorted === true && event.visible_events === state.position &&
        ["comparisons", "swaps", "writes"].every(key => count(event[key]) && event[key] >= state[key]) &&
        values.every((value, index) => index === 0 || values[index - 1] <= value),
      "絞り込みトレースの終了結果が不正です。");
      requireValid((await sample.source.next()).done, "result の後にレコードがあります。");
      state.result = event;
      return null;
    default:
      valid = false;
  }
  requireValid(valid, `操作 ${state.position + 1} の内容または添字が不正です。`);
  state.position++;
  return event;
}
