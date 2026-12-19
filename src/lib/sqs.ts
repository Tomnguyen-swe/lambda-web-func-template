import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";

const sqs = new SQSClient({});

// Use the verified Cognito sub and IDs from the saved chat and message.
export async function enqueueAI(userId: string, chatId: string, messageId: string) {
  const queueUrl = process.env.AI_QUEUE_URL;
  if (!queueUrl) throw new Error("Configure AI_QUEUE_URL before submitting AI requests");

  return sqs.send(new SendMessageCommand({
    QueueUrl: queueUrl,
    MessageBody: JSON.stringify({ userId, chatId, messageId }),
  }));
}
