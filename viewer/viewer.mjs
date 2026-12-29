import { advance, checkPair, initialState, loadSample, requireValid } from "./replay.mjs";
import { advanceFiltered, openFiltered } from "./filtered.mjs";
import { advanceFullStream, openFullStream } from "./full-stream.mjs";
import { drawRegion, pointIndex } from "./full-chart.mjs";
import { eventTarget, playbackDurations } from "./playback.mjs";
import { countTraceEvents } from "./zstd-stream.mjs";
import { loadProfile } from "./profile.mjs";

const selectors = [document.querySelector("#left"), document.querySelector("#right")];
const algorithmNames = new Map([
  ["bubble", "Bubble"], ["insertion", "Insertion"], ["heap", "Heap"],
  ["quick", "Quick"], ["merge", "Merge"], ["merge-bottom-up", "Merge Bottom-up"],
  ["hybrid", "Hybrid"], ["hybrid-bottom-up", "Hybrid Bottom-up"], ["intro", "Intro"],
]);
const phaseNames = { partition: "分割", insertion: "挿入ソート", heap: "ヒープソート" };
const size = document.querySelector("#size");
const zoom = document.querySelector("#zoom");
const offset = document.querySelector("#offset");
const zoomControls = document.querySelector("#zoom-controls");
const play = document.querySelector("#play");
const step = document.querySelector("#step");
const reset = document.querySelector("#reset");
const status = document.querySelector("#status");
const container = document.querySelector("#panels");
const input = document.querySelector("#input");
const format = new Intl.NumberFormat("ja-JP");
let panels = [];
let active;
let loading = true;
let playing = false;
let busy = false;
let scheduled;
let elapsed = 0;
let clockStarted = 0;
let waiting = false;
const eventCounts = new Map();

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
  const plots = [];
  const state = initialState(sample);
  const useCanvas = Boolean(sample.source && !sample.indices);
  const { algorithm, n } = sample.header;
  const { slots } = sample;
  const title = element("h2", "", algorithmNames.get(algorithm));
  title.id = `panel-${position}`;
  section.setAttribute("aria-labelledby", title.id);

  const regions = [[0, sample.indices?.length ?? n,
    sample.indices ? "追跡セル" : "主配列", "main-array"]];
  if (!sample.indices && slots > n) {
    regions.push([n, slots, "補助領域", "aux"]);
  } else {
    chart.classList.add("single-region");
  }
  if (useCanvas) chart.classList.add("full-chart");
  for (const [start, end, title, className] of regions) {
    const region = element("div", className);
    const label = element("span", "region-label");
    if (useCanvas) {
      const canvas = element("canvas");
      const plot = { canvas, label, title, base: start, color: start === 0 ? "main" : "aux" };
      canvas.setAttribute("aria-label", title);
      canvas.addEventListener("pointermove", event => {
        const index = pointIndex(plot, event.clientX);
        if (index !== null) canvas.title = `[${index}] ${state.array[index] ?? "未設定"}`;
      });
      region.append(label, canvas);
      plots.push(plot);
    } else {
      const grid = element("div", "bars");
      grid.setAttribute("aria-hidden", "true");
      for (let index = start; index < end; index++) {
        const bar = element("div", "bar");
        grid.append(bar);
        bars.push(bar);
      }
      const range = sample.indices ? "（元の添字）" : `${start}–${end - 1}`;
      label.textContent = `${title} ${range}`;
      region.append(label, grid);
    }
    chart.append(region);
  }

  section.append(title, metrics, chart, operation);
  container.append(section);
  return { sample, state, bars, plots, metrics, operation, event: null, phase: null, pivot: null };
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
  const { sample, state, bars, plots, metrics, operation } = panel;
  const marks = new Map();
  const label = highlight(panel.event, marks);
  bars.forEach((bar, position) => {
    const index = sample.indices?.[position] ?? position;
    const value = state.array[position];
    bar.style.height = value === null ? "0" : `max(2px, ${value / panel.maximum * 100}%)`;
    bar.dataset.highlight = marks.get(index) ?? "";
    bar.title = `[${index}] ${value ?? "未設定"}`;
  });
  for (const plot of plots) {
    drawRegion(plot, state.array, marks, Number(offset.value), Number(zoom.value), panel.maximum);
  }
  const progress = `${format.format(state.position)} / ${format.format(sample.totalEvents)}`;
  const timing = sample.profile ? " · 区間計測あり" : "";
  const counts = state.result ?? state;
  metrics.textContent = `${format.format(sample.elapsed)} ns（${sample.batches}組の中央値）${timing} · ` +
    `${sample.indices ? "表示操作" : "操作"} ${progress} · ` +
    `${sample.indices ? (state.result ? "全体 " : "表示分 ") : ""}` +
    `比較 ${format.format(counts.comparisons)} · 交換 ${format.format(counts.swaps)} · 書込 ${format.format(counts.writes)}`;
  const phase = panel.phase ? `${phaseNames[panel.phase]} · ` : "";
  const pivot = panel.pivot === null ? "" : ` · ピボット値 ${panel.pivot}`;
  operation.textContent = phase + label + pivot;
}

function done() {
  return panels.every(({ sample, state }) => sample.source ?
    Boolean(state.result) : state.position === sample.events.length);
}

function controls() {
  play.textContent = playing ? "一時停止" : "再生";
  play.disabled = loading || (!playing && (busy || done()));
  step.disabled = loading || playing || busy || done();
  reset.disabled = loading || (panels.length > 0 &&
    panels.every(({ state }) => state.position === 0) && !playing && !busy && !status.hasAttribute("data-error"));
}

function errorStatus(error) {
  playing = false;
  status.dataset.error = "";
  status.textContent = `読み込みエラー — ${error.message}`;
}

async function nextEvent(panel) {
  const { sample, state } = panel;
  return sample.indices ? advanceFiltered(sample, state) :
    sample.source ? advanceFullStream(sample, state) : advance(sample, state);
}

function schedule(session) {
  clockStarted = performance.now();
  scheduled = setTimeout(() => void tick(session, true), 16);
}

async function tick(session, automatic) {
  if (session !== active || loading || busy || (automatic && !playing)) return;
  busy = true;
  if (automatic && !waiting) elapsed += performance.now() - clockStarted;
  controls();

  try {
    const caughtUp = await Promise.all(panels.map(async panel => {
      const { sample, state } = panel;
      const target = automatic ? eventTarget(sample.totalEvents, panel.duration, elapsed, sample.profile) :
        Math.min(state.position + 1, sample.totalEvents);
      const limit = Math.min(target, state.position + 4096);
      const running = () => session === active && (!automatic || playing);
      while (state.position < limit && running()) {
        const event = await nextEvent(panel);
        if (session !== active) return false;
        requireValid(event, "トレースが事前に数えた件数より短くなっています。");
        panel.event = event;
        if (event.type === "range") {
          panel.phase = event.phase ?? null;
          panel.pivot = null;
        } else if (event.type === "pivot") {
          panel.pivot = event.value;
        }
      }
      if (state.position === sample.totalEvents && sample.source && !state.result && running()) {
        requireValid(!await nextEvent(panel), "トレースが事前に数えた件数を超えています。");
      }
      if (session === active) render(panel);
      return state.position >= target;
    }));
    if (session !== active) return;
    if (automatic) waiting = !caughtUp.every(Boolean);
    if (done()) {
      playing = false;
      status.textContent = "両方の再生が完了しました。";
    } else if (!automatic) {
      status.textContent = "1ステップ進みました。";
    }
  } catch (error) {
    if (session !== active) return;
    session.abort();
    errorStatus(error);
    panels = [];
  } finally {
    if (session === active) {
      busy = false;
      controls();
      if (playing) schedule(session);
    }
  }
}

play.addEventListener("click", () => {
  clearTimeout(scheduled);
  if (playing && !busy && !waiting) elapsed += performance.now() - clockStarted;
  playing = !playing;
  status.textContent = playing ? "再生中" : "一時停止中";
  controls();
  if (playing) schedule(active);
});
step.addEventListener("click", () => void tick(active, false));
reset.addEventListener("click", () => void selectPair());

async function read(root, name, signal) {
  const response = await fetch(new URL(name, root), { signal });
  if (!response.ok) throw new Error(`${name} を読み込めません（HTTP ${response.status}）。`);
  return response;
}

async function readProfile(root, algorithm, signal) {
  const name = `${algorithm}.profile.jsonl`;
  const response = await fetch(new URL(name, root), { signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${name} を読み込めません（HTTP ${response.status}）。`);
  return response.text();
}

async function selectPair() {
  clearTimeout(scheduled);
  active?.abort();
  const session = new AbortController();
  active = session;
  playing = false;
  busy = false;
  loading = true;
  elapsed = 0;
  waiting = false;
  panels = [];
  delete status.dataset.error;
  status.textContent = "サンプルを読み込み中…";
  input.textContent = "";
  container.replaceChildren();
  controls();

  const full = size.value === "10000-full";
  const large = size.value !== "64";
  zoomControls.hidden = !full;
  selectors.forEach((selector, index) => {
    for (const option of selector.options) {
      option.disabled = full && (option.value === "bubble" || option.value === "insertion");
    }
    if (selector.selectedOptions[0]?.disabled) selector.value = index === 0 ? "merge" : "hybrid";
  });
  const root = new URL(`../samples/rand-${large ? 10000 : 64}-seed-42/`, import.meta.url);
  try {
    let decoder;
    if (large) {
      try {
        ({ Decompress: decoder } = await import("https://esm.sh/fzstd@0.1.1"));
        requireValid(typeof decoder === "function", "Decompress が見つかりません。");
      } catch (error) {
        throw new Error(`CDN から Zstandard デコーダーを読み込めません。 ${error.message}`);
      }
    }
    if (session !== active) return;
    const traceSuffix = full ? "trace.full.jsonl.zst" : large ? "trace.filtered.jsonl.zst" : "trace.jsonl";
    const pendingCounts = new Map();
    const samples = await Promise.all(selectors.map(async selector => {
      const algorithm = selector.value;
      const name = `${algorithm}.${traceSuffix}`;
      const benchmarkPromise = read(root, `${algorithm}.benchmark.jsonl`, session.signal)
        .then(response => response.text());
      if (!large) {
        const [benchmark, trace] = await Promise.all([
          benchmarkPromise, read(root, name, session.signal).then(response => response.text()),
        ]);
        const sample = loadSample(algorithm, benchmark, trace);
        return { ...sample, totalEvents: sample.events.length };
      }

      const key = new URL(name, root).href;
      let total = eventCounts.get(key);
      if (total === undefined) {
        if (!pendingCounts.has(key)) {
          pendingCounts.set(key, read(root, name, session.signal).then(response => {
            requireValid(response.body, "圧縮トレースをストリームとして読み込めません。");
            return countTraceEvents(response.body, decoder, !full);
          }));
        }
        const [count] = await Promise.all([pendingCounts.get(key), benchmarkPromise]);
        eventCounts.set(key, count);
        total = count;
      }
      const [benchmark, trace, profileText] = await Promise.all([
        benchmarkPromise, read(root, name, session.signal),
        full ? readProfile(root, algorithm, session.signal) : null,
      ]);
      requireValid(trace.body, "圧縮トレースをストリームとして読み込めません。");
      const sample = await (full ? openFullStream(algorithm, benchmark, trace.body, decoder) :
        openFiltered(algorithm, benchmark, trace.body, decoder));
      const profile = profileText === null ? null : loadProfile(profileText, sample.header, total);
      return { ...sample, totalEvents: total, profile };
    }));
    if (session !== active) return;
    checkPair(samples);
    const { n, seed, set, order } = samples[0].header;
    input.textContent = `${format.format(n)} 要素 · seed ${seed} · ${set} · ${order}`;
    const maximum = large ? 32767 : Math.max(1, ...samples[0].initial);
    const durations = playbackDurations(samples.map(sample => sample.elapsed));
    panels = samples.map((sample, index) => {
      const panel = makePanel(sample, index);
      panel.maximum = maximum;
      panel.duration = durations[index];
      render(panel);
      return panel;
    });
    status.textContent = "初期状態";
  } catch (error) {
    if (session === active) {
      session.abort();
      errorStatus(error);
    }
  } finally {
    if (session === active) {
      loading = false;
      controls();
    }
  }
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
function redrawFullCharts() {
  for (const panel of panels) {
    if (panel.plots.length) render(panel);
  }
}

zoom.addEventListener("change", () => {
  offset.max = String(10000 - Number(zoom.value));
  offset.value = String(Math.min(Number(offset.value), Number(offset.max)));
  offset.disabled = offset.max === "0";
  redrawFullCharts();
});
offset.addEventListener("input", redrawFullCharts);
window.addEventListener("resize", redrawFullCharts);
size.addEventListener("change", selectPair);
void selectPair();
