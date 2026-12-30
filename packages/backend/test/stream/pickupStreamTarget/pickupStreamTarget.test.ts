import { describe, expect, test, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../../src/state", () => ({
  streamState: {
    target: {} as Record<string, string[]>,
    chatIn: [] as number[],
    chatOut: [] as number[],
  },
  clientState: {
    streamClient: [] as string[],
    client: {} as Record<
      string,
      { stream: boolean; projection?: boolean; index?: number }
    >,
  },
}));

import {
  pickupChatInputTarget,
  pickupChatOutputTarget,
  pickupStreamTarget,
} from "../../../src/stream/pickupStreamTarget";
import { streamState, clientState } from "../../../src/state";

const activate = (...ids: string[]) => {
  for (const id of ids) clientState.client[id] = { stream: true };
};
const activateProject = (...ids: string[]) => {
  for (const id of ids) {
    clientState.client[id] = { stream: true, projection: true };
  }
};
const activateIndexed = (
  entries: Array<[string, number, boolean?]>,
) => {
  for (const [id, index, projection = false] of entries) {
    clientState.client[id] = { stream: true, index, projection };
    clientState.streamClient.push(id);
  }
};

describe("pickupStreamTarget", () => {
  beforeEach(() => {
    for (const k of Object.keys(streamState.target))
      delete (streamState.target as any)[k];
    streamState.chatIn = [];
    streamState.chatOut = [];
    for (const k of Object.keys(clientState.client))
      delete clientState.client[k];
    clientState.streamClient.length = 0;
    vi.spyOn(Math, "random").mockReturnValue(0);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("target に 1 件しかなければそれを返す", () => {
    activate("only");
    streamState.target.PLAYBACK = ["only"];
    expect(pickupStreamTarget("PLAYBACK")).toBe("only");
  });

  test("target に複数あればその中から無作為に 1 件", () => {
    activate("a", "b", "c");
    streamState.target.PLAYBACK = ["a", "b", "c"];
    expect(pickupStreamTarget("PLAYBACK")).toBe("a");
  });

  test("target に切断済み ID が残っていても有効な ID を返す", () => {
    activate("alive");
    clientState.streamClient.push("alive");
    streamState.target.PLAYBACK = ["dead"];
    expect(pickupStreamTarget("PLAYBACK")).toBe("alive");
  });

  test("CHAT の場合は from を除外する", () => {
    activate("a", "b");
    streamState.target.CHAT = ["a", "b"];
    expect(pickupStreamTarget("CHAT", "a")).toBe("b");
  });

  test("除外後に空になれば from を返す", () => {
    activate("a");
    streamState.target.CHAT = ["a", "a"];
    expect(pickupStreamTarget("CHAT", "a")).toBe("a");
  });

  test("target が undefined の場合は streamClient から無作為", () => {
    activate("s1", "s2");
    clientState.streamClient.push("s1", "s2");
    expect(pickupStreamTarget("MISSING")).toBe("s1");
  });

  test("target も streamClient も無ければ空文字を返す", () => {
    expect(pickupStreamTarget("MISSING")).toBe("");
  });

  test("side 指定時は許容側の target だけを候補にする", () => {
    activate("n1", "n2");
    activateProject("p1");
    streamState.target.PLAYBACK = ["n1", "n2", "p1"];

    expect(pickupStreamTarget("PLAYBACK", undefined, { side: "project" })).toBe(
      "p1",
    );
    expect(pickupStreamTarget("PLAYBACK", undefined, { side: "normal" })).toBe(
      "n1",
    );
  });

  test("side 指定時に target が逆側しかなければ streamClient の許容側へフォールバックする", () => {
    activate("n1");
    activateProject("p1");
    clientState.streamClient.push("n1", "p1");
    streamState.target.PLAYBACK = ["n1"];

    expect(pickupStreamTarget("PLAYBACK", undefined, { side: "project" })).toBe(
      "p1",
    );
  });

  test("side 指定時に from が逆側なら採用しない", () => {
    activate("n1");
    activateProject("p1");
    clientState.streamClient.push("n1", "p1");
    streamState.target.PLAYBACK = [];

    expect(pickupStreamTarget("PLAYBACK", "p1", { side: "normal" })).toBe(
      "n1",
    );
  });

  test("side 指定時に許容側の候補が無ければ空文字を返す", () => {
    activate("n1");
    clientState.streamClient.push("n1");
    streamState.target.PLAYBACK = ["n1"];

    expect(pickupStreamTarget("PLAYBACK", "n1", { side: "project" })).toBe("");
  });

  test("CHAT IN 指定時は IN の index の端末だけから選ぶ", () => {
    activateIndexed([
      ["c0", 0],
      ["c1", 1],
      ["c2", 2],
    ]);
    streamState.chatIn = [0, 2];

    expect(pickupChatInputTarget()).toBe("c0");
  });

  test("CHAT IN 候補がいなければフォールバックせず空文字を返す", () => {
    activateIndexed([
      ["c0", 0],
      ["c1", 1],
    ]);
    streamState.chatIn = [9];

    expect(pickupChatInputTarget()).toBe("");
  });

  test("CHAT OUT 指定時は OUT の index の端末だけから選び、from を優先的に除外する", () => {
    activateIndexed([
      ["c0", 0],
      ["c1", 1],
      ["c2", 2],
    ]);
    streamState.chatOut = [0, 2];

    expect(pickupChatOutputTarget("c0")).toBe("c2");
    expect(pickupChatOutputTarget("c1")).toBe("c0");
  });

  test("CHAT OUT の候補が from のみなら from を返す", () => {
    activateIndexed([["c0", 0]]);
    streamState.chatOut = [0];

    expect(pickupChatOutputTarget("c0")).toBe("c0");
  });

  test("CHAT IN/OUT と project side は AND で絞る", () => {
    activateIndexed([
      ["n0", 0],
      ["p1", 1, true],
    ]);
    streamState.chatIn = [0, 1];
    streamState.chatOut = [0, 1];

    expect(pickupChatInputTarget({ side: "project" })).toBe("p1");
    expect(pickupChatOutputTarget(undefined, { side: "normal" })).toBe("n0");
  });

  test("CHAT IN/OUT 指定時は非 active の端末を選ばず、候補が無ければ空文字を返す", () => {
    activateIndexed([["c0", 0]]);
    clientState.client.c0.stream = false;
    streamState.chatIn = [0];
    streamState.chatOut = [0];

    expect(pickupChatInputTarget()).toBe("");
    expect(pickupChatOutputTarget()).toBe("");
  });
});
