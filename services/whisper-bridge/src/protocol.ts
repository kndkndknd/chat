export type MessageEnvelope = { type: string; data: unknown };

/**
 * backend の wsServer.deserialize と同じ形式で ArrayBuffer を復元する。
 */
export const deserialize = (raw: string): MessageEnvelope =>
  JSON.parse(raw, (_key, value) => {
    if (
      value &&
      typeof value === "object" &&
      value.__type === "ArrayBuffer" &&
      typeof value.data === "string"
    ) {
      const buf = Buffer.from(value.data, "base64");
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    }
    return value;
  }) as MessageEnvelope;

/**
 * backend の IoFacade.serializeMessage と同じ形式で ArrayBuffer を送信する。
 */
export const serialize = (type: string, data: unknown): string =>
  JSON.stringify({ type, data }, (_key, value) => {
    if (value instanceof ArrayBuffer) {
      return {
        __type: "ArrayBuffer",
        data: Buffer.from(value).toString("base64"),
      };
    }
    return value;
  });
