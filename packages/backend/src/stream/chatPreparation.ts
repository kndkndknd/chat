import { pickupChatInputTarget, pickupPaStreamTarget } from "./pickupStreamTarget";
import { currentState, streamState, clientState } from "../state";
import { chatReqEmit } from "../socket/ioEmit";
import { releaseFaceDetectStream } from "../scenario/faceDetectOwnership";
import { routingSideForSampleRate } from "../project/projectMode";
import { resolveEffectiveSampleRate } from "./effectiveSampleRate";

export const chatPreparation = async () => {
  releaseFaceDetectStream("CHAT");
  console.log(currentState.stream.CHAT);
  if (!currentState.stream.CHAT) {
    // console.log(state.client);
    currentState.stream.CHAT = true;
    const side = routingSideForSampleRate(resolveEffectiveSampleRate("CHAT"));
    const targetId = pickupChatInputTarget({ side });
    if(targetId === "") {
      return
    }

    console.log(targetId);
    // if (targetId !== "arduino") {
    chatReqEmit(targetId);
    // if (state.cmd.VOICE.length > 0) {
    //   state.cmd.VOICE.forEach((element) => {
    //     io.to(element).emit("voiceFromServer", "CHAT");
    //   });
    // }
    // } else {
    //   const crampResult = await switchCramp();
    //   if (crampResult) {
    //     await chatEmit(io);
    //   } else {
    //     setTimeout(() => {
    //       chatEmit(io);
    //     }, 500);
    //   }
    // }
  } else {
    currentState.stream.CHAT = false;
  }
};

export const paChatPreparation = async() => {
  releaseFaceDetectStream("CHAT");
  if (!currentState.stream.CHAT) {
    // console.log(state.client);
    currentState.stream.CHAT = true;
    const targetId = pickupPaStreamTarget();
    if(targetId === "") {
      return
    }

    console.log(targetId);
    // if (targetId !== "arduino") {
    chatReqEmit(targetId);
    // if (state.cmd.VOICE.length > 0) {
    //   state.cmd.VOICE.forEach((element) => {
    //     io.to(element).emit("voiceFromServer", "CHAT");
    //   });
    // }
    // } else {
    //   const crampResult = await switchCramp();
    //   if (crampResult) {
    //     await chatEmit(io);
    //   } else {
    //     setTimeout(() => {
    //       chatEmit(io);
    //     }, 500);
    //   }
    // }
  } else {
    currentState.stream.CHAT = false;
  }

}

// 20Hzを44100Hzのときの基準値としてみよう
