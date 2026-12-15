import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { opencode } from "../src/adapters/opencode.ts";
import { isolatedTmpdir, stubServer, toolTextServer } from "./helpers.ts";

function profile(mcpUrl: string) {
  const home = isolatedTmpdir();
  const cwd = join(home, "repo");
  mkdirSync(cwd);
  process.env["XDG_CONFIG_HOME"] = join(home, ".config");
  const context = { scope: "user" as const, cwd, home, apiKey: "test-key", mcpUrl };
  const marker = join(cwd, ".jitera.json");
  const path = opencode.mcpConfigPath(context);
  const load = async () => (await import(pathToFileURL(path).href)).default.server({ directory: cwd });
  return { context, marker, path, load };
}

test("OpenCode install is idempotent and removes only its own files", () => {
  const { context, path } = profile("https://example.test/mcp");
  assert.equal(opencode.install({ ...context, dryRun: true }).changed, true);
  assert.equal(existsSync(path), false);
  assert.equal(opencode.install(context).changed, true);
  assert.equal(opencode.install(context).changed, false);
  assert.equal(opencode.uninstall(context).changed, true);
  assert.equal(existsSync(path), false);
  writeFileSync(path, "export default {}");
  assert.throws(() => opencode.install(context), /different OpenCode plugin/);
  assert.equal(opencode.uninstall(context).changed, false);
  assert.ok(existsSync(path));
});

test("OpenCode skips missing, invalid and mismatched bindings and respects a manual MCP server", async () => {
  const { context, marker, load } = profile("https://example.test/mcp");
  opencode.install({ ...context, projectUuid: "one" });
  assert.deepEqual(await load(), {});
  for (const value of ["{", "{}", '{"project":" "}', '{"project":"two"}', '{"project":"one","environment":"studio-06"}']) {
    writeFileSync(marker, value);
    assert.deepEqual(await load(), {});
  }
  writeFileSync(marker, '{"project":"one"}');
  const hooks = await load();
  const config = { mcp: { jitera: { enabled: false } } };
  await hooks.config(config);
  assert.deepEqual(config.mcp.jitera, { enabled: false });
});

test("an existing MCP setup keeps its tools and can load memory on older deployments", async (t) => {
  const server = await stubServer((body, res) => {
    const { name } = body["params"] as { name: string };
    const response = name === "gather_jitera_context"
      ? { error: { code: -32601, message: "unknown tool" } }
      : { result: { content: [{ type: "text", text: "from recall" }] } };
    res.end(JSON.stringify({ jsonrpc: "2.0", id: body["id"], ...response }));
  });
  t.after(server.close);
  const { context, marker, load } = profile(server.url);
  writeFileSync(marker, '{"project":"one"}');
  opencode.install(context);
  const hooks = await load();
  const manual = { type: "remote", url: server.url };
  const config = { mcp: { jitera: manual } };
  await hooks.config(config);
  assert.equal(config.mcp.jitera, manual);
  const user = {
    info: { role: "user", sessionID: "session" },
    parts: [{ type: "text", text: "hello" }],
  };
  await hooks["experimental.chat.messages.transform"]({}, { messages: [user] });
  assert.match(user.parts[1]?.text ?? "", /from recall/);
  assert.equal(server.requests.length, 2);
});

test("OpenCode loads project context once per session and applies the same selection to MCP", async (t) => {
  const server = await toolTextServer("project memory");
  t.after(server.close);
  const { context, marker, load } = profile(server.url);
  writeFileSync(marker, '{"project":"one","agents":["docs"]}');
  opencode.install(context);
  const hooks = await load();
  const config = { model: "external/model", mcp: {} as Record<string, { command: string[] }> };
  await hooks.config(config);
  assert.equal(config.model, "external/model");
  assert.doesNotMatch(JSON.stringify(config), /test-key/);
  const transform = hooks["experimental.chat.messages.transform"];
  const messages = [{
    info: { role: "user", sessionID: "session" },
    parts: [{ type: "text", text: "explain this repo" }],
  }];
  await transform({}, { messages });
  await transform({}, { messages });
  assert.equal(messages[0]?.parts.length, 2);
  assert.match(messages[0]?.parts[1]?.text ?? "", /project memory/);
  assert.equal(server.requests.length, 1);
  assert.deepEqual(server.requests[0]?.["params"], {
    name: "gather_jitera_context",
    arguments: { task: "explain this repo", budget: 6000, agents: ["docs"] },
  });
  assert.equal(server.headers[0]?.["x-jitera-project"], "one");
  assert.equal(server.headers[0]?.authorization, "Bearer test-key");
  opencode.install({ ...context, apiKey: "replacement" });
  const command = config.mcp["jitera"]!.command;
  const invoke = () => new Promise<string>((resolve, reject) => {
    const child = execFile(process.execPath, command.slice(1), {
      env: { ...process.env, JITERA_PROJECT: "unrelated" },
    }, (error, stdout) => error ? reject(error) : resolve(stdout));
    child.stdin!.end(JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "recall_jitera_memory", arguments: {} },
    }) + "\n");
  });
  assert.match(await invoke(), /project memory/);
  assert.equal(server.headers[1]?.authorization, "Bearer replacement");
  assert.equal(server.headers[1]?.["x-jitera-project"], "one");
  assert.deepEqual(server.requests[1]?.["params"], {
    name: "recall_jitera_memory", arguments: { agents: ["docs"] },
  });
  rmSync(marker);
  assert.match(await invoke(), /connect init/);
  assert.equal(server.requests.length, 2);
});
