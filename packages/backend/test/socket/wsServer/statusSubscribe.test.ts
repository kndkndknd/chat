import { afterEach, describe, expect, test } from "vitest";
import http from "http";
import type { AddressInfo } from "net";
import WebSocket from "ws";
import { wsServer } from "../../../src/socket/wsServer";
import { flagState } from "../../../src/state";
import { ioState } from "../../../src/state/states/ioState";
import type { StatusSnapshot } from "../../../src/cmd/status";

type Envelope = { type: string; data?: any };

const waitFor = async (
  predicate: () => boolean,
  timeoutMs = 2000,
): Promise<void> => {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("waitFor timeout");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const openWs = async (url: string) => {
  const ws = new WebSocket(url);
  const messages: Envelope[] = [];
  ws.on("message", (raw) => {
    messages.push(JSON.parse(raw.toString()));
  });
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, messages };
};

describe("wsServer status subscribe", () => {
  let server: http.Server | null = null;
  const sockets: WebSocket[] = [];
  const originalMute = flagState.mute;

  afterEach(async () => {
    flagState.mute = originalMute;
    for (const ws of sockets.splice(0)) {
      ws.close();
    }
    if (server) {
      const target = server;
      server = null;
      await new Promise<void>((resolve) => target.close(() => resolve()));
    }
  });

  test("購読直後に statusFromServer が届き、変化時に再送され、observer は broadcast を受けない", async () => {
    server = http.createServer();
    wsServer(server);
    await new Promise<void>((resolve) =>
      server!.listen(0, "127.0.0.1", () => resolve()),
    );
    const port = (server.address() as AddressInfo).port;
    const url = `ws://127.0.0.1:${port}/ws`;

    const observer = await openWs(url);
    const normal = await openWs(url);
    sockets.push(observer.ws, normal.ws);

    observer.ws.send(JSON.stringify({ type: "statusSubscribeFromClient" }));
    await waitFor(() =>
      observer.messages.some((m) => m.type === "statusFromServer"),
    );
    const first = observer.messages.find(
      (m) => m.type === "statusFromServer",
    )!.data as StatusSnapshot;
    expect(first.revision).toBeGreaterThanOrEqual(1);
    expect(first.global.mute).toBe(false);

    // observer は通常 broadcast を受け取らない。通常クライアントには届く。
    ioState.io?.emit("testBroadcastFromServer", { ok: true });
    await waitFor(() =>
      normal.messages.some((m) => m.type === "testBroadcastFromServer"),
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(
      observer.messages.some((m) => m.type === "testBroadcastFromServer"),
    ).toBe(false);

    // 状態変化後に次の statusFromServer が届く。
    flagState.mute = true;
    await waitFor(
      () =>
        observer.messages.filter((m) => m.type === "statusFromServer").length >=
        2,
    );
    const updates = observer.messages.filter(
      (m) => m.type === "statusFromServer",
    );
    const latest = updates[updates.length - 1].data as StatusSnapshot;
    expect(latest.revision).toBeGreaterThan(first.revision);
    expect(latest.global.mute).toBe(true);
  });
});
