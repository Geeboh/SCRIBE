#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
export const included = ["package.json", "package-lock.json", "README.md", "CHANGELOG.md", "LICENSE", ".gitignore", "src", "lib", "scripts", "skills", "templates", "docs", "qualification", "tests"];

export function collectPackage(root = packageRoot) {
  const files = [];
  function visit(relative) {
    const absolute = path.join(root, relative);
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) throw new Error(`Distribution cannot include a symlink: ${relative}`);
    if (stat.isDirectory()) {
      for (const child of fs.readdirSync(absolute).sort()) visit(`${relative}/${child}`);
    } else if (stat.isFile()) {
      const bytes = fs.readFileSync(absolute);
      files.push({ path: relative, mode: relative.startsWith("scripts/") && relative.endsWith(".mjs") ? 0o755 : 0o644, sha256: sha256(bytes), base64: bytes.toString("base64") });
    } else throw new Error(`Distribution cannot include a special file: ${relative}`);
  }
  for (const item of included) visit(item);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

export function buildInstaller(output, root = packageRoot) {
  const manifest = { name: "omp-documenter", version: JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version, files: collectPackage(root) };
  const program = `#!/usr/bin/env node
// SCRIBE self-contained installer. Writes only to a new destination.
// No network requests, subprocesses, package installation or OMP configuration changes.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

const distribution = ${JSON.stringify(manifest)};
const hash = value => crypto.createHash("sha256").update(value).digest("hex");

function ensureSafeParents(destination) {
  const parsed = path.parse(destination);
  let current = parsed.root;
  for (const part of path.relative(parsed.root, destination).split(path.sep)) {
    if (!part) continue;
    current = path.join(current, part);
    let stat;
    try { stat = fs.lstatSync(current); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      fs.mkdirSync(current, { mode: 0o700 });
      stat = fs.lstatSync(current);
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error("Destination parent must be a normal directory: " + current);
  }
}
let createdDestination = false;
let destination;
let staging;
try {
  const args = process.argv.slice(2);
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    process.stdout.write("Usage: node omp-documenter-" + distribution.version + "-install.mjs [new-destination-directory]\\nInstalls SCRIBE without network requests, subprocesses, package installation or OMP configuration changes. The omp-documenter installer path remains supported.\\n");
  } else {
    if (args.length > 1) throw new Error("Expected at most one destination directory. Use --help.");
    destination = path.resolve(args[0] || path.join(os.homedir(), ".local", "share", "omp-documenter-" + distribution.version));
    staging = destination + ".staging-" + process.pid;
    let exists = false;
    try { fs.lstatSync(destination); exists = true; } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (exists) throw new Error("Destination already exists; no files were changed. Choose a new directory: " + destination);
    const seen = new Set();
    for (const file of distribution.files) {
      if (!file.path || file.path.startsWith("/") || file.path.includes("\\\\") || /^[A-Za-z]:/.test(file.path) || file.path.split("/").some(part => !part || part === "." || part === "..") || seen.has(file.path)) throw new Error("Invalid packaged path.");
      seen.add(file.path);
      if (hash(Buffer.from(file.base64, "base64")) !== file.sha256) throw new Error("Package content check failed: " + file.path);
    }
    ensureSafeParents(path.dirname(destination));
    fs.mkdirSync(staging, { mode: 0o700 });
    createdDestination = true;
    for (const file of distribution.files) {
      const absolute = path.join(staging, ...file.path.split("/"));
      ensureSafeParents(path.dirname(absolute));
      fs.writeFileSync(absolute, Buffer.from(file.base64, "base64"), { flag: "wx", mode: file.mode });
      if (hash(fs.readFileSync(absolute)) !== file.sha256) throw new Error("Installed content check failed: " + file.path);
    }
    fs.writeFileSync(path.join(staging, ".omp-documenter-install.json"), JSON.stringify({ schemaVersion: 1, package: distribution.name, version: distribution.version, managedBy: "omp-documenter-installer" }) + "\\n", { flag: "wx", mode: 0o600 });
    fs.renameSync(staging, destination);
    createdDestination = false;
    process.stdout.write("Installed SCRIBE " + distribution.version + " (" + (distribution.files.length + 1) + " files) in:\\n" + destination + "\\n\\nNext: run omp plugin link with this directory as its argument, then start OMP in your project and run /scribe initial. The legacy /documenter command remains supported.\\n");
  }
} catch (error) {
  if (createdDestination && staging) {
    try { fs.rmSync(staging, { recursive: true, force: true }); } catch {}
  }
  process.stderr.write("SCRIBE installer: " + error.message + "\\n");
  process.exitCode = 1;
}
`;
  fs.writeFileSync(output, program, { flag: "wx", mode: 0o755 });
  return { output: path.resolve(output), files: manifest.files.length, bytes: Buffer.byteLength(program), sha256: sha256(program) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 3) throw new Error("Usage: node scripts/build-distribution.mjs /absolute/new-installer.mjs");
    const result = buildInstaller(path.resolve(process.argv[2]));
    const checksum = `${result.sha256}  ${path.basename(result.output)}\n`;
    const checksumPath = `${result.output}.sha256`;
    fs.writeFileSync(checksumPath, checksum, { flag: "wx", mode: 0o644 });
    process.stdout.write(`${JSON.stringify({ ...result, checksum: checksumPath }, null, 2)}\n`);
  } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
