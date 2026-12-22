import type { Response } from "express";

export function createResponseStream(res: Response, saved: { id: string }) {
  let streaming = false;

  // The message is already saved. Report delivery failures in JSON or the open stream.
  const fail = (reply_status: "queue_failed" | "stream_failed") => {
    if (res.destroyed) return;
    if (streaming) res.end(JSON.stringify({ reply_status }) + "\n");
    else res.status(201).json({ ...saved, reply_status });
  };

  // The first chunk may arrive before SQS confirms delivery. Send the saved row once.
  const startStream = () => {
    if (streaming || res.destroyed) return;
    streaming = true;
    res.status(201).set({
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    });
    res.write(JSON.stringify(saved) + "\n");
  };

  return {
    startStream,
    fail,
    writeChunk(chunk: string) {
      if (res.destroyed) return;
      startStream();
      // Disconnect slow clients before more reply data accumulates in memory.
      if (res.writableLength > 1024 * 1024) return void res.destroy();
      res.write(JSON.stringify({ chunk }) + "\n");
    },
    finish() {
      if (res.destroyed) return;
      startStream();
      res.end(JSON.stringify({ type: "done" }) + "\n");
    },
  };
}
