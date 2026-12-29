import { flagState } from "../state";
import { bowRotateEmit } from "../socket/ioEmit";

export const toggleBowRotating = (): boolean => {
  flagState.bowRotating = !flagState.bowRotating;
  bowRotateEmit(flagState.bowRotating);
  return flagState.bowRotating;
};

export const stopBowRotating = (): void => {
  if (!flagState.bowRotating) return;
  flagState.bowRotating = false;
  bowRotateEmit(false);
};
