const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createHistoryStore, renderHistoryHtml } = require("../src/history.cjs");

test("stores and exposes independent limit buckets for filtering or overlay", async () => {
  const store = createHistoryStore();
  const at = Date.now();
  await store.record({
    rateLimitsByLimitId: {
      codex: {
        limitId: "codex",
        primary: { usedPercent: 24, windowDurationMins: 300 },
        individualLimit: { limit: "2000", used: "1250.5", remainingPercent: 37.5 },
      },
      model_bucket: {
        limitId: "model_bucket",
        limitName: "Model bucket",
        primary: { usedPercent: 42, windowDurationMins: 60 },
        individualLimit: { used: "50" },
      },
      percent_only: {
        primary: { usedPercent: 40, windowDurationMins: 60 },
        individualLimit: { remainingPercent: 60 },
      },
    },
  }, at);

  const samples = await store.read();
  assert.equal(samples.length, 1);
  assert.deepEqual(samples[0].buckets.map(({ id }) => id), ["codex", "model_bucket", "percent_only"]);
  assert.equal(samples[0].buckets[0].sections[0].used, 24);
  const credits = samples[0].buckets[0].sections.find(({ key }) => key === "credits");
  assert.equal(credits.used, 1250.5);
  assert.equal(credits.limit, 2000);
  assert.equal(credits.unit, "credits");

  const html = renderHistoryHtml(samples);
  assert.match(html, /Overlay all buckets/);
  assert.match(html, /Model bucket \(model_bucket\)/);
  assert.match(html, /data-bucket-series="model_bucket"/);
  assert.match(html, /bucket\.value !== "all"/);
  assert.match(html, /Credits used/);
  assert.doesNotMatch(html, /percent_only|Primary ·|>100%<|>Usage<\/div>/);
});
