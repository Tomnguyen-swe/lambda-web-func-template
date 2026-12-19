// The SQS mapping delivers one job per invocation. Throwing keeps it retryable.
export async function handler(event) {
  if (event.Records?.length !== 1) throw new Error("Expected one SQS record");
  const { userId, chatId, messageId } = JSON.parse(event.Records[0].body);
  if (![userId, chatId, messageId].every(id => typeof id === "string" && id.trim())) {
    throw new Error("Invalid AI request");
  }

  // TODO: Load the user's message, generate a reply, and persist it once per messageId.
  throw new Error("AI processing is not implemented");
}
