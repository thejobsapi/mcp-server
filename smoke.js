import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";

const client = new Client({ name: "smoke", version: "1" });
const [command, ...args] = process.argv.slice(2);
await client.connect(
  new StdioClientTransport({
    command: command || process.execPath,
    args: command ? args : ["server.js"],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      THEJOBSAPI_KEY: "",
      ...(command === "npx" && process.env.npm_config_cache
        ? { npm_config_cache: process.env.npm_config_cache }
        : {}),
    },
  }),
);
try {
  const { tools } = await client.listTools();
  assert.equal(tools.length, 5);
  for (const tool of tools) {
    assert.ok(tool.outputSchema, tool.name);
    for (const [key, property] of Object.entries(tool.inputSchema.properties)) {
      assert.ok(property.description, tool.name + "." + key);
    }
  }
  const options = await client.callTool({
    name: "list_search_options",
    arguments: {},
  });
  assert.equal(options.structuredContent.countries.CA, "Canada");
  const city = await client.callTool({
    name: "suggest_cities",
    arguments: { prefix: "Toron", country: "CA" },
  });
  assert.ok(city.structuredContent.suggestions.includes("Toronto, ON"));
  const call = async (args) => {
    const response = await client.callTool({
      name: "search_jobs",
      arguments: args,
    });
    assert.ok(!response.isError, response.content[0].text.slice(0, 80));
    return response.structuredContent;
  };
  const page = await call({ limit: 2 });
  assert.equal(page.jobs.length, 2);
  assert.ok(page.next_cursor);
  const next = await call({ limit: 2, cursor: page.next_cursor });
  assert.equal(new Set([...page.jobs, ...next.jobs].map((j) => j.id)).size, 4);
  console.log("Two distinct demo pages from", page.sample.size, "postings");
  const result = await client.complete({
    ref: { type: "ref/prompt", name: "jobs_by_city" },
    argument: { name: "city", value: "Toron" },
    context: { arguments: { country: "CA" } },
  });
  assert.ok(result.completion.values.includes("Toronto, ON"));
  console.log("Toronto completion passed");
  const detail = await client.callTool({
    name: "get_job",
    arguments: { id: 1 },
  });
  assert.equal(detail.isError, true);
} finally {
  await client.close();
}
