// One job of tools/make-anims.mjs, on its own thread: a scene's hub, one of its pieces, or encoding its animation.

import { parentPort, workerData } from "node:worker_threads";
import { Frame, LOSSLESS, UNSEEN, encodeAnim } from "./anim.mjs";

const { job, name } = workerData;
if (job === "encode") {
  const frames = workerData.frames.map((data) => Object.assign(new Frame(72, 16), { data }));
  const file = encodeAnim(frames, workerData.fps, workerData.sections, { margin: workerData.compact ? UNSEEN : LOSSLESS });
  parentPort.postMessage(file);
} else {
  const { hubOf, pieceOf } = await import("./scenes.mjs");
  if (job === "hub") {
    parentPort.postMessage(hubOf(name));
  } else {
    const frames = pieceOf(name, workerData.hub, workerData.v, workerData.length);
    const data = frames.map((f) => f.data);
    parentPort.postMessage(data, data.map((d) => d.buffer));
  }
}
