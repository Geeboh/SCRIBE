import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import documenter from "../src/index.js";

const repository = fileURLToPath(new URL("../", import.meta.url));
const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const cli = fileURLToPath(new URL("../scripts/documenter.mjs", import.meta.url));
const installScripts = ["distribution/scribe-install.sh", "distribution/omp-documenter-install.sh"];
const uninstallScripts = ["distribution/scribe-uninstall.sh", "distribution/omp-documenter-uninstall.sh"];
const identity = "SCRIBE (Source-grounded Code Reference & Intelligent Bookkeeping Engine)";
const tagline = "Your code tells the story. SCRIBE makes it readable.";

function run(command, args) {
  return spawnSync(command, args, { cwd: repository, encoding: "utf8" });
}

function extensionHost() {
  const captured = { tools: [], commands: [], prompts: [], notices: [] };
  const schema = { optional() { return this; } };
  documenter({
    zod: { object: () => schema, enum: () => schema, string: () => schema, boolean: () => schema },
    registerTool: tool => captured.tools.push(tool),
    registerCommand: (name, value) => captured.commands.push({ name, ...value }),
    sendUserMessage: (...args) => captured.prompts.push(args)
  });
  return {
    captured,
    ctx: { cwd: repository, isIdle: () => true, ui: { notify: (...args) => captured.notices.push(args) } }
  };
}

test("SCRIBE and legacy package bins share one CLI and SCRIBE help identity", () => {
  assert.equal(packageJson.name, "omp-documenter");
  assert.equal(packageJson.bin.scribe, "./scripts/documenter.mjs");
  assert.equal(packageJson.bin["omp-documenter"], packageJson.bin.scribe);

  const result = run(process.execPath, [cli, "--help"]);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes(identity));
  assert.ok(result.stdout.includes(tagline));
  assert.match(result.stdout, /Compatibility:.*omp-documenter/s);
  assert.match(result.stdout, /Usage:\n  scribe /);
});

test("SCRIBE and legacy OMP commands register once and dispatch through one handler", async () => {
  const { captured, ctx } = extensionHost();
  assert.deepEqual(captured.commands.map(command => command.name), ["scribe", "documenter"]);
  assert.equal(captured.commands[0].handler, captured.commands[1].handler);
  assert.ok(captured.commands[0].description.includes(identity));
  assert.ok(captured.commands[0].description.includes(tagline));
  assert.match(captured.commands[0].description, /\/documenter.*compatible/);
  assert.deepEqual(captured.tools.map(tool => tool.name), ["documenter_state", "documenter_inspect"]);

  await captured.commands[0].handler("wizard", ctx);
  await captured.commands[1].handler("wizard", ctx);
  assert.equal(captured.prompts.length, 2);
  assert.equal(captured.prompts[0][0], captured.prompts[1][0]);
  assert.equal(captured.notices.length, 0);
});

test("new and legacy distribution wrappers keep valid shell syntax and help", () => {
  for (const script of [...installScripts, ...uninstallScripts]) {
    const file = `${repository}/${script}`;
    const syntax = run("bash", ["-n", file]);
    assert.equal(syntax.status, 0, syntax.stderr);

    const help = run("bash", [file, "--help"]);
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, script.includes("uninstall") ? /\.documenter/ : /\.local\/share\/omp-documenter/);
  }

  const installHelp = run("bash", [`${repository}/distribution/scribe-install.sh`, "--help"]);
  assert.ok(installHelp.stdout.includes(identity));
  assert.ok(installHelp.stdout.includes(tagline));
  assert.match(installHelp.stdout, /SCRIBE_RELEASE_BASE_URL.*DOCUMENTER_RELEASE_BASE_URL/);
});
