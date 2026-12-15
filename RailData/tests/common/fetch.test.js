"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const fetchData = require("../../src/common/fetch");

test("handles JSON, text, binary and raw responses", async () => {
  const url = "data:application/vnd.rail+json;charset=utf-8,%5B1%5D";
  assert.deepEqual(await fetchData(url), [1]);
  assert.equal(await fetchData(url, { responseType: "text" }), "[1]");
  assert.equal(await fetchData("data:text/plain,hello"), "hello");
  assert.equal(await fetchData("data:text/plain,42", { responseType: "json" }), 42);
  assert.deepEqual(new Uint8Array(await fetchData("data:application/octet-stream,%FF",
    { responseType: "arrayBuffer" })), Uint8Array.of(255));
  const raw = await fetchData(url, { responseType: "response" });
  assert.deepEqual(await raw.json(), [1]);
  await assert.rejects(fetchData("data:application/json,private"), {
    message: "Upstream response contains invalid JSON",
  });
});

test("supports cancellation and validates options before sending", async () => {
  const url = "data:text/plain,test";
  await assert.rejects(fetchData(url, { signal: AbortSignal.abort() }), { name: "AbortError" });
  await assert.rejects(fetchData(url, { timeoutMs: 0 }), RangeError);
  await assert.rejects(fetchData(url, { responseType: "unknown" }), TypeError);
});

test("forwards options, handles empty and failed responses and bounds body reads", async (t) => {
  const server = createServer(async (req, res) => {
    if (req.url === "/slow") return res.write("partial");
    if (req.url === "/empty") return res.writeHead(204).end();
    if (req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      return res.end(req.headers["x-test"] + body);
    }
    res.writeHead(429, { "Retry-After": "10" }).end("private");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.equal(await fetchData(url, {
    method: "POST", headers: { "X-Test": "a" }, body: "b",
  }), "ab");
  assert.equal(await fetchData(url + "/empty"), null);
  await assert.rejects(fetchData(url + "/private"), {
    name: "HttpError", status: 429, retryAfter: "10",
    message: "Upstream request failed (HTTP 429)",
  });
  await assert.rejects(fetchData(url + "/slow", { timeoutMs: 100 }), { name: "TimeoutError" });
});
