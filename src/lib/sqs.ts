import { measure } from "../../shared/metrics.mjs";
import { attempt } from "../../shared/https.ts";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";

const sqs = new SQSClient({});

export type SavedMessage = {
  id: string;
  message: string;
  chat_id: string;
  role: "user";
  date_created: string;
  date_updated: string | null;
  cursor_rowid: string;
  previous_id: string | null;
};

export function enqueueAiRequest(userId: string, saved: SavedMessage) {
  return attempt(() =>
    measure("SqsSend", () => {
      const queueUrl = process.env.AI_QUEUE_URL;
      if (!queueUrl) throw new Error("Missing AI_QUEUE_URL");
      return sqs.send(
        new SendMessageCommand({
          QueueUrl: queueUrl,
          MessageBody: JSON.stringify({ user_id: userId, saved }),
        }),
      );
    }),
  );
}
