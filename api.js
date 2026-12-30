import { z } from "zod";

const countries = {
  US: "United States",
  CA: "Canada",
  GB: "United Kingdom",
  AU: "Australia",
  DE: "Germany",
};
const countryCode = z.enum(Object.keys(countries));
const country = countryCode
  .default("US")
  .describe(
    "One market code. US by default. CA is Canada, GB is the United Kingdom, AU is Australia and DE is Germany.",
  );
const term = z.string().trim().min(1).max(200);
const types = [
  "FULL_TIME",
  "PART_TIME",
  "CONTRACTOR",
  "TEMPORARY",
  "INTERN",
  "VOLUNTEER",
  "PER_DIEM",
];
const accountFilters = {
  q: term.describe(
    "Words to match across title, employer and description, e.g. data analyst.",
  ),
  employer: term.describe(
    "Consecutive words from the employer name, e.g. Toronto Public Library.",
  ),
  skill: term.describe("Skill to match, e.g. Python."),
  employment_type: term.describe(
    "Employment type, e.g. PART_TIME or CONTRACTOR. See list_search_options for values.",
  ),
  has_salary: z
    .boolean()
    .describe(
      "True requires employer-stated pay. False excludes jobs with stated pay.",
    ),
  work_arrangement: z
    .enum(["remote", "hybrid", "on_site"])
    .describe(
      "Select one work arrangement. Omit remote when using this filter.",
    ),
  career_level: z
    .enum(["junior", "mid", "senior", "manager", "executive"])
    .describe("Seniority level to match."),
  window: z
    .enum(["1h", "24h", "7d", "14d", "30d", "90d", "6m"])
    .describe(
      "Maximum time since first observation, e.g. 7d for the last seven days.",
    ),
};
const demoFilters = ["title", "city", "region", "remote", "limit", "cursor"];
const options = {
  countries,
  demo: { country: "US", filters: demoFilters, sample_size: 500 },
  account: {
    filters: [...demoFilters, ...Object.keys(accountFilters)],
    employment_type: types,
    work_arrangement: accountFilters.work_arrangement.options,
    career_level: accountFilters.career_level.options,
    window: accountFilters.window.options,
  },
};
export const schemas = {
  list_search_options: z.strictObject({}),
  search_jobs: z.strictObject({
    mode: z
      .enum(["demo", "account"])
      .default("demo")
      .describe(
        "Use demo for the free US sample. Choose account explicitly for plan data and account-only filters.",
      ),
    country,
    title: term
      .optional()
      .describe(
        "Words in the job title, e.g. nurse. For a broader account search use q.",
      ),
    city: term
      .optional()
      .describe(
        "City name or exact label from suggest_cities, e.g. Austin, TX.",
      ),
    region: term
      .optional()
      .describe(
        "State, province or region code in the selected country. Must match a code included in city.",
      ),
    remote: z
      .boolean()
      .optional()
      .describe(
        "True includes only remote jobs. False excludes remote jobs. Omit to allow either.",
      ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(25)
      .default(5)
      .describe("Maximum postings in this page, from 1 to 25. Defaults to 5."),
    cursor: z
      .string()
      .min(1)
      .max(4096)
      .optional()
      .describe(
        "Exact next_cursor from the previous page. Omit on the first request and keep filters unchanged.",
      ),
    ...Object.fromEntries(
      Object.entries(accountFilters).map(([k, v]) => [
        k,
        v.optional().describe("Account only. " + v.description),
      ]),
    ),
  }),
  get_job: z.strictObject({
    id: z
      .number()
      .int()
      .positive()
      .safe()
      .describe(
        "Positive numeric posting ID from an account search_jobs result, not a URL or employer ID.",
      ),
  }),
  job_stats: z.strictObject({ country }),
  suggest_cities: z.strictObject({
    country,
    prefix: term.describe(
      "Start of a city name, e.g. Toron or montre. Matching ignores case and accents. Omit the region code.",
    ),
  }),
};
const counts = z
  .record(z.string(), z.number().int().nonnegative())
  .describe(
    "Reported account counters only, including jobs_remaining and requests_remaining when available.",
  )
  .optional();
const posting = z.looseObject({
  id: z.union([z.number(), z.string()]),
  title: z.string(),
  url: z.string().nullable(),
  apply_url: z.string().nullable(),
});
const breakdown = z
  .array(z.looseObject({ active_jobs: z.union([z.number(), z.string()]) }))
  .optional();
export const outputs = {
  list_search_options: z.object({
    countries: z.record(z.string(), z.string()),
    demo: z.object({
      country: z.string(),
      sample_size: z.number(),
      filters: z.array(z.string()),
    }),
    account: z.record(z.string(), z.array(z.string())),
  }),
  search_jobs: z.object({
    mode: z.enum(["account", "demo"]),
    country: countryCode,
    jobs: z.array(posting),
    next_cursor: z.string().nullable(),
    sample: z.looseObject({}).optional(),
    usage: counts,
  }),
  suggest_cities: z.object({
    country: countryCode,
    suggestions: z
      .array(z.string())
      .max(10)
      .describe(
        "City and region labels ranked by the public place index. Empty when nothing matches.",
      ),
    source: z.string().optional(),
  }),
  get_job: posting.extend({
    description_text: z.string().optional(),
    usage: counts,
  }),
  job_stats: z.looseObject({
    country: countryCode,
    generated_at: z.string().optional(),
    by_source: breakdown,
    by_state: breakdown,
    by_province: breakdown,
    by_region: breakdown,
    boards: z.array(z.looseObject({})).optional(),
    usage: counts,
  }),
};

function usage(headers) {
  const values = {};
  for (const kind of ["jobs", "requests"]) {
    const limit = headers.get("x-" + kind + "-limit");
    if (limit === "2000000000") continue;
    for (const field of ["limit", "used", "remaining"]) {
      const value = headers.get("x-" + kind + "-" + field);
      if (/^\d{1,12}$/.test(value ?? ""))
        values[kind + "_" + field] = Number(value);
    }
  }
  return Object.keys(values).length ? values : undefined;
}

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
  const data = await response.json();
  if (key) data.usage = usage(response.headers);
  return data;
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
  if (detail && job.usage) result.usage = job.usage;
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
  if (name === "list_search_options") return options;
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
    ...(data.usage ? { usage: data.usage } : {}),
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
