// import { cmdSelect } from "../route";
import {
  clientState,
  streamState,
  arduinoState,
  bpmState,
  bpmStateDefault,
  cmdState,
} from "../state";
import { streamList } from "../data";
import { floatingPosition } from "./floatingPosition";
import { getPersistedFacedetection } from "./faceDetectPersistence";

const currentIndices = (excludeId?: string): number[] =>
  Object.keys(clientState.client)
    .filter((id) => id !== excludeId)
    .map((id) => clientState.client[id].index);

// 0 から順に未使用の最小 index を返す
const smallestUnusedIndex = (excludeId?: string): number => {
  const used = new Set(currentIndices(excludeId));
  let i = 0;
  while (used.has(i)) i++;
  return i;
};

// 衝突した既存クライアントを末尾へ退避させる際の index（現在の最大 + 1）
const evictedIndex = (excludeId?: string): number => {
  const indices = currentIndices(excludeId);
  return indices.length === 0 ? 0 : Math.max(...indices) + 1;
};

const addUnique = (list: string[], id: string): void => {
  if (!list.includes(id)) list.push(id);
};

export const updateClientSize = (
  id: string,
  data: { width?: number; height?: number },
): void => {
  const client = clientState.client[id];
  if (!client || !data) return;
  if (typeof data.width === "number" && Number.isFinite(data.width)) {
    client.position.width = data.width;
  }
  if (typeof data.height === "number" && Number.isFinite(data.height)) {
    client.position.height = data.height;
  }
};

export const connectFromClient = (data, id: string, ipAddress: string) => {
  // フロントの BASS 抑制などの nosound 判定に合わせて部分一致で扱う。
  if (data.urlPathName.includes("nosound")) {
    console.log("nosound client connected");
    // /nosound は音声・映像を送らない制御端末として登録する。
    // 以前は未登録のままだったため、charFromClient を許可するには
    // 明示的なクライアント状態が必要になった。
    const existing = clientState.client[id];
    clientState.client[id] = {
      ipAddress,
      deviceId: data.deviceId ?? existing?.deviceId,
      stream: false,
      urlPathName: data.urlPathName,
      projection: false,
      position: existing?.position ?? floatingPosition(id),
      mobile: data.isMobile,
      self: existing?.self ?? false,
      snowLeopard: false,
      index: existing?.index ?? smallestUnusedIndex(id),
      facedetection: false,
      hanged: false,
    };
    return true;
  }

  // 20260530-0610 クライアントのURLパスに応じた初期設定
  if(data.urlPathName === "/1" || data.urlPathName === "/2" || data.urlPathName === "/3"){
    // 1: Macbook Pro, facedetection client(20260530-0610)
    const desiredIndex = Number(data.urlPathName.slice(-1));
    const existing = clientState.client[id];
    const deviceId = data.deviceId ?? existing?.deviceId;

    // 同じ index を持つ別端末がいれば、同じ deviceId の再接続だけ旧接続を
    // 退避させる。別 deviceId の端末は index を奪えず、空き index を使う。
    // deviceId がない旧クライアント同士も区別できないため退避しない。
    let assignedIndex = desiredIndex;
    const occupantId = Object.keys(clientState.client).find(
      (existingId) =>
        existingId !== id &&
        clientState.client[existingId].index === desiredIndex,
    );
    if (occupantId !== undefined) {
      const occupant = clientState.client[occupantId];
      if (deviceId && occupant.deviceId === deviceId) {
        occupant.index = evictedIndex(id);
      } else {
        assignedIndex = smallestUnusedIndex(id);
        console.warn(
          `[client] index ${desiredIndex} is already in use; ` +
            `assign ${assignedIndex} to ${id}`,
        );
      }
    }

    // 顔認識は既定で有効。FACEDETECT で保存された OFF だけを反映する。
    const facedetection = getPersistedFacedetection(
      ipAddress,
      data.urlPathName,
      true,
      deviceId,
    );
    const hanged = data.urlPathName === "/3";

    clientState.client[id] = {
      ipAddress,
      deviceId,
      stream: true,
      urlPathName: data.urlPathName,
      projection: false,
      mobile: data.isMobile,
      position: {
        top: 0,
        left: 0,
        width: data.width,
        height: data.height,
      },
      self: existing?.self ?? false,
      snowLeopard: false,
      index: assignedIndex,
      facedetection: facedetection,
      hanged: hanged,
    };

    if (!streamState.timelapse) streamState.timelapse = true;

    addUnique(clientState.cmdClient, id);
    addUnique(clientState.streamClient, id);

    if (bpmState[id] === undefined) {
      bpmState[id] = {
        bpm: bpmStateDefault.bpm,
        METRONOME: {
          // bpm: bpmStateDefault.bpm,
          beat: bpmStateDefault.beat,
          flag: bpmStateDefault.metronomeFlag,
        },
        MODULATION: {
          // bpm: bpmStateDefault.bpm,
          beat: bpmStateDefault.beat,
          flag: bpmStateDefault.modulationFlag,
        },
        TORCH: {
          // bpm: bpmStateDefault.bpm,
          flag: bpmStateDefault.torchBlinkFlag,
          type: bpmStateDefault.torchType,
          beat: bpmStateDefault.beat,
        },
        stream: {},
      };
      ["CHAT", ...streamList].forEach((stream) => {
        bpmState[id].stream[stream] = {
          // bpm: bpmStateDefault.bpm,
          beat: bpmStateDefault.beat,
          gridFlag: bpmStateDefault.gridFlag,
          quantizeFlag: bpmStateDefault.quantizeFlag,
          // latency: bpmStateDefault.latency,
        };
      });
    }
    return true;
  }

  let sockId = id;
  console.log("ipAddress: " + ipAddress);
  console.log("urlPathName", data.urlPathName);
  if (data.urlPathName.includes("pi")) {
    console.log("aruidino host is " + ipAddress);
    arduinoState.host = ipAddress;
  }
  const snowLeopard = data.urlPathName.includes("snowleopard") ? true : false;
  if (data.clientMode === "client") {
    console.log(
      "connectFromClient data:" +
        data +
        ", id:" +
        sockId
    );

    if (!streamState.timelapse) streamState.timelapse = true;

    if (clientState.client[sockId] === undefined) {
      const index = smallestUnusedIndex(sockId);
      // すべての通常クライアントで既定 ON。保存された FACEDETECT 設定が優先される。
      const facedetection = getPersistedFacedetection(
        ipAddress,
        data.urlPathName,
        true,
        data.deviceId,
      );
      if (data.urlPathName.includes("project")) {
        clientState.client[sockId] = {
          ipAddress,
          deviceId: data.deviceId,
          stream: true,
          urlPathName: data.urlPathName,
          projection: true,
          mobile: data.isMobile,
          position: {
            top: 0,
            left: 0,
            width: data.width,
            height: data.height,
          },
          self: false,
          snowLeopard,
          index,
          facedetection,
          hanged: data.urlPathName.includes("hanged") ? true : false,
        };
      } else {
        // const floatingPosition = {
        //   top: 0,
        //   left: 0,
        //   width: data.width,
        //   height: data.height,
        // };
        const position = floatingPosition(sockId);

        clientState.client[sockId] = {
          ipAddress,
          deviceId: data.deviceId,
          stream: true,
          urlPathName: data.urlPathName,
          projection: false,
          position,
          mobile: data.isMobile,
          self: false,
          snowLeopard,
          index,
          facedetection,
          hanged: data.urlPathName.includes("hanged") ? true : false,
        };
      }
    }
    if (!data.urlPathName.includes("exc")) {
      addUnique(clientState.cmdClient, sockId);
      addUnique(clientState.streamClient, sockId);
    }

    if (bpmState[sockId] === undefined) {
      bpmState[sockId] = {
        bpm: bpmStateDefault.bpm,
        METRONOME: {
          beat: bpmStateDefault.beat,
          flag: bpmStateDefault.metronomeFlag,
        },
        MODULATION: {
          beat: bpmStateDefault.beat,
          flag: bpmStateDefault.modulationFlag,
        },
        TORCH: {
          beat: bpmStateDefault.beat,
          flag: bpmStateDefault.torchBlinkFlag,
          type: bpmStateDefault.torchType,
        },
        stream: {},
      };
      ["CHAT", ...streamList].forEach((stream) => {
        bpmState[sockId].stream[stream] = {
          // bpm: bpmStateDefault.bpm,
          beat: bpmStateDefault.beat,
          gridFlag: bpmStateDefault.gridFlag,
          quantizeFlag: bpmStateDefault.quantizeFlag,
          // latency: bpmStateDefault.latency,
        };
      });
    }

    // console.log("bpmState", sockId, bpmState[sockId]);

    // console.log(clientState.client);
    return true;
    // } else if (data.clientMode === "sinewaveClient") {
    //   console.log(sockId + " is sinewaveClient");
    //   if (!states.sinewaveClient.includes(sockId))
    //     states.sinewaveClient.push(sockId);
    //   states.sinewaveClient = states.sinewaveClient.filter((id) => {
    //     //console.log(io.sockets.adapter.rooms.has(id))
    //     if (io.sockets.adapter.rooms.has(id)) {
    //       return id;
    //     }
    //   });
  } else if (data.clientMode === "noStream") {
    // METRONOMEは接続時に初期値を作る
    // cmdState.METRONOME[sockId] = 1000;
    if (bpmState[sockId] === undefined) {
      bpmState[sockId] = {
        bpm: bpmStateDefault.bpm,
        stream: {},
        METRONOME: { beat: 4, flag: false },
        MODULATION: { beat: 4, flag: false },
        TORCH: { beat: 4, flag: false, type: "STEADY" },
      };
    }
    console.log(sockId + " is noStream Client");
    const existing = clientState.client[sockId];
    const position = existing?.position ?? floatingPosition(sockId);
    const deviceId = data.deviceId ?? existing?.deviceId;

    clientState.client[sockId] = {
      ...existing,
      ipAddress,
      deviceId,
      stream: false,
      urlPathName: data.urlPathName,
      projection: false,
      position,
      mobile: data.isMobile,
      self: existing?.self ?? false,
      snowLeopard,
      index: existing?.index ?? smallestUnusedIndex(sockId),
      facedetection: getPersistedFacedetection(
        ipAddress,
        data.urlPathName,
        true,
        deviceId,
      ),
      hanged: false,
    };
    return true;
  } else if (data.clientMode === "arduinoClient") {
    console.log(sockId + " is arduinoClient");
    clientState.arduinoClient[sockId] = true;
    return true;
  }
};
