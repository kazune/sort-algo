export function requireValid(condition, message) {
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

export function count(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function inside(index, lo, hi) {
  return count(index) && lo <= index && index < hi;
}

export function initialState(sample) {
  return {
    array: sample.indices ? sample.initial.slice() :
      sample.initial.concat(Array(sample.slots - sample.header.n).fill(null)),
    position: 0,
    comparisons: 0,
    swaps: 0,
    writes: 0,
  };
}

export function advance(sample, state) {
  if (state.position === sample.events.length) return null;
  const event = sample.events[state.position];
  applyEvent(event, state);
  return event;
}

function applyEvent(event, state) {
  state.position++;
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
}

export function summarizeBenchmark(measured, header, expectedKeys, repeat) {
  requireValid(measured.length === 36, "計測結果は18組のヘッダーと結果が必要です。");
  const times = [];
  for (let i = 0; i < measured.length; i += 2) {
    requireValid(expectedKeys.every(key => Object.is(measured[i][key], header[key])),
    "計測とトレースのヘッダーが一致しません。");
    const result = measured[i + 1];
    requireValid(result.type === "result" && result.sorted === true &&
      count(result.elapsed_ns) && result.repeat === repeat, "計測結果が不正です。");
    times.push(result.elapsed_ns);
  }
  times.sort((a, b) => a - b);
  const middle = times.length / 2;
  const elapsed = times[middle - 1] + (times[middle] - times[middle - 1]) / 2;
  return { elapsed, batches: times.length };
}

export function parseBenchmark(text) {
  return parse(text);
}

export function fullSample(algorithm, benchmark, header, initial, repeat) {
  const measured = parse(benchmark);
  const expectedKeys = ["type", "version", "algorithm", "n", "seed",
    "generator", "set", "order", "slots"];
  const legacy = algorithm === "bubble" || algorithm === "insertion";
  const auxiliary = ["merge", "merge-bottom-up", "hybrid", "hybrid-bottom-up"].includes(algorithm);
  const slots = header?.n * (auxiliary ? 2 : 1);
  requireValid(header?.type === "header" && header.version === (legacy ? 1 : 2) &&
    header.algorithm === algorithm && count(header.n) &&
    (legacy ? header.slots === undefined : header.slots === slots),
  "トレースのヘッダーが不正です。");
  const timing = summarizeBenchmark(measured, header, expectedKeys, repeat);
  requireValid(initial?.type === "initial" &&
    Array.isArray(initial.array) && initial.array.length === header.n &&
    initial.array.every(count), "初期配列が不正です。");

  return { header, initial: initial.array, slots, ...timing };
}

export function applyFullEvent(sample, state, event) {
  const { header, slots } = sample;
  const { algorithm } = header;
  const auxiliary = slots > header.n;
  const { type, i, j, lo, hi, from, value, left, right } = event;
  const cell = index => inside(index, 0, slots);
  let valid;
  switch (type) {
    case "range":
      state.phase = event.phase;
      state.pivot = undefined;
      valid = count(lo) && count(hi) && lo <= hi && hi <= header.n &&
        (algorithm !== "intro" || ["partition", "insertion", "heap"].includes(state.phase));
      break;
    case "pivot":
      valid = (algorithm === "quick" || state.phase === "partition") &&
        inside(i, 0, header.n) && count(value) && state.array[i] === value;
      state.pivot = value;
      break;
    case "compare":
      valid = cell(i) && count(left) && state.array[i] === left && count(right) &&
        (j === null ? (state.pivot === undefined || state.pivot === right) :
          (cell(j) && state.array[j] === right));
      break;
    case "swap":
      valid = cell(i) && cell(j) && state.array[i] !== null && state.array[j] !== null;
      break;
    case "write":
      valid = cell(i) && count(value) &&
        (auxiliary ? (from === null || (cell(from) && state.array[from] === value)) :
          from === undefined);
      break;
    default:
      valid = false;
  }
  requireValid(valid, `操作 ${state.position + 1} の内容または添字が不正です。`);
  applyEvent(event, state);
}

export function validateFullResult(sample, state, result) {
  const sorted = [...sample.initial].sort((a, b) => a - b);
  requireValid(result?.type === "result" && result.sorted === true &&
    ["comparisons", "swaps", "writes"].every(key => result[key] === state[key]) &&
    sorted.every((value, index) => state.array[index] === value),
  "トレースの終了結果が再生結果と一致しません。");
}

export function loadSample(algorithm, benchmark, trace) {
  const records = parse(trace);
  const [header, initial] = records;
  const sample = { ...fullSample(algorithm, benchmark, header, initial, 101),
    events: records.slice(2, -1) };
  const state = initialState(sample);
  for (const event of sample.events) applyFullEvent(sample, state, event);
  validateFullResult(sample, state, records.at(-1));
  return sample;
}

export function checkPair([left, right]) {
  requireValid(["n", "seed", "generator", "set", "order"].every(
    key => Object.is(left.header[key], right.header[key])) &&
    left.initial.every((value, index) => value === right.initial[index]),
  "2方式の入力条件または初期配列が一致しません。");
}
