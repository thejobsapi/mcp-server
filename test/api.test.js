import test from "node:test";
import assert from "node:assert/strict";
import { run, outputs, schemas } from "../api.js";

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

test("search options describe the exact supported markets and filters without a request", async (t) => {
  const calls = stub(t, {});
  const info = await run("list_search_options", {});
  assert.equal(calls.length, 0);
  assert.equal(info.countries.GB, "United Kingdom");
  assert.ok(info.account.employment_type.includes("PER_DIEM"));
  assert.deepEqual(info.demo.filters, [
    "title",
    "city",
    "region",
    "remote",
    "limit",
    "cursor",
  ]);
  assert.deepEqual(outputs.list_search_options.parse(info), info);
  for (const country of Object.keys(info.countries)) {
    assert.equal(schemas.job_stats.parse({ country }).country, country);
  }
});

test("usage comes from the same account response and never echoes non-counter headers", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url).pathname;
    const data = path.endsWith("/stats")
      ? { country: "CA", by_province: [{ province: "ON", active_jobs: 12 }] }
      : path.endsWith("/123")
        ? job
        : { jobs: [job] };
    return Response.json(data, {
      headers: {
        "x-jobs-remaining": "0",
        "x-requests-remaining": "123",
        "x-jobs-used": "unknown",
        "x-unrelated": "private",
        "x-requests-limit": "1000",
      },
    });
  });
  process.env.THEJOBSAPI_KEY = "fixture";
  for (const [tool, args] of [
    ["job_stats", { country: "CA" }],
    ["search_jobs", { mode: "account" }],
    ["get_job", { id: 123 }],
  ]) {
    const row = await run(tool, args);
    assert.deepEqual(outputs[tool].parse(row).usage, {
      jobs_remaining: 0,
      requests_remaining: 123,
      requests_limit: 1000,
    });
  }
  assert.equal((await run("search_jobs", {})).usage, undefined);
  assert.equal(fetch.mock.callCount(), 4);
  delete process.env.THEJOBSAPI_KEY;
});

test("unlimited plans do not present sentinel values as a real balance", async (t) => {
  process.env.THEJOBSAPI_KEY = "fixture";
  stub(
    t,
    { country: "US" },
    {
      headers: {
        "x-requests-limit": "2000000000",
        "x-requests-remaining": "1999999999",
      },
    },
  );
  assert.equal((await run("job_stats", {})).usage, undefined);
  delete process.env.THEJOBSAPI_KEY;
});
