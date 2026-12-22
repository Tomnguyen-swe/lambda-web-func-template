import { measure } from "../../triggers/metrics.mjs";
import { attempt } from "./https.ts";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";

const sqs = new SQSClient({});

export function enqueueAiRequest(message: string, messageId: string) {
  return attempt(() =>
    measure("SqsSend", () => {
      const queueUrl = process.env.AI_QUEUE_URL;
      if (!queueUrl) throw new Error("Missing AI_QUEUE_URL");
      return sqs.send(
        new SendMessageCommand({
          QueueUrl: queueUrl,
          MessageBody: JSON.stringify({ message, message_id: messageId }),
        }),
      );
    }),
  );
}
