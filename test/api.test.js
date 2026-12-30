import test from "node:test";
import assert from "node:assert/strict";
import { run } from "../api.js";

function stub(t, data, options) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([new URL(url), init]);
    return Response.json(data, options);
  });
  return calls;
}
const job = {
  id: 123,
  title: "Analyst",
  url: "https://jobs.example.org/123",
  description_html: "skip",
  apply_url: "https://x:y@example.org",
};
process.env.THEJOBSAPI_KEY = "fixture-only";

test("sample never sends credentials and keeps pagination opaque", async (t) => {
  const calls = stub(t, { jobs: [job], next_cursor: "a+/=" });
  const result = await run("search_jobs", {
    city: "Albany, NY",
    cursor: "a+/=",
    remote: true,
  });
  const [[url, init]] = calls;
  assert.equal(url.origin, "https://api.thejobsapi.com");
  assert.equal(url.pathname, "/v1/demo/jobs");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    city: "Albany",
    state: "NY",
    cursor: "a+/=",
    remote: "true",
    limit: "5",
  });
  assert.equal(init.headers.Authorization, undefined);
  assert.equal(init.redirect, "error");
  assert.equal(result.next_cursor, "a+/=");
  assert.equal(result.jobs[0].apply_url, null);
  assert.equal(result.jobs[0].description_html, undefined);
});
test("reject unsupported filters, ambiguous regions and arbitrary destinations before fetch", async (t) => {
  const calls = stub(t, {});
  for (const args of [
    { mode: "invalid" },
    { country: "CA" },
    { skill: "Rust" },
    { limit: 26 },
    { city: "Albany, NY", region: "CA" },
    { url: "https://example.org" },
  ])
    await assert.rejects(run("search_jobs", args));
  await assert.rejects(run("get_job", { id: "../" }));
  assert.equal(calls.length, 0);
});
test("account mode maps provinces and regions, escapes keywords and uses a bearer header", async (t) => {
  const calls = stub(t, { jobs: [] });
  for (const [country, key] of [
    ["CA", "province"],
    ["US", "state"],
    ["GB", "region"],
    ["AU", "region"],
    ["DE", "region"],
  ]) {
    const args = {
      country,
      mode: "account",
      region: "XX",
      q: "C++ & data",
      has_salary: false,
      window: "7d",
    };
    await run("search_jobs", args);
    const [url, init] = calls.at(-1);
    assert.equal(url.pathname, "/v1/jobs");
    assert.equal(url.searchParams.get(key), "XX");
    assert.equal(url.searchParams.get("q"), args.q);
    assert.equal(url.searchParams.get("has_salary"), "false");
    assert.equal(init.headers.Authorization, "Bearer fixture-only");
    assert.ok(!url.href.includes("fixture-only"));
  }
});
test("detail includes plain text, excludes raw HTML and credentials", async (t) => {
  const calls = stub(t, { ...job, description_text: "Read this" });
  const result = await run("get_job", { id: 123 });
  assert.equal(calls[0][0].pathname, "/v1/jobs/123");
  assert.equal(result.description_text, "Read this");
  assert.equal(result.description_html, undefined);
});
test("stats country and rate limit do not leak upstream error bodies", async (t) => {
  const calls = stub(
    t,
    { message: "sensitive" },
    { status: 429, headers: { "Retry-After": "30" } },
  );
  await assert.rejects(run("job_stats", { country: "DE" }), {
    message: "HTTP 429. Retry after 30 seconds.",
  });
  assert.equal(
    calls[0][0].href,
    "https://api.thejobsapi.com/v1/stats?country=DE",
  );
});
test("city completion works across accents without credentials", async (t) => {
  const calls = stub(t, { places: ["Montréal, QC", "Toronto, ON"] });
  const result = await run("suggest_cities", {
    prefix: "montre",
    country: "CA",
  });
  assert.deepEqual(result.suggestions, ["Montréal, QC"]);
  assert.equal(calls[0][1].headers.Authorization, undefined);
});
test("missing account key fails locally", async (t) => {
  const calls = stub(t, {});
  delete process.env.THEJOBSAPI_KEY;
  await assert.rejects(
    run("search_jobs", { mode: "account" }),
    /THEJOBSAPI_KEY/,
  );
  assert.equal(calls.length, 0);
});
