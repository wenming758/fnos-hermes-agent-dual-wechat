import { execFileSync } from "child_process";
import { createHash } from "crypto";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { dirname, relative, resolve, sep } from "path";
import { fileURLToPath } from "url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = process.argv[2];
const version = process.argv[3];
if (!source || !/^\d+(?:\.\d+)*$/.test(version || "")) {
  throw new Error("用法: node tools/build-release.js <app_final目录> <数字版本号>");
}
const sourceRoot = resolve(source);
const payload = resolve(repoRoot, "payload");
const ref = `v${version}`;
const managedRoots = ["bin", "server", "ui", "hermes-core"];

function excluded(rel) {
  const parts = rel.split("/");
  return parts.includes("__pycache__") || parts.includes("node_modules") || parts.includes(".git") ||
    parts.some(part => /^_check.*\.js$/.test(part)) || /\.(?:pyc|pyo|fpk|log)$/.test(rel) ||
    /(?:^|\/)\.env$/.test(rel) || /(?:^|\/)(?:state\.db|monitor\.token)$/.test(rel);
}

rmSync(payload, { recursive: true, force: true });
mkdirSync(payload, { recursive: true });
for (const root of [...managedRoots, "package.json"]) {
  const src = resolve(sourceRoot, root);
  if (!statSync(src).isDirectory()) {
    cpSync(src, resolve(payload, root));
    continue;
  }
  cpSync(src, resolve(payload, root), {
    recursive: true,
    filter: path => !excluded(relative(sourceRoot, path).split(sep).join("/")),
  });
}

const files = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    const path = relative(payload, full).split(sep).join("/");
    if (excluded(path)) continue;
    if (entry.isSymbolicLink()) throw new Error(`发布清单不接受符号链接: ${path}`);
    if (entry.isDirectory()) { walk(full); continue; }
    if (!entry.isFile()) continue;
    const data = readFileSync(full);
    const executable = path.startsWith("bin/") || (entry ? (statSync(full).mode & 0o111) : 0);
    files.push({
      path,
      size: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
      mode: executable ? 493 : 420,
    });
  }
}
for (const root of managedRoots) walk(resolve(payload, root));
files.sort((a, b) => a.path.localeCompare(b.path));

// GitHub raw 支持匿名下载 .html 和大文件，直接发布单个 tar.gz 更新包。
const releaseDir = resolve(repoRoot, "release");
rmSync(resolve(releaseDir, "parts"), { recursive: true, force: true });
mkdirSync(releaseDir, { recursive: true });
const archiveName = `payload-${version}.tar.gz`;
const archivePath = resolve(releaseDir, archiveName);
rmSync(archivePath, { force: true });
execFileSync("tar", ["-czf", archivePath, "-C", payload, "."], { timeout: 300000 });
const archiveData = readFileSync(archivePath);

const latest = {
  schema: 1,
  app: "hermes-agent",
  version,
  ref,
  published_at: new Date().toISOString(),
  notes: "双微信修复与 GitHub 源码增量更新。只下载并覆盖变化文件，保留用户配置和会话。",
  update_kind: "incremental",
  html_url: `https://github.com/wenming758/fnos-hermes-agent-dual-wechat/tree/${ref}`,
  archive: {
    path: `release/${archiveName}`,
    size: archiveData.length,
    sha256: createHash("sha256").update(archiveData).digest("hex"),
  },
  files,
};
writeFileSync(resolve(releaseDir, "latest.json"), JSON.stringify(latest, null, 2) + "\n");
const baseline = resolve(sourceRoot, "config/bootstrap/app-update-baseline.json");
mkdirSync(dirname(baseline), { recursive: true });
writeFileSync(baseline, JSON.stringify({ schema: 1, version, ref, files }, null, 2) + "\n");
console.log(`Release ${ref}: ${files.length} files, ${files.reduce((sum, item) => sum + item.size, 0)} bytes`);
console.log(`Archive: ${archiveData.length} bytes`);
console.log(`Baseline: ${baseline}`);
