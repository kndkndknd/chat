import { beforeEach, describe, expect, test } from "vitest";
import { isRegisteredClient } from "../../src/socket/clientAuth";
import { clientState } from "../../src/state/states/clientState";

describe("socket/clientAuth", () => {
  beforeEach(() => {
    clientState.client = {};
  });

  test("connectFromClient 済みのクライアントだけ true", () => {
    expect(isRegisteredClient("missing")).toBe(false);

    clientState.client.registered = {
      ipAddress: "10.0.0.1",
      urlPathName: "/1",
      projection: false,
      stream: true,
      mobile: false,
      position: { top: 0, left: 0, width: 100, height: 100 },
      self: false,
      snowLeopard: false,
      index: 1,
      facedetection: true,
      hanged: false,
    };

    expect(isRegisteredClient("registered")).toBe(true);
  });
});
