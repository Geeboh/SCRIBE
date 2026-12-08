import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { emulateHost } from "../scripts/omp-host-emulator.mjs";

const script = fileURLToPath(new URL("../scripts/omp-host-emulator.mjs", import.meta.url));

test("emulated receipt captures registration schemas and stable scheduling intent", async () => {
  const receipt = await emulateHost({ root: process.cwd() });
  assert.equal(receipt.schemaVersion, 1);
  assert.equal(receipt.kind, "omp-emulation-receipt");
  assert.equal(receipt.evidenceClass, "emulated-host");
  assert.equal(receipt.qualificationStatus, "emulated-only");
  assert.equal(receipt.qualification.liveOmp, false);
  assert.equal(receipt.liveObserved, false);
  assert.ok(receipt.limitations.length > 0);
  const registrations = receipt.events.filter(event => event.type === "tool-registered");
  assert.deepEqual(registrations.map(event => [event.name, event.approval]), [
    ["documenter_state", "write"], ["documenter_inspect", "read"]
  ]);
  assert.deepEqual(registrations.map(event => event.parameters.action.values), [
    ["scan", "record", "publish", "plan", "overhaul", "archive", "stage", "validate", "promote", "resume", "restore", "page", "scan-v2", "doctor", "intelligence", "style", "ocr"],
    ["status", "check", "preview", "archives", "doctor", "details", "style", "ocr", "intelligence"]
  ]);
  assert.deepEqual(receipt.events.filter(event => event.type === "command-registered").map(event => event.name), ["scribe", "documenter"]);
  assert.deepEqual(receipt.events.filter(event => event.type === "command-scheduled").map(event => [event.idle, event.scheduling, event.deliverAs]), [
    [true, "immediate", null], [false, "followUp", "followUp"]
  ]);
  assert.deepEqual(receipt.events.map(event => event.order), receipt.events.map((_, index) => index + 1));
});

test("read and write adapter decisions return synthetic direct-tool result envelopes", async () => {
  const receipt = await emulateHost();
  const results = receipt.events.filter(event => ["tool-adapter-result", "tool-blocked"].includes(event.type));
  assert.deepEqual(results.map(event => [event.name, event.approval, event.decision]), [
    ["documenter_inspect", "read", "approved"], ["documenter_state", "write", "approved"], ["documenter_state", "write", "denied"]
  ]);
  assert.equal(results[0].result.details.emulated, true);
  assert.equal(results[0].result.details.action, "status");
  assert.equal(results[1].result.details.emulated, true);
  assert.equal(results[1].result.details.action, "scan");
  assert.equal(results[2].type, "tool-blocked");
  assert.equal(results[2].result.isError, true);
  assert.equal(results[2].result.details.approvalDecision, "denied");
});

test("malformed, cancelled and root-boundary tool calls return errors", async () => {
  const receipt = await emulateHost();
  const errors = receipt.events.filter(event => event.type === "tool-error");
  assert.deepEqual(errors.map(event => event.scenario), ["malformed-json", "cancelled", "root-boundary"]);
  assert.match(errors[0].error, /JSON/);
  assert.match(errors[1].error, /cancelled/);
  assert.match(errors[2].error, /session directory or a directory beneath it/);
  assert.ok(errors.every(event => event.isError));
});

test("worker failure and coordinator fallback are explicit synthetic events", async () => {
  const receipt = await emulateHost();
  const tail = receipt.events.slice(-2);
  assert.deepEqual(tail.map(event => event.type), ["worker-failure", "coordinator-fallback"]);
  assert.ok(tail.every(event => event.synthetic));
  assert.equal(tail[0].error, tail[1].cause);
  assert.equal(receipt.liveObserved, false);
  assert.ok(receipt.limitations.some(item => /not runtime observations/.test(item)));
});

test("emulator rejects the filesystem root", async () => {
  await assert.rejects(() => emulateHost({ root: "/" }), /filesystem root/);
});
test("CLI writes a deterministic emulated-only receipt to --output", () => {
  const dir = mkdtempSync(join(tmpdir(), "scribe-emulator-"));
  try {
    const output = join(dir, "receipt.json");
    const result = spawnSync(process.execPath, [script, "--root", dir, "--output", output], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "");
    const receipt = JSON.parse(readFileSync(output, "utf8"));
    assert.equal(receipt.kind, "omp-emulation-receipt");
    assert.equal(receipt.evidenceClass, "emulated-host");
    assert.equal(receipt.qualificationStatus, "emulated-only");
    assert.equal(receipt.liveObserved, false);
    assert.equal(receipt.root, "<provided>");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
