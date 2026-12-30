import { streamStateType, filterStateType } from "../../../../../types";
import { createPersistedState } from "../../redis/stateRedis";

export const streamState = createPersistedState<streamStateType>("streamState", {
  basisBufferSize: 8192,
  random: {
    CHAT: false,
    PLAYBACK: false,
    TIMELAPSE: false,
  },
  grid: {
    CHAT: false,
    PLAYBACK: false,
    TIMELAPSE: false,
  },
  target: {
    CHAT: [],
    PLAYBACK: [],
    TIMELAPSE: [],
  },
  filter: {
    CHAT: { flag: false, type: "lowpass", frequency: 1000, Q: 2.5, gain: 1 },
    PLAYBACK: { flag: false, type: "lowpass", frequency: 1000, Q: 2.5, gain: 1 },
    TIMELAPSE: { flag: false, type: "lowpass", frequency: 1000, Q: 2.5, gain: 1 },
  },
  timelapse: false,
  floating: false,
  tile: false,
  pa: {
    CHAT: false,
    PLAYBACK: false,
    TIMELAPSE: false,
    EMPTY: false,
  },
  loop: {
    CHAT: [],
    PLAYBACK: [],
    TIMELAPSE: []
  },
  chatIn: [],
  chatOut: [],
});

export const defaultFilterState: filterStateType = {
  flag: false,
  type: "lowpass",
  frequency: 1000,
  Q: 2.5,
  gain: 1,
};
