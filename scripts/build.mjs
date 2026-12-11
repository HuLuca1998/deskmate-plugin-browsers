#!/usr/bin/env node
/**
 * 零依赖构建：用 Node 原生 stripTypeScriptTypes 把 src/、src/hub/、ui/ 的 .ts 编成 ESM 放进 dist/，
 * 复制 ui 的 HTML、CSS 和 hub 的 Python 脚本。产物提交进仓库，Deskmate 直接热安装（docs/rules/16-plugins.md）。
 */
import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
fs.rmSync(DIST, { recursive: true, force: true });

function compile(srcDir, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  for (const file of fs.readdirSync(srcDir)) {
    const src = path.join(srcDir, file);
    if (fs.statSync(src).isDirectory()) continue;
    if (file.endsWith(".ts") && !file.endsWith(".test.ts")) {
      const code = stripTypeScriptTypes(fs.readFileSync(src, "utf8"), {
        mode: "transform",
      })
        .replace(/(from\s+["']\.[^"']+)\.ts(["'])/g, "$1.js$2")
        .replace(/(import\s+["']\.[^"']+)\.ts(["'])/g, "$1.js$2");
      fs.writeFileSync(path.join(outDir, file.replace(/\.ts$/, ".js")), code);
    } else if (/\.(html|css|svg|py)$/.test(file)) {
      fs.copyFileSync(src, path.join(outDir, file));
    }
  }
}

compile(path.join(ROOT, "src"), DIST);
compile(path.join(ROOT, "src", "hub"), path.join(DIST, "hub"));
compile(path.join(ROOT, "ui"), path.join(DIST, "ui"));
console.log("Built deskmate-plugin-browsers into dist/");
