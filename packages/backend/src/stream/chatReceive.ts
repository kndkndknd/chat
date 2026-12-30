import { buffStateType } from "../../../../types";
import {
  clientState,
  streamState,
  glitchState,
  currentState,
  arduinoState,
  bpmState,
} from "../state";

import { chatsRedis, streamsRedis, streamList } from "../data";
import { glitchStream } from "./glitchStream";
import { pushStateStream } from "./pushStateStream";
import {
  pickupChatInputTarget,
  pickupChatOutputTarget,
  pickupPaStreamTarget,
} from "./pickupStreamTarget";
import { switchCramp } from "../arduinoAccess/arduinoAccess";
import { gridTimeoutVal } from "./gridTimeoutVal";
import { chatEmit, chatReqEmit, erasePrintEmit } from "../socket/ioEmit";
import { routingSideForSampleRate } from "../project/projectMode";
import { resolveEffectiveSampleRate } from "./effectiveSampleRate";
import { emitStreamWithTiles } from "./emitStreamWithTiles";
import { isMaskedStreamName } from "../faceMask/streamName";
import { isChatOutputRecipient } from "./chatRole";

export const chatReceive = async (
  buffer?: buffStateType
) => {
  if (buffer !== undefined) {
    if (buffer.source !== "CHAT" && !streamList.includes(buffer.source)) {
      console.warn("rejected unknown stream source:", buffer.source);
      return;
    }
    if (isMaskedStreamName(buffer.source)) {
      console.warn("rejected read-only masked stream source:", buffer.source);
      return;
    }
    switch (buffer.source) {
      case "CHAT":
        console.log("chatReceive before redis push, buffer from:", buffer.from);
        await chatsRedis.push(buffer);
        console.log("chat length: ", await chatsRedis.length());
        console.log("chatReceive buffer from:", buffer.from);        
        if (buffer.from !== undefined) {
          execChat(buffer.from);
        } else {
          execChat();
        }
        break;
      case "PLAYBACK":
        await streamsRedis.push("PLAYBACK", buffer);
        break;
      case "TIMELAPSE":
        await streamsRedis.push("TIMELAPSE", buffer);
        console.log(
          "TIMELAPSE.length:" + String(await streamsRedis.getLength("TIMELAPSE"))
        );
        break;
      default:
        if (!(await streamsRedis.hasKey(buffer.source))) {
          await streamsRedis.initKey(buffer.source);
        }
        await streamsRedis.push(buffer.source, buffer);
        pushStateStream(buffer.source);
    }
  } else {
    execChat();
  }
};

export const execChat = async (from?) => {
  console.log("chatEmit called to", currentState.stream.CHAT ? "specific target" : "all clients");
  if (currentState.stream.CHAT) {
    // プロジェクトモードの振り分けに使う実効サンプルレートを先に確定する。
    const effectiveSampleRate = resolveEffectiveSampleRate("CHAT");
    const side = routingSideForSampleRate(effectiveSampleRate);
    const pickup = (): string =>
      from !== undefined
        ? pickupChatOutputTarget(from, { side })
        : pickupChatOutputTarget(undefined, { side });
    let targetId = pickup();
    if (streamState.pa.CHAT) {
      const paTarget = pickupPaStreamTarget({ side });
      if (paTarget !== "") {
        targetId = paTarget;
      } else if (side === undefined) {
        targetId = "";
      } else {
        targetId = pickup();
      }
    }
    console.log("debug: Emitting chat to targetId:", targetId, streamState.target.CHAT);
    console.log("chatEmit targetId: ", targetId);
    console.log("bpmState", targetId, bpmState[targetId]);
    // 許容側の候補が無い場合はキューを消費せず再生しない。
    if (targetId === "") {
      console.log("no target for CHAT", "side:", side);
      return;
    }
    const chatsLen = await chatsRedis.length();
    if (chatsLen > 0) {
      const shifted = await chatsRedis.shift();
      if (!shifted) {
        if (streamState.pa.CHAT) {
          chatReqEmit(targetId);
        } else {
          const inputTargetId = pickupChatInputTarget({ side });
          if (inputTargetId !== "") chatReqEmit(inputTargetId);
        }
        return;
      }
      const chunk = {
        glitch: glitchState.glitch.CHAT,
        ...shifted,
        // ルーティングに使った実効サンプルレートと送出値を一致させる。
        sampleRate: effectiveSampleRate,
      };
      if (glitchState.glitch.CHAT && chunk.video) {
        chunk.video = await glitchStream(chunk.video);
      }
      if (
        bpmState[targetId]?.stream?.CHAT?.gridFlag &&
        !bpmState[targetId]?.stream?.CHAT?.quantizeFlag
      ) {
        const timeOutVal = gridTimeoutVal("CHAT", targetId);
        setTimeout(() => {
          if (
            bpmState[targetId]?.stream?.CHAT?.gridFlag &&
            !bpmState[targetId]?.stream?.CHAT?.quantizeFlag
          ) {
            ioEmitChatFromServer(chunk, targetId);
          }
        }, timeOutVal);
      } else {
        ioEmitChatFromServer(chunk, targetId);
      }
    } else if (streamState.pa.CHAT) {
      // PA CHAT は従来どおり PA 対象へ次チャンクを要求する。
      chatReqEmit(targetId);
    } else {
      const inputTargetId = pickupChatInputTarget({ side });
      if (inputTargetId !== "") chatReqEmit(inputTargetId);
    }
  } else {
    erasePrintEmit();
  }
};

const ioEmitChatFromServer = async (chunk, targetId) => {
  // TILEモード（旧 floating を統合）およびプロジェクトモード。
  // CHATの映像フレームを投影先クライアントのタイルとして描画する。
  emitStreamWithTiles("CHAT", chunk, targetId, chatEmit, {
    recipientFilter: isChatOutputRecipient,
  });

  if (
    clientState.client[targetId] !== undefined &&
    clientState.client[targetId].urlPathName.includes("pi") &&
    arduinoState.connected
  ) {
    const result = await switchCramp("CHAT");
    console.log("switchCramp", result);
  }
  console.log("chunk sampleRate:", chunk.sampleRate);
};
