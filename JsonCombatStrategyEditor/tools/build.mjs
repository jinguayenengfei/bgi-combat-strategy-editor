// 构建单文件 HTML：node tools/build.mjs
// 把 src/js/*.js 按顺序内联进 src/index.html 的占位注释，输出到工作区根目录
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 工作区根目录（编辑器目录的上一级）：示例策略等文件放在这里
export const workspaceRoot = path.resolve(root, '..');
// 编辑器目录里的示例策略副本（P6 迁移后测试优先读这里，不依赖上级目录）
export const examplesDir = path.join(root, 'examples');
// 交付物文件名（就是双击打开的那份单文件网页）
export const OUT_NAME = '面向角色的JSON战斗策略编辑器.html';
// 注意顺序：引擎（timeline_core / timeline_sched）必须在 ui_timeline 之前；
// timeline_axes（轴聚合）在 ui_timeline 之前；data_timeline.js 只定义常量，放在 UI 之前（运行时才读取）；
// ui_timeline 在 main.js 之前（main.js 的 boot() 要注册它的面板 / 处理器）。
// v0.23 / Q92 / Q93：`timeline_rx.js`（元素反应结算）与 `timeline_hitlag.js`（hitlag + 落空）是纯全局函数模块，
// 由引擎在运行时按需调用（引擎侧全部 typeof 防御），放在 timeline_core.js 之前（无顶层副作用）。
export const JS_ORDER = [
  'data_avatars.js', 'data_commands.js', 'cond.js', 'core.js',
  'ui_common.js', 'ui_info.js', 'ui_timing_ref.js', 'ui_actions.js', 'ui_preview.js',
  'timeline_rx.js', 'timeline_hitlag.js',
  'timeline_core.js', 'timeline_sched.js', 'timeline_axes.js',
  'data_timeline.js', 'data_action_timing.js', 'data_default_settings.js', 'ui_timeline.js', 'main.js',
];

/** 找到示例策略：优先 examples/ 副本，其次编辑器目录，最后再往上找一级 */
export function findSampleJson(name = '编辑测试（仅作示例）.json') {
  const cands = [path.join(examplesDir, name), path.join(root, name), path.join(workspaceRoot, name)];
  return cands.find(p => fs.existsSync(p)) || cands[0];
}

export function readSources({ skipMissing = false } = {}) {
  const out = [];
  for (const f of JS_ORDER) {
    const p = path.join(root, 'src', 'js', f);
    if (skipMissing && !fs.existsSync(p)) continue;
    out.push({ file: f, code: fs.readFileSync(p, 'utf8') });
  }
  return out;
}

function main() {
  const tplPath = path.join(root, 'src', 'index.html');
  const tpl = fs.readFileSync(tplPath, 'utf8');
  const parts = readSources().map(s => `/* ==================== ${s.file} ==================== */\n${s.code}`);
  const bundle = parts.join('\n\n');
  const marker = '<!--__BUNDLE__-->';
  if (!tpl.includes(marker)) throw new Error('src/index.html 缺少 ' + marker + ' 占位');
  const out = tpl.replace(marker, () => bundle);
  const outPath = path.join(root, OUT_NAME);
  fs.writeFileSync(outPath, out, 'utf8');
  const kb = (Buffer.byteLength(out, 'utf8') / 1024).toFixed(1);
  console.log(`已生成 ${path.relative(root, outPath)}（${kb} KB，内联 ${JS_ORDER.length} 个脚本）`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
