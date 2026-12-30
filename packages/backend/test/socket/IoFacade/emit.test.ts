import { describe, expect, test, vi } from "vitest";
import WebSocket from "ws";
import { IoFacade } from "../../../src/socket/IoFacade";

const makeOpenWs = () =>
  ({
    readyState: WebSocket.OPEN,
    send: vi.fn(),
  }) as unknown as WebSocket;

describe("IoFacade observer", () => {
  test("broadcast は observer を除外し、通常クライアントにだけ送る", () => {
    const facade = new IoFacade();
    const normal = makeOpenWs();
    const observer = makeOpenWs();
    facade.addClient("normal", normal);
    facade.addClient("observer", observer);
    facade.markObserver("observer");

    facade.emit("streamFromServer", { x: 1 });

    expect((normal as any).send).toHaveBeenCalledTimes(1);
    expect((observer as any).send).not.toHaveBeenCalled();
  });

  test("observer 宛ての to(id).emit は届く", () => {
    const facade = new IoFacade();
    const observer = makeOpenWs();
    facade.addClient("observer", observer);
    facade.markObserver("observer");

    facade.to("observer").emit("statusFromServer", { revision: 1 });

    expect((observer as any).send).toHaveBeenCalledTimes(1);
    expect(JSON.parse((observer as any).send.mock.calls[0][0])).toEqual({
      type: "statusFromServer",
      data: { revision: 1 },
    });
  });

  test("unmarkObserver で broadcast 対象に戻る", () => {
    const facade = new IoFacade();
    const ws = makeOpenWs();
    facade.addClient("c1", ws);
    facade.markObserver("c1");
    facade.emit("ev", 1);
    expect((ws as any).send).not.toHaveBeenCalled();

    facade.unmarkObserver("c1");
    facade.emit("ev", 2);
    expect((ws as any).send).toHaveBeenCalledTimes(1);
  });

  test("未登録 ID の markObserver は無視され、removeClient で解除される", () => {
    const facade = new IoFacade();
    facade.markObserver("missing");
    const ws = makeOpenWs();
    facade.addClient("missing", ws);
    facade.emit("ev", 1);
    expect((ws as any).send).toHaveBeenCalledTimes(1);

    facade.markObserver("missing");
    facade.removeClient("missing");
    const reconnected = makeOpenWs();
    facade.addClient("missing", reconnected);
    facade.emit("ev", 2);
    expect((reconnected as any).send).toHaveBeenCalledTimes(1);
  });
});
