import test from "node:test";
import assert from "node:assert/strict";
import { measure } from "../triggers/metrics.mjs";

test("CloudWatch events record timings and failures without payloads", async t => {
  const events = [];
  const previous = process.env.METRICS_FUNCTION_NAME;
  process.env.METRICS_FUNCTION_NAME = "test-app";
  t.after(() => {
    if (previous === undefined) delete process.env.METRICS_FUNCTION_NAME;
    else process.env.METRICS_FUNCTION_NAME = previous;
  });
  t.mock.method(process.stdout, "write", line => {
    events.push(JSON.parse(line));
    return true;
  });
  assert.equal(await measure("D1Query", async () => "private"), "private");
  const failure = new Error("private");
  await assert.rejects(measure("RedisPublish", () => { throw failure; }), failure);
  await assert.rejects(measure("SqsSend", async () => { throw failure; }), failure);
  assert.deepEqual(events.map(e => [e.Operation, e.Failures]), [
    ["D1Query", 0], ["RedisPublish", 1], ["SqsSend", 1],
  ]);
  for (const event of events) {
    assert.equal(event.FunctionName, "test-app");
    assert.ok(Number.isFinite(event.Duration) && event.Duration >= 0);
    const [definition] = event._aws.CloudWatchMetrics;
    assert.equal(definition.Namespace, "CatGPT");
    assert.deepEqual(definition.Dimensions, [["FunctionName", "Operation"]]);
    assert.deepEqual(definition.Metrics, [
      { Name: "Duration", Unit: "Milliseconds" },
      { Name: "Failures", Unit: "Count" },
    ]);
    assert.doesNotMatch(JSON.stringify(event), /private/);
  }
});
