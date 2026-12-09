import { describe, expect, test, vi, beforeEach } from "vitest";

vi.mock("../../src/state", () => ({
  clientState: {
    client: {} as Record<string, any>,
    cmdClient: [] as string[],
    streamClient: [] as string[],
    arduinoClient: {} as Record<string, boolean>,
    faceDetectCommand: {} as Record<string, boolean>,
  },
  streamState: { timelapse: false } as any,
  arduinoState: { host: "" } as any,
  bpmState: {} as Record<string, any>,
  bpmStateDefault: {
    bpm: 60,
    beat: 4,
    metronomeFlag: true,
    modulationFlag: false,
    gridFlag: false,
    quantizeFlag: false,
    latency: 250,
    torchType: "STEADY",
    torchBlinkFlag: false,
  },
  cmdState: {} as any,
}));
vi.mock("../../src/data", () => ({
  streamList: ["PLAYBACK", "TIMELAPSE", "EMPTY"],
}));
vi.mock("../../src/clientSetting/floatingPosition", () => ({
  floatingPosition: () => ({ top: 0, left: 0, width: 10, height: 10 }),
}));

import {
  connectFromClient,
  updateClientSize,
} from "../../src/clientSetting/connectFromClient";
import { faceDetectKey } from "../../src/clientSetting/faceDetectPersistence";
import {
  clientState,
  streamState,
  bpmState,
  arduinoState,
} from "../../src/state";

const resetState = () => {
  for (const k of Object.keys(clientState.client))
    delete (clientState.client as any)[k];
  clientState.cmdClient.length = 0;
  clientState.streamClient.length = 0;
  for (const k of Object.keys(bpmState)) delete (bpmState as any)[k];
  for (const k of Object.keys(clientState.arduinoClient as any))
    delete (clientState.arduinoClient as any)[k];
  for (const k of Object.keys(clientState.faceDetectCommand))
    delete clientState.faceDetectCommand[k];
  (streamState as any).timelapse = false;
  (arduinoState as any).host = "";
};

describe("connectFromClient", () => {
  beforeEach(() => resetState());

  test("/nosound は制御専用クライアントとして登録する", () => {
    const r = connectFromClient(
      { urlPathName: "/nosound", deviceId: "nosound-a" },
      "id1",
      "127.0.0.1",
    );
    expect(r).toBe(true);
    expect((clientState.client as any).id1).toMatchObject({
      stream: false,
      facedetection: false,
      deviceId: "nosound-a",
    });
    expect(clientState.cmdClient).not.toContain("id1");
    expect(clientState.streamClient).not.toContain("id1");
  });

  test("パスに nosound を含む場合も制御専用クライアントとして登録する", () => {
    const r = connectFromClient(
      { urlPathName: "/nosound/", deviceId: "nosound-b" },
      "id1s",
      "127.0.0.1",
    );
    expect(r).toBe(true);
    expect((clientState.client as any).id1s).toMatchObject({
      stream: false,
      facedetection: false,
    });
    expect(clientState.cmdClient).not.toContain("id1s");
    expect(clientState.streamClient).not.toContain("id1s");
  });

  test("別 deviceId の /1 は既存 index を奪わず空き index を使う", () => {
    connectFromClient(
      { urlPathName: "/1", deviceId: "device-a" },
      "idA",
      "10.0.0.1",
    );
    connectFromClient(
      { urlPathName: "/1", deviceId: "device-b" },
      "idB",
      "10.0.0.2",
    );

    expect((clientState.client as any).idA.index).toBe(1);
    expect((clientState.client as any).idB.index).not.toBe(1);
  });

  test("同じ deviceId の /1 再接続は旧接続を退避して index を引き継ぐ", () => {
    connectFromClient(
      { urlPathName: "/1", deviceId: "device-a" },
      "idOld",
      "10.0.0.1",
    );
    connectFromClient(
      { urlPathName: "/1", deviceId: "device-a" },
      "idNew",
      "10.0.0.1",
    );

    expect((clientState.client as any).idOld.index).not.toBe(1);
    expect((clientState.client as any).idNew.index).toBe(1);
  });

  test("deviceId がない /1 同士では index を奪わない", () => {
    connectFromClient({ urlPathName: "/1" }, "idNoDeviceA", "10.0.0.1");
    connectFromClient({ urlPathName: "/1" }, "idNoDeviceB", "10.0.0.2");

    expect((clientState.client as any).idNoDeviceA.index).toBe(1);
    expect((clientState.client as any).idNoDeviceB.index).not.toBe(1);
  });

  test("/1 は facedetection=true, hanged=false の client を登録し true を返す", () => {
    const r = connectFromClient(
      { urlPathName: "/1", isMobile: false, width: 100, height: 200 },
      "idA",
      "10.0.0.1",
    );
    expect(r).toBe(true);
    expect((clientState.client as any).idA.facedetection).toBe(true);
    expect((clientState.client as any).idA.hanged).toBe(false);
    expect(clientState.cmdClient).toContain("idA");
    expect(clientState.streamClient).toContain("idA");
    expect((streamState as any).timelapse).toBe(true);
    expect((bpmState as any).idA.bpm).toBe(60);
    expect((bpmState as any).idA.stream.PLAYBACK).toBeDefined();
  });

  test("/2 は facedetection=true, hanged=false の client を登録する", () => {
    const r = connectFromClient(
      { urlPathName: "/2", isMobile: false, width: 100, height: 200 },
      "idB",
      "10.0.0.2",
    );
    expect(r).toBe(true);
    expect((clientState.client as any).idB.facedetection).toBe(true);
    expect((clientState.client as any).idB.hanged).toBe(false);
  });

  test("/3 は hanged=true で facedetection=true", () => {
    connectFromClient(
      { urlPathName: "/3", isMobile: false, width: 0, height: 0 },
      "idC",
      "ip",
    );
    expect((clientState.client as any).idC.facedetection).toBe(true);
    expect((clientState.client as any).idC.hanged).toBe(true);
  });

  test("保存された FACEDETECT=false を /1 の再接続時に復元する", () => {
    clientState.faceDetectCommand[faceDetectKey("10.0.0.1", "/1")] = false;

    connectFromClient(
      { urlPathName: "/1", isMobile: false, width: 100, height: 200 },
      "idA2",
      "10.0.0.1",
    );

    expect((clientState.client as any).idA2.facedetection).toBe(false);
  });

  test("保存がなければ /face は facedetection=true", () => {
    connectFromClient(
      {
        clientMode: "client",
        urlPathName: "/face",
        isMobile: false,
        width: 100,
        height: 100,
      },
      "idF1",
      "10.0.0.9",
    );

    expect((clientState.client as any).idF1.facedetection).toBe(true);
  });

  test("保存がなければ /face 以外の通常クライアントも facedetection=true", () => {
    connectFromClient(
      {
        clientMode: "client",
        urlPathName: "/client",
        isMobile: false,
        width: 100,
        height: 100,
      },
      "idC1",
      "10.0.0.10",
    );

    expect((clientState.client as any).idC1.facedetection).toBe(true);
  });

  test("保存された FACEDETECT=false を /face の再接続時に復元する", () => {
    clientState.faceDetectCommand[faceDetectKey("10.0.0.9", "/face")] = false;

    connectFromClient(
      {
        clientMode: "client",
        urlPathName: "/face",
        isMobile: false,
        width: 100,
        height: 100,
      },
      "idF2",
      "10.0.0.9",
    );

    expect((clientState.client as any).idF2.facedetection).toBe(false);
  });

  test("clientMode='client' で project を含めば projection=true", () => {
    const r = connectFromClient(
      {
        clientMode: "client",
        urlPathName: "/project",
        isMobile: false,
        width: 100,
        height: 100,
      },
      "idP",
      "ip",
    );
    expect(r).toBe(true);
    expect((clientState.client as any).idP.projection).toBe(true);
  });

  test("clientMode='noStream' は stream:false / facedetection=true で登録 ", () => {
    const r = connectFromClient(
      {
        clientMode: "noStream",
        urlPathName: "/foo",
        isMobile: false,
        width: 0,
        height: 0,
      },
      "idN",
      "ip",
    );
    expect(r).toBe(true);
    expect((clientState.client as any).idN.stream).toBe(false);
    expect((clientState.client as any).idN.facedetection).toBe(true);
  });

  test("clientMode='arduinoClient' は arduinoClient フラグ立て true 返す", () => {
    const r = connectFromClient(
      { clientMode: "arduinoClient", urlPathName: "/x" },
      "idArd",
      "ip",
    );
    expect(r).toBe(true);
    expect((clientState.arduinoClient as any).idArd).toBe(true);
  });

  test("urlPathName に 'pi' を含めば arduinoState.host が設定される", () => {
    connectFromClient(
      {
        clientMode: "client",
        urlPathName: "/pi",
        isMobile: false,
        width: 0,
        height: 0,
      },
      "idPi",
      "192.168.0.10",
    );
    expect(arduinoState.host).toBe("192.168.0.10");
  });

  test("/1 を同じ ID で再登録しても重複せず、自分を退避しない", () => {
    const data = {
      urlPathName: "/1",
      isMobile: false,
      width: 100,
      height: 200,
    };
    connectFromClient(data, "idRepeat", "ip");
    connectFromClient(data, "idRepeat", "ip");

    expect(clientState.cmdClient).toEqual(["idRepeat"]);
    expect(clientState.streamClient).toEqual(["idRepeat"]);
    expect((clientState.client as any).idRepeat.index).toBe(1);
  });

  test("通常 client を同じ ID で再登録しても重複しない", () => {
    const data = {
      clientMode: "client",
      urlPathName: "/client",
      isMobile: false,
      width: 100,
      height: 100,
    };
    connectFromClient(data, "idRepeatClient", "ip");
    connectFromClient(data, "idRepeatClient", "ip");

    expect(clientState.cmdClient).toEqual(["idRepeatClient"]);
    expect(clientState.streamClient).toEqual(["idRepeatClient"]);
  });

  test("deviceId を client に保存する", () => {
    connectFromClient(
      {
        urlPathName: "/1",
        isMobile: false,
        width: 100,
        height: 200,
        deviceId: "device-a",
      },
      "idDevice",
      "10.0.0.1",
    );

    expect((clientState.client as any).idDevice.deviceId).toBe("device-a");
  });

  test("同じ IP / URL パスでも deviceId が違えば FACEDETECT を共有しない", () => {
    clientState.faceDetectCommand[
      faceDetectKey("10.0.0.1", "/1", "device-a")
    ] = true;
    clientState.faceDetectCommand[
      faceDetectKey("10.0.0.1", "/1", "device-b")
    ] = false;

    const data = {
      urlPathName: "/1",
      isMobile: false,
      width: 100,
      height: 200,
    };
    connectFromClient({ ...data, deviceId: "device-a" }, "idDa", "10.0.0.1");
    connectFromClient({ ...data, deviceId: "device-b" }, "idDb", "10.0.0.1");

    expect((clientState.client as any).idDa.facedetection).toBe(true);
    expect((clientState.client as any).idDb.facedetection).toBe(false);
  });

  test("deviceId が同じなら IP が変わっても FACEDETECT を復元する", () => {
    clientState.faceDetectCommand[
      faceDetectKey("10.0.0.1", "/1", "device-a")
    ] = false;

    connectFromClient(
      {
        urlPathName: "/1",
        isMobile: false,
        width: 100,
        height: 200,
        deviceId: "device-a",
      },
      "idMoved",
      "10.0.0.2",
    );

    expect((clientState.client as any).idMoved.facedetection).toBe(false);
  });

  test("deviceId があっても旧 IP + パスキーの保存値を参照する", () => {
    clientState.faceDetectCommand[faceDetectKey("10.0.0.1", "/1")] = false;

    connectFromClient(
      {
        urlPathName: "/1",
        isMobile: false,
        width: 100,
        height: 200,
        deviceId: "device-a",
      },
      "idLegacy",
      "10.0.0.1",
    );

    expect((clientState.client as any).idLegacy.facedetection).toBe(false);
  });

  test("updateClientSize は登録済みクライアントの position を更新する", () => {
    connectFromClient(
      {
        clientMode: "client",
        urlPathName: "/client",
        isMobile: false,
        width: 100,
        height: 100,
      },
      "idSize",
      "ip",
    );

    updateClientSize("idSize", { width: 640, height: 360 });

    expect((clientState.client as any).idSize.position).toEqual({
      top: 0,
      left: 0,
      width: 640,
      height: 360,
    });
  });
});
