import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const readme = readFileSync(new URL("./README.md", import.meta.url), "utf8");
const example = readme.match(/```json\s+([\s\S]*?)```/);
assert.ok(example, "Missing client configuration in README.md");
const { command, args } = JSON.parse(example[1]).mcpServers.thejobsapi;
assert.equal(command, "npx");
assert.equal(args.length, 3);
assert.equal(args[0], "-y");
assert.match(
  args[1],
  /^--package=https:\/\/github\.com\/thejobsapi\/mcp-server\/releases\/download\/v(\d+\.\d+\.\d+)\/thejobsapi-mcp-\1\.tgz$/,
);
assert.equal(args[2], "thejobsapi-mcp");
assert.ok(
  readme.includes(["--", command, ...args].join(" ")),
  "Claude Code install differs from the JSON example",
);

execFileSync(process.execPath, ["smoke.js", command, ...args], {
  cwd: new URL(".", import.meta.url),
  stdio: "inherit",
});
