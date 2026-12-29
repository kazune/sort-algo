import { requireValid } from "./replay.mjs";

export async function* compressedRecords(body, Decompress) {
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

export async function countTraceEvents(body, Decompress, filtered) {
  const source = compressedRecords(body, Decompress);
  try {
    const { value: header } = await source.next();
    requireValid(header?.type === (filtered ? "filtered-header" : "header"),
      "トレースのヘッダーが不正です。");
    if (!filtered) {
      const { value: initial } = await source.next();
      requireValid(initial?.type === "initial", "初期配列が不正です。");
    }
    let events = 0;
    for await (const record of source) {
      if (record.type === "result") {
        requireValid(record.sorted === true && (!filtered || record.visible_events === events),
          "トレースの件数または終了結果が不正です。");
        requireValid((await source.next()).done, "result の後にレコードがあります。");
        return events;
      }
      requireValid(["compare", "swap", "write", "range", "pivot"].includes(record.type),
        "不明な操作イベントです。");
      events++;
    }
    throw new Error("トレースの末尾に result がありません。");
  } finally {
    await source.return().catch(() => {});
  }
}
