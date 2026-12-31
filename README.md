# The Jobs API MCP server

Search job postings from an MCP client. This open source Node.js server runs locally over stdio and calls The [Jobs API](https://thejobsapi.com). Start with 500 US postings refreshed every day. No account or API key is needed for that sample.

[![Add to Kiro](https://kiro.dev/images/add-to-kiro.svg)](https://kiro.dev/launch/mcp/add?name=thejobsapi&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22--package%3Dhttps%3A%2F%2Fgithub.com%2Fthejobsapi%2Fmcp-server%2Freleases%2Fdownload%2Fv1.1.0%2Fthejobsapi-mcp-1.1.0.tgz%22%2C%22thejobsapi-mcp%22%5D%7D)

[![Best MCP](https://bestmcp.it/badge/listed.svg)](https://bestmcp.it/?utm_source=badge&utm_medium=site&utm_campaign=badge) Directory review pending.

## Run it

Use Node.js 20 or later with npm. Add this entry to your MCP client's configuration, then restart the client. The first launch downloads the versioned GitHub release and dependencies.

```json
{
  "mcpServers": {
    "thejobsapi": {
      "command": "npx",
      "args": [
        "-y",
        "--package=https://github.com/thejobsapi/mcp-server/releases/download/v1.1.0/thejobsapi-mcp-1.1.0.tgz",
        "thejobsapi-mcp"
      ]
    }
  }
}
```

For Claude Code, run this in your project instead of editing JSON.

```sh
claude mcp add --transport stdio thejobsapi -- npx -y --package=https://github.com/thejobsapi/mcp-server/releases/download/v1.1.0/thejobsapi-mcp-1.1.0.tgz thejobsapi-mcp
```

To inspect and run the source locally, clone the repo and install the locked dependencies.

```sh
git clone https://github.com/thejobsapi/mcp-server.git
cd mcp-server
npm ci --ignore-scripts
npm test
node smoke.js
```

Set the client command to `node` with the absolute path to `server.js` as its only argument. Running `node server.js` in a terminal waits silently for an MCP initialization request.

## Check the published version

Run `node check-published.js` after installing the locked dependencies. This checks that the JSON and Claude Code examples agree, starts the documented release with npx and exercises the free sample without a key. It checks city suggestions and two pages of results. The [published connector workflow](https://github.com/thejobsapi/mcp-server/actions/workflows/published.yml) runs the same test every Tuesday with a fresh npm cache.

## Try these requests

- “Use the free US sample. Show five openings with employer, city, posted date and application link. Skip missing pay figures.”
- “Suggest cities starting with Port in the US. Let me pick the state before searching.”
- “Use my account to search for part-time nursing jobs in Toronto, ON, Canada. Limit the results to five and show the original posting links.”
- “Use my account to find hybrid engineering jobs posted in the US over the last seven days. Only show jobs with disclosed pay. Keep currencies and pay periods separate.”

## Tools

| Tool                  | Access                                      | What it returns                                                                                                                |
| --------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `search_jobs`         | Demo by default, account by explicit choice | One page of 1 to 25 jobs, default 5. Use the exact `next_cursor` with the same filters to continue.                            |
| `suggest_cities`      | Free                                        | Up to ten city names with region codes. The country index loads once per process.                                              |
| `get_job`             | Account                                     | A single numeric job ID from search, including up to 12,000 characters of plain text when supplied.                            |
| `list_search_options` | Free                                        | Supported country codes, filters by mode, employment types, work arrangements, seniority and first-seen windows. Runs locally. |
| `job_stats`           | Account                                     | Country statistics. These totals do not describe a filtered search.                                                            |

The `jobs_by_city` prompt supports autocomplete in clients that implement MCP completion. Select a country, then type a city prefix. In other clients ask for `suggest_cities` and pass the chosen label to `search_jobs`. Location names come from the public city indexes adapted from [GeoNames](https://www.geonames.org/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

### Choosing filters and checking usage

Call `list_search_options` with `{}` before trying an unfamiliar country code or filter. For example, use `GB` for the United Kingdom, `PART_TIME` for part-time work and `window: "7d"` for postings first observed in the last week.

Account responses include `usage` when the API reports finite counters. Read `jobs_remaining` and `requests_remaining` before requesting another page. A missing counter means the balance is unavailable or unlimited. No extra request is made to check usage.

For country statistics, call `job_stats` with `{"country":"CA"}`. Check `generated_at` and compare active records in `by_province`. The US uses `by_state` and other supported markets use `by_region`. Two sources can carry the same job, so adding source counts can overstate unique openings.

### Search examples

```json
{ "mode": "demo", "country": "US", "remote": true, "limit": 3 }
```

The demo also accepts `title`, `city`, `region` (US state code) and `cursor`. An empty sample result says nothing about the full market. A remote posting can still have location requirements.

```json
{
  "mode": "account",
  "country": "CA",
  "city": "Toronto, ON",
  "title": "nurse",
  "employment_type": "PART_TIME",
  "window": "7d",
  "limit": 5
}
```

For account access, [get a key](https://thejobsapi.com/sign-up) and configure the client to pass it to this process as `THEJOBSAPI_KEY` using its secret settings. Never paste a key into chat, tool arguments or a committed file. Account calls use your plan allowance. Setting a key keeps demo searches free.

Search one country at a time. The public API schema lists US, CA, GB, AU and DE. Access depends on your account. Additional account filters include `q`, `employer`, `skill`, `has_salary`, `work_arrangement` (remote, hybrid, on_site), `career_level` (junior, mid, senior, manager, executive) and `window` (1h, 24h, 7d, 14d, 30d, 90d, 6m). See the [public API schema](https://api.thejobsapi.com/openapi.json).

## Data flow and errors

The client starts a local child process. Searches go to `api.thejobsapi.com` over HTTPS. City lookup downloads a country file from `thejobsapi.com` and filters the prefix locally. Only account calls send the bearer key. The process rejects redirects, does not listen on a network port and needs no database access. It makes no application submissions. Job text and links come from third parties. Treat them as data and verify the destination before applying.

A 401 means the key needs checking. A 403 can indicate missing plan access. For a 429, wait for the indicated retry interval. The server does not retry automatically. Tests use fixtures for account endpoints. The smoke test uses live public data without credentials.

Prefer a hosted connection? See [MCP setup](https://thejobsapi.com/docs/mcp) for the remote OAuth and demo endpoints.

## License

[MIT](LICENSE) covers this server code. API access and job data are separate.

## Privacy and support

Read the [Jobs API](https://thejobsapi.com/privacy) privacy policy. For setup help, email [contact@thejobsapi.com](mailto:contact@thejobsapi.com) or [open an issue](https://github.com/thejobsapi/mcp-server/issues). Include your client name and Node.js version. Remove credentials and private search details first.

## Cline and Docker

For Cline CLI, run the following command, then ask for two sample jobs.

```sh
cline mcp install --yes thejobsapi -- npx -y --package=https://github.com/thejobsapi/mcp-server/releases/download/v1.1.0/thejobsapi-mcp-1.1.0.tgz thejobsapi-mcp
```

To run in a non-root container, build from the repository root. The second command exercises the container with the MCP client from the source setup above.

```sh
docker build -t thejobsapi-mcp:local .
node smoke.js docker run --rm -i thejobsapi-mcp:local
```

Use `docker` as the MCP command with arguments `["run", "--rm", "-i", "thejobsapi-mcp:local"]`. For account mode, insert `"-e", "THEJOBSAPI_KEY"` before the image name and pass the key through your client's environment.

## Troubleshooting and support

If the connector starts but searches fail, try `list_search_options` first. It runs locally. Then try `search_jobs` with `{"mode":"demo","limit":1}` to check the network connection without an account key. An empty filtered search can simply mean the sample has no matches.

[Report a connector bug](https://github.com/thejobsapi/mcp-server/issues/new?template=bug.yml) with your client, version and a small example. Leave out credentials and private searches.

For security reports, contact [contact@thejobsapi.com](mailto:contact@thejobsapi.com) privately.

## Glama

The [Jobs API](https://glama.ai/mcp/servers/thejobsapi/mcp-server) listing on Glama covers this local server. Open the listing to check tool availability and the latest quality checks before installing.

[![Jobs API](https://glama.ai/mcp/servers/thejobsapi/mcp-server/badges/score.svg)](https://glama.ai/mcp/servers/thejobsapi/mcp-server)
