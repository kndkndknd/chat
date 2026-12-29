import { describe, expect, test } from "vitest";
import { deserialize, serialize } from "../src/protocol";

describe("protocol", () => {
  test("ArrayBuffer を backend と同形式で serialize/deserialize できる", () => {
    const audio = new Uint8Array([1, 2, 3, 4]).buffer;
    const raw = serialize("sttAudioFromServer", {
      clientId: "c1",
      audio,
      sampleRate: 44100,
    });
    const parsed = JSON.parse(raw);
    expect(parsed.data.audio.__type).toBe("ArrayBuffer");

    const message = deserialize(raw);
    expect(message.type).toBe("sttAudioFromServer");
    const data = message.data as {
      clientId: string;
      audio: ArrayBuffer;
      sampleRate: number;
    };
    expect(data.clientId).toBe("c1");
    expect(data.sampleRate).toBe(44100);
    expect(data.audio.byteLength).toBe(4);
    expect(new Uint8Array(data.audio)).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  test("通常の JSON もそのまま復元する", () => {
    const message = deserialize(
      JSON.stringify({ type: "connected", data: { id: "bridge-1" } }),
    );
    expect(message).toEqual({ type: "connected", data: { id: "bridge-1" } });
  });
});
