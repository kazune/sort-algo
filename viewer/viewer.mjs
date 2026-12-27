import { advance, checkPair, initialState, loadSample } from "./replay.mjs";

const play = document.querySelector("#play");
const step = document.querySelector("#step");
const reset = document.querySelector("#reset");
const status = document.querySelector("#status");
const container = document.querySelector("#panels");
const sampleRoot = new URL("../samples/merge-vs-hybrid/", import.meta.url);
const format = new Intl.NumberFormat("ja-JP");
const panels = [];
let timer = null;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makePanel(sample) {
  const section = element("section", "panel");
  const chart = element("div", "chart");
  const metrics = element("p", "metrics");
  const operation = element("p", "operation");
  const bars = [];
  const { algorithm, n, slots } = sample.header;
  const title = element("h2", "", algorithm === "merge" ? "Merge" : "Hybrid");
  title.id = algorithm;
  section.setAttribute("aria-labelledby", title.id);

  for (const [start, end, label, className] of [
    [0, n, "主配列", "main-array"], [n, slots, "補助領域", "aux"],
  ]) {
    const region = element("div", className);
    const grid = element("div", "bars");
    grid.setAttribute("aria-hidden", "true");
    for (let index = start; index < end; index++) {
      const bar = element("div", "bar");
      grid.append(bar);
      bars.push(bar);
    }
    const range = end > start ? `${start}–${end - 1}` : "空";
    region.append(element("span", "region-label", `${label} ${range}`), grid);
    chart.append(region);
  }

  section.append(title, metrics, chart, operation);
  container.append(section);
  return { sample, state: initialState(sample), bars, metrics, operation, event: null };
}

function highlight(event, marks) {
  if (!event) return "初期状態";
  const { type, i, j, value, from, lo, hi, left, right } = event;
  switch (type) {
    case "range":
      return `処理範囲 [${lo}, ${hi})`;
    case "compare":
      marks.set(i, "compare");
      if (j !== null) marks.set(j, "compare");
      return `比較 [${i}] の ${left} と ${j === null ? "退避値" : `[${j}]`} の ${right}`;
    case "swap":
      marks.set(i, "write");
      marks.set(j, "write");
      return `交換 [${i}] ↔ [${j}]`;
    case "write":
      if (from !== null) marks.set(from, "source");
      marks.set(i, "write");
      return `書き込み ${from === null ? "退避値" : `[${from}]`} → [${i}]（${value}）`;
  }
}

function render(panel) {
  const { sample, state, bars, metrics, operation } = panel;
  const marks = new Map();
  const label = highlight(panel.event, marks);
  bars.forEach((bar, index) => {
    const value = state.array[index];
    bar.style.height = value === null ? "0" : `max(2px, ${value / panel.maximum * 100}%)`;
    bar.dataset.highlight = marks.get(index) ?? "";
    bar.title = `[${index}] ${value ?? "未設定"}`;
  });
  metrics.textContent = `${format.format(sample.elapsed)} ns（${sample.repeat}回の中央値） · ` +
    `操作 ${format.format(state.position)} / ${format.format(sample.events.length)} · ` +
    `比較 ${format.format(state.comparisons)} · 交換 ${format.format(state.swaps)} · 書込 ${format.format(state.writes)}`;
  operation.textContent = label;
}

function done() {
  return panels.every(({ sample, state }) => state.position === sample.events.length);
}

function controls() {
  play.textContent = timer === null ? "再生" : "一時停止";
  play.disabled = done();
  step.disabled = timer !== null || done();
  reset.disabled = panels.every(({ state }) => state.position === 0) && timer === null;
}

function stop() {
  if (timer !== null) clearInterval(timer);
  timer = null;
}

function tick(batch) {
  for (const panel of panels) {
    for (let i = 0; i < batch; i++) {
      const event = advance(panel.sample, panel.state);
      if (!event) break;
      panel.event = event;
    }
    render(panel);
  }
  if (done()) {
    stop();
    status.textContent = "両方の再生が完了しました。";
  }
  controls();
}

play.addEventListener("click", () => {
  if (timer !== null) {
    stop();
    status.textContent = "一時停止中";
  } else {
    status.textContent = "再生中";
    timer = setInterval(() => tick(8), 50);
  }
  controls();
});
step.addEventListener("click", () => {
  status.textContent = "1ステップ進みました。";
  tick(1);
});
reset.addEventListener("click", () => {
  stop();
  for (const panel of panels) {
    panel.state = initialState(panel.sample);
    panel.event = null;
    render(panel);
  }
  status.textContent = "初期状態";
  controls();
});

async function read(name) {
  const response = await fetch(new URL(name, sampleRoot));
  if (!response.ok) throw new Error(`${name} を読み込めません（HTTP ${response.status}）。`);
  return response.text();
}

try {
  const samples = await Promise.all(["merge", "hybrid"].map(async algorithm => {
    const [benchmark, trace] = await Promise.all([
      read(`${algorithm}.benchmark.jsonl`), read(`${algorithm}.trace.jsonl`),
    ]);
    try {
      return loadSample(algorithm, benchmark, trace);
    } catch (error) {
      throw new Error(`${algorithm}: ${error.message}`);
    }
  }));
  checkPair(samples);
  const { n, seed, set, order } = samples[0].header;
  document.querySelector("#input").textContent =
    `${format.format(n)} 要素 · seed ${seed} · ${set} · ${order}`;
  const maximum = samples[0].initial.reduce((max, value) => Math.max(max, value), 1);
  for (const sample of samples) {
    const panel = makePanel(sample);
    panel.maximum = maximum;
    panels.push(panel);
    render(panel);
  }
  status.textContent = "初期状態";
  controls();
} catch (error) {
  status.dataset.error = "";
  status.textContent = `読み込みエラー — ${error.message}`;
}
