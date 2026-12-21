// A numeric array preserves individual latency samples in one EMF log event.
/**
 * @param {string} operation
 * @param {number|number[]} duration
 * @param {number} failures
 */
export function emitMetric(operation, duration, failures) {
  writeMetrics(operation, [
    { Name: "Duration", Unit: "Milliseconds" },
    { Name: "Failures", Unit: "Count" },
  ], { Duration: duration, Failures: failures });
}

/**
 * @param {string} operation
 * @param {string} metric
 * @param {number} count
 */
export function emitCount(operation, metric, count) {
  if (!Number.isSafeInteger(count) || count < 0) return;
  writeMetrics(operation, [{ Name: metric, Unit: "Count" }], { [metric]: count });
}

/**
 * @param {string} operation
 * @param {Array<{Name: string, Unit: string}>} metrics
 * @param {Record<string, number | number[]>} values
 */
function writeMetrics(operation, metrics, values) {
  const name = process.env.METRICS_FUNCTION_NAME || process.env.AWS_LAMBDA_FUNCTION_NAME;
  if (!name) return;
  const event = {
    _aws: {
      Timestamp: Date.now(),
      CloudWatchMetrics: [{
        Namespace: "CatGPT",
        Dimensions: [["FunctionName", "Operation"]],
        Metrics: metrics,
      }],
    },
    FunctionName: name,
    Operation: operation,
    ...values,
  };
  try {
    process.stdout.write(JSON.stringify(event) + "\n");
  } catch {
    // A logging failure must not change a request's outcome.
  }
}

/** @param {string} operation */
export function startTimer(operation) {
  const start = performance.now();
  return (failed = false) => emitMetric(operation, performance.now() - start, failed ? 1 : 0);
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
