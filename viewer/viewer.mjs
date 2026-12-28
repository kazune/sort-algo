import { advance, checkPair, initialState, loadSample } from "./replay.mjs";

const selectors = [document.querySelector("#left"), document.querySelector("#right")];
const algorithmNames = new Map([
  ["bubble", "Bubble"], ["insertion", "Insertion"], ["heap", "Heap"],
  ["quick", "Quick"], ["merge", "Merge"], ["merge-bottom-up", "Merge Bottom-up"],
  ["hybrid", "Hybrid"], ["hybrid-bottom-up", "Hybrid Bottom-up"], ["intro", "Intro"],
]);
const phaseNames = { partition: "分割", insertion: "挿入ソート", heap: "ヒープソート" };
const play = document.querySelector("#play");
const step = document.querySelector("#step");
const reset = document.querySelector("#reset");
const status = document.querySelector("#status");
const container = document.querySelector("#panels");
const sampleRoot = new URL("../samples/rand-64-seed-42/", import.meta.url);
const format = new Intl.NumberFormat("ja-JP");
let panels = [];
let timer = null;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makePanel(sample, position) {
  const section = element("section", "panel");
  const chart = element("div", "chart");
  const metrics = element("p", "metrics");
  const operation = element("p", "operation");
  const bars = [];
  const { algorithm, n } = sample.header;
  const { slots } = sample;
  const title = element("h2", "", algorithmNames.get(algorithm));
  title.id = `panel-${position}`;
  section.setAttribute("aria-labelledby", title.id);

  const regions = [[0, n, "主配列", "main-array"]];
  if (slots > n) {
    regions.push([n, slots, "補助領域", "aux"]);
  } else {
    chart.classList.add("single-region");
  }
  for (const [start, end, label, className] of regions) {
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
  return { sample, state: initialState(sample), bars, metrics, operation, event: null, phase: null, pivot: null };
}

function highlight(event, marks) {
  if (!event) return "初期状態";
  const { type, i, j, value, from, lo, hi, left, right } = event;
  switch (type) {
    case "range":
      return `処理範囲 [${lo}, ${hi})`;
    case "pivot":
      marks.set(i, "source");
      return `ピボット選択 [${i}]（${value}）`;
    case "compare":
      marks.set(i, "compare");
      if (j !== null) marks.set(j, "compare");
      return `比較 [${i}] の ${left} と ${j === null ? "退避値" : `[${j}]`} の ${right}`;
    case "swap":
      marks.set(i, "write");
      marks.set(j, "write");
      return `交換 [${i}] ↔ [${j}]`;
    case "write":
      if (Number.isInteger(from)) marks.set(from, "source");
      marks.set(i, "write");
      return `書き込み ${from === undefined ? "" : from === null ? "退避値 → " : `[${from}] → `}[${i}]（${value}）`;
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
  metrics.textContent = `${format.format(sample.elapsed)} ns（${sample.batches}組の中央値） · ` +
    `操作 ${format.format(state.position)} / ${format.format(sample.events.length)} · ` +
    `比較 ${format.format(state.comparisons)} · 交換 ${format.format(state.swaps)} · 書込 ${format.format(state.writes)}`;
  const phase = panel.phase ? `${phaseNames[panel.phase]} · ` : "";
  const pivot = panel.pivot === null ? "" : ` · ピボット値 ${panel.pivot}`;
  operation.textContent = phase + label + pivot;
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
      if (event.type === "range") {
        panel.phase = event.phase ?? null;
        panel.pivot = null;
      } else if (event.type === "pivot") {
        panel.pivot = event.value;
      }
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
    panel.phase = null;
    panel.pivot = null;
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
  const samples = await Promise.all([...algorithmNames.keys()].map(async algorithm => {
    const [benchmark, trace] = await Promise.all([
      read(`${algorithm}.benchmark.jsonl`), read(`${algorithm}.trace.jsonl`),
    ]);
    try {
      return loadSample(algorithm, benchmark, trace);
    } catch (error) {
      throw new Error(`${algorithm}: ${error.message}`);
    }
  }));
  for (const sample of samples) checkPair([samples[0], sample]);
  const { n, seed, set, order } = samples[0].header;
  document.querySelector("#input").textContent =
    `${format.format(n)} 要素 · seed ${seed} · ${set} · ${order}`;
  const maximum = samples[0].initial.reduce((max, value) => Math.max(max, value), 1);
  const byAlgorithm = new Map(samples.map(sample => [sample.header.algorithm, sample]));
  function selectPair() {
    stop();
    container.replaceChildren();
    panels = selectors.map((selector, index) => {
      const panel = makePanel(byAlgorithm.get(selector.value), index);
      panel.maximum = maximum;
      render(panel);
      return panel;
    });
    status.textContent = "初期状態";
    controls();
  }
  selectors.forEach((selector, index) => {
    for (const [algorithm, name] of algorithmNames) {
      const option = element("option", "", name);
      option.value = algorithm;
      selector.append(option);
    }
    selector.value = index === 0 ? "merge" : "hybrid";
    selector.addEventListener("change", selectPair);
    selector.disabled = false;
  });
  selectPair();
} catch (error) {
  status.dataset.error = "";
  status.textContent = `読み込みエラー — ${error.message}`;
}
