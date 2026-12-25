import { startTimer } from "../../shared/metrics.mjs";
import { attempt } from "../../shared/https.ts";
import { Redis } from "@upstash/redis";

const { UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token } = process.env;
if (!url || !token) {
  throw new Error("Configure UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN");
}

export const redis = new Redis({ url, token, enableAutoPipelining: false });

type ReplyEvent = { type: "chunk"; message: string } | { type: "done" };
type ReplyHandlers = {
  onChunk: (text: string) => void;
  onDone: () => void;
  onError: (operation: "RedisSubscribe" | "ReplyStream", error: unknown) => void;
};

// Each request has its own channel, deadline and cleanup state.
export class RedisAiResponseSubscriber {
  #ready = Promise.withResolvers<void>();
  #subscribed = startTimer("RedisSubscribe");
  #finishStream?: ReturnType<typeof startTimer>;
  #unsubscribe?: () => Promise<void>;
  #closed = false;
  #timeout: ReturnType<typeof setTimeout>;
  #handlers: ReplyHandlers;

  constructor(messageId: string, handlers: ReplyHandlers) {
    this.#handlers = handlers;
    this.#timeout = setTimeout(this.#onTimeout, 10_000);
    try {
      const subscriber = redis.subscribe<ReplyEvent | string>(messageId);
      this.#unsubscribe = () => {
        subscriber.removeAllListeners();
        return subscriber.unsubscribe();
      };
      subscriber.on("error", this.#fail);
      subscriber.on("subscribe", count => {
        if (this.#closed || this.#finishStream || count <= 0) return;
        this.#subscribed();
        this.#finishStream = startTimer("ReplyStream");
        // After acknowledgment, allow one minute for queue delivery and streaming.
        clearTimeout(this.#timeout);
        this.#timeout = setTimeout(this.#onTimeout, 60_000);
        this.#ready.resolve();
      });
      subscriber.on("message", ({ message }) => {
        if (this.#closed) return;
        if (typeof message !== "string" && message?.type === "done") {
          this.#finish(false);
          return handlers.onDone();
        }
        // Older workers can still publish plain text during a rollout.
        const chunk = typeof message === "string" ? message : message?.message;
        if (typeof chunk !== "string") return this.#fail(new Error("Invalid reply chunk"));
        handlers.onChunk(chunk);
      });
    } catch (error) {
      this.#fail(error);
    }
  }

  // Redis cannot replay missed chunks. Only proceed after a live subscription is acknowledged.
  async waitForSubscription() {
    await this.#ready.promise;
    return !this.#closed;
  }

  get closed() {
    return this.#closed;
  }

  close = () => this.#finish(true);

  #onTimeout = () => {
    this.#fail(new DOMException("Timeout", "TimeoutError"));
  };

  #fail = (error: unknown) => {
    if (this.#closed) return;
    this.close();
    this.#handlers.onError(this.#finishStream ? "ReplyStream" : "RedisSubscribe", error);
  };

  #finish(failed: boolean) {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#timeout);
    if (this.#finishStream) this.#finishStream(failed);
    else this.#subscribed(true);
    // Unblock a request that disconnected before Redis acknowledged the channel.
    this.#ready.resolve();
    if (this.#unsubscribe) void attempt(this.#unsubscribe);
  }
}
