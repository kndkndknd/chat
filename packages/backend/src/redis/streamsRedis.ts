import { redis } from "./client";
import { buffStateType } from "../../../../types";
import { getMaskedBaseStream } from "../faceMask/streamName";

const KEYS_SET = "streams:keys";

export function buffKey(name: string) {
  return `streams:${name}:buff`;
}
export function indexKey(name: string) {
  return `streams:${name}:index`;
}
export function metaKey(name: string) {
  return `streams:${name}:meta`;
}
export function recordCursorKey(name: string, recordIndex: number) {
  return `streams:${name}:recordCursor:${recordIndex}`;
}
export function recorderCursorKey(name: string, recorderIndex: number) {
  return `streams:${name}:recorderCursor:${recorderIndex}`;
}

// main の buff リストと同順で、各エントリの recordIndex / recorderIndex /
// timestamp だけを保持する軽量メタデータ。音声 base64 をパースせずに
// 「特定端末が録音した位置」「特定録音セッションの位置」を引くために使う。
export type streamMetaType = {
  recordIndex: number;
  recorderIndex: number;
  timestamp: number;
};

export function serializeStreamMeta(
  buff: { recordIndex?: number; recorderIndex?: number; timestamp?: number },
): string {
  return JSON.stringify({
    r: buff.recordIndex ?? -1,
    c: buff.recorderIndex ?? -1,
    t: buff.timestamp ?? 0,
  });
}

export function parseStreamMeta(raw: string): streamMetaType {
  try {
    const obj = JSON.parse(raw);
    return {
      recordIndex: typeof obj.r === "number" ? obj.r : -1,
      recorderIndex: typeof obj.c === "number" ? obj.c : -1,
      timestamp: typeof obj.t === "number" ? obj.t : 0,
    };
  } catch {
    return { recordIndex: -1, recorderIndex: -1, timestamp: 0 };
  }
}

export function positionsByMeta(
  meta: streamMetaType[],
  field: "recordIndex" | "recorderIndex",
  value: number,
): number[] {
  const items: { idx: number; timestamp: number }[] = [];
  meta.forEach((m, idx) => {
    if (m[field] === value) {
      items.push({ idx, timestamp: m.timestamp });
    }
  });
  items.sort((a, b) => a.timestamp - b.timestamp || a.idx - b.idx);
  return items.map((x) => x.idx);
}

export function serializeStream(buff: buffStateType): string {
  const audioB64 = Buffer.from(buff.audio).toString("base64");
  return JSON.stringify({
    source: buff.source,
    audio: audioB64,
    video: buff.video,
    bufferSize: buff.bufferSize,
    duration: buff.duration,
    from: buff.from,
    floating: buff.floating,
    filter: buff.filter,
    timestamp: buff.timestamp,
    recordIndex: buff.recordIndex,
    recorderIndex: buff.recorderIndex,
    id: buff.id,
  });
}

const toBuffState = (obj: any, video: unknown): buffStateType => {
  const buf = Buffer.from(obj.audio, "base64");
  return {
    source: obj.source,
    audio: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer,
    video: video as string,
    bufferSize: obj.bufferSize,
    duration: obj.duration,
    from: obj.from,
    floating: obj.floating,
    filter: obj.filter,
    timestamp: obj.timestamp,
    recordIndex: obj.recordIndex,
    recorderIndex: obj.recorderIndex,
    id: obj.id,
  };
};

export function deserializeStream(raw: string): buffStateType {
  const obj = JSON.parse(raw);
  return toBuffState(obj, obj.video);
}

const deserializeStreamFor = (
  raw: string,
  useMaskedVideo: boolean,
): buffStateType => {
  const obj = JSON.parse(raw);
  const video =
    useMaskedVideo &&
    typeof obj.maskedVideo === "string" &&
    obj.maskedVideo.length > 0
      ? obj.maskedVideo
      : obj.video;
  return toBuffState(obj, video);
};

const resolveBaseStream = (name: string): string =>
  getMaskedBaseStream(name) ?? name;

export const streamsRedis = {
  async hasKey(name: string): Promise<boolean> {
    return (await redis.sismember(KEYS_SET, name)) === 1;
  },

  async getAllKeys(): Promise<string[]> {
    return redis.smembers(KEYS_SET);
  },

  async initKey(name: string): Promise<void> {
    await redis.sadd(KEYS_SET, name);
    if ((await redis.exists(indexKey(name))) === 0) {
      await redis.set(indexKey(name), 0);
    }
  },

  async push(name: string, buff: buffStateType): Promise<void> {
    const withTs = buff.timestamp !== undefined ? buff : { ...buff, timestamp: Date.now() };
    // main リストとメタデータを同じ内容で追記する。片方だけ失敗した場合は
    // 長さ不一致になるので、次回 lookup 時に ensureMeta が再構築する。
    await Promise.all([
      redis.rpush(buffKey(name), serializeStream(withTs)),
      redis.rpush(metaKey(name), serializeStreamMeta(withTs)),
    ]);
  },

  async pushBatch(name: string, buffs: buffStateType[]): Promise<void> {
    if (buffs.length === 0) return;
    const now = Date.now();
    const withTs = buffs.map((b) =>
      b.timestamp !== undefined ? b : { ...b, timestamp: now },
    );
    await Promise.all([
      redis.rpush(buffKey(name), ...withTs.map(serializeStream)),
      redis.rpush(metaKey(name), ...withTs.map(serializeStreamMeta)),
    ]);
  },

  async get(name: string, index: number): Promise<buffStateType | null> {
    const base = getMaskedBaseStream(name);
    const raw = await redis.lindex(buffKey(base ?? name), index);
    return raw !== null ? deserializeStreamFor(raw, base !== null) : null;
  },

  // 生JSONをそのまま返す。顔マスクでは audio の Base64 を
  // ArrayBuffer へ変換し直さず、別フィールドへ保存するために使う。
  async getRaw(name: string, index: number): Promise<string | null> {
    return redis.lindex(buffKey(resolveBaseStream(name)), index);
  },

  // マスク済みJPEGと処理状態を元の video とは別フィールドへ保存する。
  // 元の video は変更しない。video が null のときは maskedVideo を消し、
  // 顔0件などの処理済み状態だけを記録する。
  // リスト長は変えないため、meta の位置対応は維持される。
  async setMaskedVideo(
    name: string,
    index: number,
    video: string | null,
    status: "masked" | "no_face" = "masked",
  ): Promise<void> {
    const target = resolveBaseStream(name);
    const raw = await redis.lindex(buffKey(target), index);
    if (raw === null) {
      throw new Error(`stream entry not found: ${name}[${index}]`);
    }
    const obj = JSON.parse(raw);
    if (video !== null) {
      obj.maskedVideo = video;
    } else {
      delete obj.maskedVideo;
    }
    obj.faceMaskStatus = status;
    await redis.lset(buffKey(target), index, JSON.stringify(obj));
  },

  // マスク済みデータだけを削除し、元エントリと video は残す。
  // 長いリストでも全件を一度にメモリへ載せないよう分割して読む。
  async clearMaskedFields(name: string): Promise<void> {
    const target = resolveBaseStream(name);
    const CHUNK = 1000;
    for (let offset = 0; ; offset += CHUNK) {
      const raws = await redis.lrange(
        buffKey(target),
        offset,
        offset + CHUNK - 1,
      );
      for (let i = 0; i < raws.length; i++) {
        const index = offset + i;
        let obj: any;
        try {
          obj = JSON.parse(raws[i]);
        } catch {
          continue;
        }
        if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
          continue;
        }
        let changed = false;
        for (const field of ["maskedVideo", "faceMaskStatus", "faceMasked"]) {
          if (Object.prototype.hasOwnProperty.call(obj, field)) {
            delete obj[field];
            changed = true;
          }
        }
        if (changed) {
          await redis.lset(buffKey(target), index, JSON.stringify(obj));
        }
      }
      if (raws.length < CHUNK) break;
    }
  },

  async getLength(name: string): Promise<number> {
    return redis.llen(buffKey(resolveBaseStream(name)));
  },

  async shift(name: string): Promise<buffStateType | null> {
    const raw = await redis.lpop(buffKey(name));
    return raw !== null ? deserializeStream(raw) : null;
  },

  async clear(name: string): Promise<void> {
    const maskedBase = getMaskedBaseStream(name);
    if (maskedBase !== null) {
      await this.clearMaskedFields(maskedBase);
      return;
    }
    await Promise.all([
      redis.del(buffKey(name)),
      redis.del(metaKey(name)),
    ]);
  },

  async getRandom(name: string): Promise<buffStateType | null> {
    const target = resolveBaseStream(name);
    const len = await redis.llen(buffKey(target));
    if (len === 0) return null;
    return this.get(name, Math.floor(Math.random() * len));
  },

  // Index
  async getIndex(name: string): Promise<number> {
    const val = await redis.get(indexKey(name));
    return val !== null ? parseInt(val, 10) : 0;
  },

  async setIndex(name: string, val: number): Promise<void> {
    await redis.set(indexKey(name), val);
  },

  async incrementIndex(name: string): Promise<number> {
    return redis.incr(indexKey(name));
  },

  async initDefaultKeys(): Promise<void> {
    const defaultKeys = ["PLAYBACK", "TIMELAPSE", "INTERNET", "EMPTY"];
    for (const key of defaultKeys) {
      await this.initKey(key);
    }
  },

  async findClosestByTimestamp(
    name: string,
    timestamp: number,
  ): Promise<{ entry: buffStateType; firstIndex: number } | null> {
    const base = getMaskedBaseStream(name);
    const raws = await redis.lrange(buffKey(base ?? name), 0, -1);
    if (raws.length === 0) return null;
    const entries = raws.map((raw) => deserializeStreamFor(raw, base !== null));
    if (entries.every((e) => e.timestamp === undefined)) return null;

    let closestDiff = Infinity;
    let closestTs: number | undefined;
    for (const entry of entries) {
      if (entry.timestamp === undefined) continue;
      const diff = Math.abs(entry.timestamp - timestamp);
      if (diff < closestDiff) {
        closestDiff = diff;
        closestTs = entry.timestamp;
      }
    }

    const firstIndex = entries.findIndex((e) => e.timestamp === closestTs);
    return { entry: entries[firstIndex], firstIndex };
  },

  // recordIndex 単位の送出カーソル（次に送出する positions の序数）
  async getRecordCursor(name: string, recordIndex: number): Promise<number> {
    const val = await redis.get(recordCursorKey(name, recordIndex));
    return val !== null ? parseInt(val, 10) : 0;
  },

  async setRecordCursor(
    name: string,
    recordIndex: number,
    val: number,
  ): Promise<void> {
    await redis.set(recordCursorKey(name, recordIndex), val);
  },

  // recorderIndex（録音した端末 index）単位の送出カーソル
  async getRecorderCursor(name: string, recorderIndex: number): Promise<number> {
    const val = await redis.get(recorderCursorKey(name, recorderIndex));
    return val !== null ? parseInt(val, 10) : 0;
  },

  async setRecorderCursor(
    name: string,
    recorderIndex: number,
    val: number,
  ): Promise<void> {
    await redis.set(recorderCursorKey(name, recorderIndex), val);
  },

  // main リストと meta リストの長さが一致していることを保証する。
  // 旧データ（meta 未作成）や手動スクリプトで main を書き換えた場合は
  // ここで一度だけ meta を再構築する。
  async ensureMeta(name: string): Promise<void> {
    const target = resolveBaseStream(name);
    const [buffLen, metaLen] = await Promise.all([
      redis.llen(buffKey(target)),
      redis.llen(metaKey(target)),
    ]);
    if (buffLen === metaLen) return;
    if (buffLen === 0) {
      if (metaLen > 0) await redis.del(metaKey(target));
      return;
    }
    await this.rebuildMeta(target);
  },

  async rebuildMeta(name: string): Promise<void> {
    const target = resolveBaseStream(name);
    const raws = await redis.lrange(buffKey(target), 0, -1);
    const metas = raws.map((raw) => {
      try {
        const obj = JSON.parse(raw);
        return serializeStreamMeta({
          recordIndex: obj.recordIndex,
          recorderIndex: obj.recorderIndex,
          timestamp: obj.timestamp,
        });
      } catch {
        return serializeStreamMeta({});
      }
    });
    // 再構築中の push と競合した場合は長さ不一致が残るので、次回また再構築される。
    await redis.del(metaKey(target));
    const CHUNK = 1000;
    for (let i = 0; i < metas.length; i += CHUNK) {
      await redis.rpush(metaKey(target), ...metas.slice(i, i + CHUNK));
    }
    console.log(`[streamsRedis] rebuilt meta: ${target} (${metas.length} entries)`);
  },

  async readMeta(name: string): Promise<streamMetaType[]> {
    const target = resolveBaseStream(name);
    await this.ensureMeta(target);
    const raws = await redis.lrange(metaKey(target), 0, -1);
    return raws.map(parseStreamMeta);
  },

  // recordIndex を持つエントリの {recordIndex, timestamp} 一覧を返す
  async getRecordIndexEntries(
    name: string,
  ): Promise<{ recordIndex: number; timestamp: number }[]> {
    const meta = await this.readMeta(name);
    return meta
      .filter((m) => m.recordIndex >= 0)
      .map((m) => ({ recordIndex: m.recordIndex, timestamp: m.timestamp }));
  },

  // 保存済みバッファの最大 recordIndex を返す。1件も無ければ null。
  async getMaxRecordIndex(name: string): Promise<number | null> {
    const entries = await this.getRecordIndexEntries(name);
    if (entries.length === 0) return null;
    let max = entries[0].recordIndex;
    for (const e of entries) {
      if (e.recordIndex > max) max = e.recordIndex;
    }
    return max;
  },

  // recordIndex に一致するバッファのリスト位置をタイムスタンプ昇順で返す
  async getPositionsByRecordIndex(
    name: string,
    recordIndex: number,
  ): Promise<number[]> {
    const meta = await this.readMeta(name);
    return positionsByMeta(meta, "recordIndex", recordIndex);
  },

  // recorderIndex（録音した端末 index）に一致するバッファのリスト位置を
  // タイムスタンプ昇順で返す。`PLAYBACK <client index>` の絞り込みに使う。
  async getPositionsByRecorderIndex(
    name: string,
    recorderIndex: number,
  ): Promise<number[]> {
    const meta = await this.readMeta(name);
    return positionsByMeta(meta, "recorderIndex", recorderIndex);
  },
};

// Chats (buffStateType queue)
export const chatsRedis = {
  async push(buffer: buffStateType): Promise<void> {
    const audioB64 = Buffer.from(buffer.audio).toString("base64");
    const now = Date.now();
    const entry = JSON.stringify({
      source: buffer.source,
      video: buffer.video,
      audio: audioB64,
      bufferSize: buffer.bufferSize,
      duration: buffer.duration,
      from: buffer.from,
      floating: buffer.floating,
      filter: buffer.filter,
      timestamp: buffer.timestamp ?? now,
    });
    await redis.rpush("chats", entry);
  },

  async shift(): Promise<buffStateType | null> {
    const raw = await redis.lpop("chats");
    if (!raw) return null;
    return deserializeChat(raw);
  },

  async length(): Promise<number> {
    return redis.llen("chats");
  },

  async get(index: number): Promise<buffStateType | null> {
    const raw = await redis.lindex("chats", index);
    if (!raw) return null;
    return deserializeChat(raw);
  },
};

export const countersRedis = {
  async increment(key: string): Promise<number> {
    return redis.incr(`counters:${key}`);
  },

  async get(key: string): Promise<number> {
    const val = await redis.get(`counters:${key}`);
    return val !== null ? parseInt(val, 10) : 0;
  },
};

export function deserializeChat(raw: string): buffStateType {
  const obj = JSON.parse(raw);
  const buf = Buffer.from(obj.audio, "base64");
  return {
    source: obj.source,
    video: obj.video,
    audio: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer,
    bufferSize: obj.bufferSize,
    duration: obj.duration,
    from: obj.from,
    floating: obj.floating,
    filter: obj.filter,
    timestamp: obj.timestamp,
  };
}
