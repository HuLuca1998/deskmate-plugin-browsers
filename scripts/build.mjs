#!/usr/bin/env node
/**
 * 零依赖构建：用 Node 原生 stripTypeScriptTypes 把 src/、src/lib/、ui/ 的 .ts 编成 ESM 放进 dist/，
 * 复制 ui 的 HTML、CSS 和查抓包的 Python 脚本。产物提交进仓库，Deskmate 直接热安装（docs/rules/16-plugins.md）。
 * 给 agent 的工具以 src/lib/tools.ts 的 TOOL_SPECS 为准，编完写进清单的 tools（插件接口 3.0 工具静态写在清单里）。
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
compile(path.join(ROOT, "src", "lib"), path.join(DIST, "lib"));
compile(path.join(ROOT, "ui"), path.join(DIST, "ui"));

const MANIFEST = path.join(ROOT, "deskmate-plugin.json");
const { TOOL_SPECS } = await import(path.join(DIST, "lib", "tools.js"));
const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
manifest.tools = TOOL_SPECS;
fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
console.log("Built deskmate-plugin-browsers into dist/");
