import { z } from "zod";

const country = z.enum(["US", "CA", "GB", "AU", "DE"]).default("US");
const term = z.string().trim().min(1).max(200);
const accountFilters = {
  q: term,
  employer: term,
  skill: term,
  employment_type: term,
  has_salary: z.boolean(),
  work_arrangement: z.enum(["remote", "hybrid", "on_site"]),
  career_level: z.enum(["junior", "mid", "senior", "manager", "executive"]),
  window: z.enum(["1h", "24h", "7d", "14d", "30d", "90d", "6m"]),
};
export const schemas = {
  search_jobs: z.strictObject({
    mode: z.enum(["demo", "account"]).default("demo"),
    country,
    title: term.optional(),
    city: term.optional().describe("City or a suggestion such as Toronto, ON"),
    region: term.optional().describe("State, province or region code"),
    remote: z.boolean().optional(),
    limit: z.number().int().min(1).max(25).default(5),
    cursor: z.string().min(1).max(4096).optional(),
    ...Object.fromEntries(
      Object.entries(accountFilters).map(([k, v]) => [
        k,
        v.optional().describe("Account only"),
      ]),
    ),
  }),
  get_job: z.strictObject({ id: z.number().int().positive().safe() }),
  job_stats: z.strictObject({ country }),
  suggest_cities: z.strictObject({ country, prefix: term }),
};

class PublicError extends Error {}
async function request(url, key) {
  const headers = { Accept: "application/json" };
  if (key) headers.Authorization = "Bearer " + key;
  const response = await fetch(url, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const wait = response.headers.get("retry-after");
    const hint = {
      401: "Check THEJOBSAPI_KEY locally.",
      403: "Check plan and country access.",
      404: "No matching record.",
      429: /^\d{1,8}$/.test(wait)
        ? "Retry after " + wait + " seconds."
        : "Try again later.",
    };
    throw new PublicError(
      "HTTP " +
        response.status +
        ". " +
        (hint[response.status] ?? "Check the request or try again later."),
    );
  }
  return response.json();
}

function safeLink(value) {
  if (typeof value !== "string" || /[\s\\\x00-\x1f\x7f]/.test(value))
    return null;
  try {
    const url = new URL(value);
    if (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      url.port !== "0"
    )
      return url.href;
  } catch {}
  return null;
}

function listing(job, detail = false) {
  if (!job || typeof job.title !== "string" || job.id == null)
    throw new Error();
  const {
    id,
    title,
    organization,
    country,
    locations,
    remote,
    work_arrangement,
    employment_types,
    salary,
    posted_at,
    valid_through,
    status,
    source,
  } = job;
  const result = {
    id,
    title,
    organization,
    country,
    locations,
    remote,
    work_arrangement,
    employment_types,
    salary,
    posted_at,
    valid_through,
    status,
    source,
    url: safeLink(job.url),
    apply_url: safeLink(job.apply_url),
  };
  if (detail && typeof job.description_text === "string")
    result.description_text = job.description_text.slice(0, 12000);
  return result;
}

const indexes = new Map();
const normalize = (s) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
async function suggest({ country, prefix }) {
  if (!indexes.has(country)) {
    const data = await request(
      "https://thejobsapi.com/integration-cities/" + country + ".json",
    );
    if (!Array.isArray(data.places)) throw new Error();
    indexes.set(country, data);
  }
  const { places, source } = indexes.get(country);
  const start = normalize(prefix);
  return {
    country,
    suggestions: places
      .filter((p) => normalize(p).startsWith(start))
      .slice(0, 10),
    source,
  };
}

async function execute(name, args) {
  if (name === "suggest_cities") return suggest(args);
  const demo = args.mode === "demo";
  const key = demo ? undefined : process.env.THEJOBSAPI_KEY?.trim();
  if (!demo && !/^[!-~]+$/.test(key ?? ""))
    throw new PublicError(
      "Set THEJOBSAPI_KEY locally or use search_jobs in demo mode.",
    );
  const root = "https://api.thejobsapi.com/v1/";
  if (name === "get_job")
    return listing(await request(root + "jobs/" + args.id, key), true);
  if (name === "job_stats")
    return request(root + "stats?country=" + args.country, key);

  const { country, mode, city, region, ...filters } = args;
  if (
    demo &&
    (country !== "US" ||
      Object.keys(accountFilters).some((k) => filters[k] !== undefined))
  )
    throw new PublicError(
      "The US sample supports title, city, region, remote, limit and cursor. Use account mode for other filters.",
    );
  const url = new URL(root + (demo ? "demo/jobs" : "jobs"));
  if (!demo) url.searchParams.set("country", country);
  const parts = city?.match(/^(.+),\s*([A-Za-z0-9-]{1,8})$/);
  if (parts && region && region.toUpperCase() !== parts[2].toUpperCase())
    throw new PublicError("The city and region disagree.");
  if (city) filters.city = parts ? parts[1].trim() : city;
  const area = region || parts?.[2];
  if (area)
    filters[{ US: "state", CA: "province" }[country] ?? "region"] = area;
  for (const [k, v] of Object.entries(filters))
    if (v !== undefined) url.searchParams.set(k, String(v));
  const data = await request(url, key);
  if (!Array.isArray(data.jobs)) throw new Error();
  return {
    mode,
    country,
    sample: demo ? data.sample : undefined,
    jobs: data.jobs.map((job) => listing(job)),
    next_cursor: data.next_cursor ?? null,
  };
}

export async function run(name, input) {
  try {
    const args = schemas[name].parse(input);
    return await execute(name, args);
  } catch (err) {
    if (err instanceof PublicError) throw err;
    throw new PublicError(
      err instanceof z.ZodError
        ? "Check tool arguments."
        : "Could not read the public API response. Try again later.",
    );
  }
}
