function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

function parse(text) {
  return text.trimEnd().split(/\r?\n/).map((line, index) => {
    try {
      const record = JSON.parse(line);
      if (!record || typeof record.type !== "string") throw new Error();
      return record;
    } catch {
      throw new Error(`${index + 1} 行目の JSON レコードが不正です。`);
    }
  });
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function inside(index, lo, hi) {
  return count(index) && lo <= index && index < hi;
}

export function initialState(sample) {
  return {
    array: sample.initial.concat(Array(sample.header.n).fill(null)),
    position: 0,
    comparisons: 0,
    swaps: 0,
    writes: 0,
  };
}

export function advance(sample, state) {
  if (state.position === sample.events.length) return null;
  const event = sample.events[state.position++];
  const { i, j, value } = event;
  if (event.type === "compare") {
    state.comparisons++;
  } else if (event.type === "swap") {
    [state.array[i], state.array[j]] = [state.array[j], state.array[i]];
    state.swaps++;
  } else if (event.type === "write") {
    state.array[i] = value;
    state.writes++;
  }
  return event;
}

export function loadSample(algorithm, benchmark, trace) {
  const measured = parse(benchmark);
  const records = parse(trace);
  const [header, initial] = records;
  const expectedKeys = ["type", "version", "algorithm", "n", "seed",
    "generator", "set", "order", "slots"];
  requireValid(header?.type === "header" && header.version === 2 &&
    header.algorithm === algorithm && count(header.n) && header.slots === 2 * header.n,
  "トレースのヘッダーが不正です。");
  requireValid(measured.length === 2 &&
    expectedKeys.every(key => Object.is(measured[0][key], header[key])),
  "計測とトレースのヘッダーが一致しません。");
  requireValid(measured[1].type === "result" && measured[1].sorted === true &&
    count(measured[1].elapsed_ns) && count(measured[1].repeat) && measured[1].repeat > 0,
  "計測結果が不正です。");
  requireValid(records.length >= 3 && initial?.type === "initial" &&
    Array.isArray(initial.array) && initial.array.length === header.n &&
    initial.array.every(count), "初期配列が不正です。");

  const result = records.at(-1);
  const sample = { header, initial: initial.array, events: records.slice(2, -1),
    elapsed: measured[1].elapsed_ns, repeat: measured[1].repeat };
  const state = initialState(sample);
  for (const event of sample.events) {
    const { type, i, j, lo, hi, from, value, left, right } = event;
    const cell = index => inside(index, 0, header.slots);
    let valid;
    switch (type) {
      case "range":
        valid = inside(lo, 0, hi) && count(hi) && hi <= header.n;
        break;
      case "compare":
        valid = cell(i) && count(left) && state.array[i] === left && count(right) &&
          (j === null || (cell(j) && state.array[j] === right));
        break;
      case "swap":
        valid = cell(i) && cell(j) && state.array[i] !== null && state.array[j] !== null;
        break;
      case "write":
        valid = cell(i) && count(value) &&
          (from === null || (cell(from) && state.array[from] === value));
        break;
      default:
        valid = false;
    }
    requireValid(valid, `操作 ${state.position + 1} の内容または添字が不正です。`);
    advance(sample, state);
  }
  const sorted = [...sample.initial].sort((a, b) => a - b);
  requireValid(result.type === "result" && result.sorted === true &&
    ["comparisons", "swaps", "writes"].every(key => result[key] === state[key]) &&
    sorted.every((value, index) => state.array[index] === value),
  "トレースの終了結果が再生結果と一致しません。");
  return sample;
}

export function checkPair([left, right]) {
  requireValid(["n", "seed", "generator", "set", "order"].every(
    key => Object.is(left.header[key], right.header[key])) &&
    left.initial.every((value, index) => value === right.initial[index]),
  "2方式の入力条件または初期配列が一致しません。");
}
