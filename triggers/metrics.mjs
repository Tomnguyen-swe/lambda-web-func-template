// Emit one raw CloudWatch Embedded Metric Format event per operation.
export function startTimer(operation) {
  const start = performance.now();
  const name = process.env.METRICS_FUNCTION_NAME || process.env.AWS_LAMBDA_FUNCTION_NAME;
  return (failed = false) => {
    if (!name) return;
    const event = {
      _aws: {
        Timestamp: Date.now(),
        CloudWatchMetrics: [{
          Namespace: "CatGPT",
          Dimensions: [["FunctionName", "Operation"]],
          Metrics: [
            { Name: "Duration", Unit: "Milliseconds" },
            { Name: "Failures", Unit: "Count" },
          ],
        }],
      },
      FunctionName: name,
      Operation: operation,
      Duration: performance.now() - start,
      Failures: failed ? 1 : 0,
    };
    try {
      process.stdout.write(JSON.stringify(event) + "\n");
    } catch {
      // A logging failure must not change a request's outcome.
    }
  };
}

/**
 * @template T
 * @param {string} operation
 * @param {() => T | PromiseLike<T>} run
 * @returns {Promise<T>}
 */
export async function measure(operation, run) {
  const finish = startTimer(operation);
  try {
    const result = await run();
    finish();
    return result;
  } catch (error) {
    finish(true);
    throw error;
  }
}
