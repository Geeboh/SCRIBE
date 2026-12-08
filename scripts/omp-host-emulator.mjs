#!/usr/bin/env node

import { realpathSync, writeFileSync } from "node:fs";
import { parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import registerExtension from "../src/index.js";

const limitations = [
  "In-process emulation only; no live OMP host, model, worker, approval service, or fallback was observed or enforced.",
  "Allowed tool calls return synthetic adapter results and never execute SCRIBE operations.",
  "Worker failure and coordinator fallback events are synthetic scenarios, not runtime observations."
];

function schema() {
  return {
    kind: "unknown",
    values: undefined,
    optional() { this.optionalValue = true; return this; },
    describe(description) { this.description = description; return this; }
  };
}

function captureHost() {
  const captured = { tools: [], commands: [], prompts: [], messages: [], notices: [] };
  const pi = {
    zod: {
      object: shape => Object.assign(schema(), { kind: "object", shape }),
      enum: values => Object.assign(schema(), { kind: "enum", values }),
      string: () => Object.assign(schema(), { kind: "string" }),
      boolean: () => Object.assign(schema(), { kind: "boolean" })
    },
    registerTool: tool => captured.tools.push(tool),
    registerCommand: (name, command) => captured.commands.push({ name, ...command }),
    sendUserMessage: (...args) => captured.prompts.push(args),
    sendMessage: (...args) => captured.messages.push(args)
  };
  registerExtension(pi);
  return captured;
}

function metadata(tool) {
  const fields = tool.parameters.shape;
  return {
    name: tool.name,
    label: tool.label,
    approval: tool.approval,
    description: tool.description,
    parameters: Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, {
      type: field.kind,
      ...(field.values ? { values: [...field.values] } : {}),
      ...(field.optionalValue ? { optional: true } : {})
    }]))
  };
}

function adapterResult(toolName, action, decision) {
  const details = { ok: true, emulated: true, tool: toolName, action, approvalDecision: decision };
  return { content: [{ type: "text", text: JSON.stringify(details, null, 2) }], details };
}

export async function emulateHost({ root = process.cwd() } = {}) {
  const cwd = realpathSync(resolve(root));
  if (parse(cwd).root === cwd) throw new Error("Emulator root must not be the filesystem root.");
  const captured = captureHost();
  const events = [];
  let order = 0;
  const event = (type, data = {}) => events.push({ schemaVersion: 1, order: ++order, type, source: "omp-host-emulator", simulated: true, live: false, ...data });

  for (const tool of captured.tools) event("tool-registered", metadata(tool));
  for (const command of captured.commands) event("command-registered", { name: command.name });

  for (const [idle, scheduling] of [[true, "immediate"], [false, "followUp"]]) {
    const command = captured.commands.find(item => item.name === "scribe");
    await command.handler("initial", {
      cwd,
      isIdle: () => idle,
      ui: { notify: (...args) => captured.notices.push(args) }
    });
    const [, options] = captured.prompts.at(-1);
    event("command-scheduled", { command: "scribe", mode: "initial", idle, scheduling, deliverAs: options.deliverAs ?? null });
    event("model-handoff", { command: "scribe", execution: "not-run", modelResponse: "not-observed" });
  }

  for (const [toolName, decision] of [["documenter_inspect", "approved"], ["documenter_state", "approved"], ["documenter_state", "denied"]]) {
    const tool = captured.tools.find(item => item.name === toolName);
    const action = toolName === "documenter_inspect" ? "status" : "scan";
    event("tool-requested", { name: toolName, approval: tool.approval, action });
    event("approval-requested", { name: toolName, approval: tool.approval, decision });
    event("approval-decided", { name: toolName, approval: tool.approval, decision });
    const result = decision === "approved"
      ? adapterResult(toolName, action, decision)
      : { content: [{ type: "text", text: "Emulated approval denied." }], details: { ok: false, emulated: true, approvalDecision: decision }, isError: true };
    event(decision === "approved" ? "tool-adapter-result" : "tool-blocked", { name: toolName, approval: tool.approval, decision, action, result });
    event("tool-completed", { name: toolName, approval: tool.approval, decision, action, isError: result.isError === true });
  }

  const inspect = captured.tools.find(item => item.name === "documenter_inspect");
  const errorCases = [
    { name: "malformed-json", params: { action: "status", inputJson: "{" } },
    { name: "cancelled", params: { action: "status" }, signal: AbortSignal.abort() },
    { name: "root-boundary", params: { action: "status", root: ".." } }
  ];
  for (const scenario of errorCases) {
    const result = await inspect.execute("emulated", scenario.params, scenario.signal, undefined, { cwd });
    event("tool-error", { scenario: scenario.name, error: result.details.error, isError: result.isError === true });
  }

  event("worker-failure", { synthetic: true, worker: "emulated-worker", error: "Synthetic worker failure." });
  event("coordinator-fallback", { synthetic: true, coordinator: "emulated-coordinator", cause: "Synthetic worker failure." });

  return {
    schemaVersion: 1,
    kind: "omp-emulation-receipt",
    evidenceClass: "emulated-host",
    qualificationStatus: "emulated-only",
    qualification: { mode: "emulated", liveOmp: false, liveQualification: "not-run", modelExecution: "not-run", workerExecution: "simulated", fallbackExecution: "simulated" },
    liveObserved: false,
    root: "<provided>",
    limitations,
    events
  };
}

function parseArgs(args) {
  const options = { root: process.cwd(), output: null };
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key !== "--root" && key !== "--output") throw new Error(`Unknown option: ${key}`);
    const value = args[++i];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${key}`);
    options[key === "--root" ? "root" : "output"] = value;
  }
  return options;
}

async function main() {
  try {
    const options = parseArgs(process.argv.slice(2));
    const receipt = await emulateHost({ root: options.root });
    const output = `${JSON.stringify(receipt, null, 2)}\n`;
    if (options.output) writeFileSync(resolve(options.output), output, { encoding: "utf8", flag: "wx" });
    else process.stdout.write(output);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
