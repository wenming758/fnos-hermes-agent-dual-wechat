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

// GitHub raw 支持匿名下载 .html 和大文件；这里同时发布整包与 3MB 分片。
// app-update.js 优先走 archive.parts 逐片下载再 concat 校验（避免单连接大文件
// 中断导致整包重下），整包 archive.path 作为兜底，二者 sha256 必须一致。
const releaseDir = resolve(repoRoot, "release");
const archiveName = `payload-${version}.tar.gz`;
const archivePath = resolve(releaseDir, archiveName);
rmSync(archivePath, { force: true });
mkdirSync(releaseDir, { recursive: true });
execFileSync("tar", ["-czf", archivePath, "-C", payload, "."], { timeout: 300000 });
const archiveData = readFileSync(archivePath);
const archiveSha = createHash("sha256").update(archiveData).digest("hex");

// 1MB 分片：国内经代理向 GitHub 推送大对象易触发 HTTP 408（上传超时），
// 分片越小单次推送越快、成功率越高。app-update.js 按 parts 清单逐片下载并校验，
// 分片数量与大小不固定，无需改动更新器。
const SHARD_BYTES = 1024 * 1024;
const partsDir = resolve(releaseDir, "parts");
rmSync(partsDir, { recursive: true, force: true });
mkdirSync(partsDir, { recursive: true });
const parts = [];
let partIdx = 0;
for (let off = 0; off < archiveData.length; off += SHARD_BYTES) {
  partIdx += 1;
  const chunk = archiveData.subarray(off, Math.min(off + SHARD_BYTES, archiveData.length));
  const name = `payload-${version}.tar.gz.part${String(partIdx).padStart(2, "0")}`;
  writeFileSync(resolve(partsDir, name), chunk);
  parts.push({ path: `release/parts/${name}`, size: chunk.length, sha256: createHash("sha256").update(chunk).digest("hex") });
}
// 校验：分片 concat 还原必须与整包 size + sha256 完全一致，防止落盘不一致
const reassembled = Buffer.concat(parts.map(p => readFileSync(resolve(partsDir, p.path.split("/").pop()))));
const reSha = createHash("sha256").update(reassembled).digest("hex");
if (reassembled.length !== archiveData.length || reSha !== archiveSha) {
  throw new Error(`分片还原校验失败: size ${reassembled.length}/${archiveData.length} sha ${reSha}/${archiveSha}`);
}

const latest = {
  schema: 1,
  app: "hermes-agent",
  version,
  ref,
  published_at: new Date().toISOString(),
  notes: "修复多微信：移除平台级 weixin profile_routes（它会强制所有微信进同一 profile，导致主/副微信共用模型、只有最后配置的生效、无法同时使用）；每个微信独立 profile 生效；切换服务商时模型自动对应；活跃 Profile 指向微信实例时自动切回 default；核心更新支持代理并显示应用版本。",
  update_kind: "incremental",
  html_url: `https://github.com/wenming758/fnos-hermes-agent-dual-wechat/tree/${ref}`,
  archive: {
    path: `release/${archiveName}`,
    size: archiveData.length,
    sha256: archiveSha,
    parts,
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
