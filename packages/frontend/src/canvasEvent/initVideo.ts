import { canvasElement } from "./canvasElement";

export function initVideo() {
  canvasElement.video.play();
  canvasElement.video.volume = 0;
}

export function initVideoStream(stream: MediaStream) {
  canvasElement.video.srcObject = stream;
}

// export function renderStart(
//   videoElement = <HTMLVideoElement>document.getElementById("video"),
//   ctx = canvasElement.ctx,
//   cnvs = canvasElement.cnvs
// ) {
//   console.log(videoElement);
//   // const canvasElement = <HTMLCanvasElement> document.createElement('canvas')
//   // const bufferContext = canvasElement.getContext('2d');
//   let render = () => {
//     requestAnimationFrame(render);
//     const width = videoElement.videoWidth;
//     const height = videoElement.videoHeight;
//     if (width == 0 || height == 0) {
//       return;
//     }
//     cnvs.width = width;
//     cnvs.height = height;
//     if (ctx) {
//       ctx.drawImage(videoElement, 0, 0);
//     }
//   };
//   render();
// }
