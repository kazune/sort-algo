import { applyFullEvent, fullSample, requireValid, validateFullResult } from "./replay.mjs";
import { compressedRecords } from "./zstd-stream.mjs";

export async function openFullStream(algorithm, benchmark, body, Decompress) {
  const source = compressedRecords(body, Decompress);
  try {
    const { value: header } = await source.next();
    requireValid(header?.n === 10000 && header.seed === 42 &&
      header.set === "rand" && header.order === "generated",
    "1万要素トレースの入力条件が不正です。");
    const { value: initial } = await source.next();
    return { ...fullSample(algorithm, benchmark, header, initial, 5), source };
  } catch (error) {
    await source.return().catch(() => {});
    throw error;
  }
}

export async function advanceFullStream(sample, state) {
  if (state.result) return null;
  const { value: event } = await sample.source.next();
  requireValid(event, "トレースの末尾に result がありません。");
  if (event.type === "result") {
    validateFullResult(sample, state, event);
    requireValid((await sample.source.next()).done, "result の後にレコードがあります。");
    state.result = event;
    return null;
  }
  applyFullEvent(sample, state, event);
  return event;
}
