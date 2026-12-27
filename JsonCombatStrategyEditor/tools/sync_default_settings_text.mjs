// v0.31：从《默认战斗设置》原文的 §1 代码块中**只提取 BGI 战斗设置项块**（两行标记之间，含标记），
// 逐字同步进 src/js/data_default_settings.js 的只读常量 TL_DEFAULT_BATTLE_SETTINGS_TEXT。
//   node tools/sync_default_settings_text.mjs <默认战斗设置原文路径>
//
// 说明：默认战斗设置原文已随项目归档，本脚本**不设默认 docs 路径、不读取归档位置**；重同步时必须显式传入原文路径。
// 提取范围：```text 代码块内 `----------BGI的战斗设置项开始----------` 到 `----------BGI的战斗设置项结束----------`
// 的全部内容（含两行标记；文档标题 / 说明 / 映射表 / §2.1 v0.31 发布默认等一律不进弹窗常量）。
// 注意：文档正文（如 v0.31 说明）可能内联提到两行标记的名字；因此**只在围栏代码块内匹配**，不全文 indexOf，
// 要求命中恰好 1 个代码块，且块内开始 / 结束标记各恰好出现 1 次。
// 「查看模拟中采用的战斗设置」弹窗运行时只读内嵌常量，不读取外部文件；原文改动后必须运行本脚本并重新构建（node tools/build.mjs）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv[2];
if (!arg) {
  console.error('用法：node tools/sync_default_settings_text.mjs <默认战斗设置原文路径>（原文已归档，必须显式传入路径；只提取 BGI 战斗设置项块）');
  process.exit(1);
}
const docPath = path.resolve(arg);
const outPath = path.join(root, 'src', 'js', 'data_default_settings.js');

const START = '----------BGI的战斗设置项开始----------';
const END = '----------BGI的战斗设置项结束----------';
/** 从围栏代码块中提取 BGI 块（忽略正文内联提到的标记字样）：命中恰 1 个代码块，块内标记各 1 次 */
function extractBgiBlock(doc) {
  const re = /```[^\r\n]*\r?\n(----------BGI的战斗设置项开始----------[\s\S]*?----------BGI的战斗设置项结束----------)\r?\n```/g;
  const hits = [...doc.matchAll(re)];
  if (hits.length === 0) {
    throw new Error(`提取失败：原文中找不到含 BGI 开始/结束标记的 \`\`\` 围栏代码块（标记须作为代码块首尾整行出现；正文内联提到不算）：${docPath}`);
  }
  if (hits.length > 1) {
    throw new Error(`提取失败：原文中命中 ${hits.length} 个含 BGI 标记的围栏代码块（应恰好 1 个）：${docPath}`);
  }
  const block = hits[0][1];
  const startCount = block.split(START).length - 1;
  const endCount = block.split(END).length - 1;
  if (startCount !== 1 || endCount !== 1 || !block.startsWith(START) || !block.endsWith(END)) {
    throw new Error(`提取失败：BGI 代码块内开始/结束标记应各恰好出现 1 次且位于块首尾（实际开始 ${startCount} 次、结束 ${endCount} 次）：${docPath}`);
  }
  if (block.length <= START.length + END.length + 2) {
    throw new Error('提取失败：提取到的 BGI 块为空');
  }
  return block;
}

let block;
try {
  block = extractBgiBlock(fs.readFileSync(docPath, 'utf8'));
} catch (e) {
  console.error(e && e.message ? e.message : String(e));
  process.exit(1);
}

const bytes = Buffer.byteLength(block, 'utf8');
const hash = crypto.createHash('sha256').update(block, 'utf8').digest('hex');
const out = [
  '/* 只读内嵌原文：BGI 战斗设置项原文（仅 §1 块：BGI的战斗设置项开始 … 结束 两行标记之间，含两行标记）。',
  ' * v0.31：由默认战斗设置文档的 BGI 战斗设置项代码块按标记提取、逐字同步；「查看模拟中采用的战斗设置」弹窗只读展示本常量。',
  ' * 不包含文档标题 / 说明 / 映射表 / v0.31 发布默认等其它章节。',
  ' * 重同步方式：显式传入原文路径运行 node tools/sync_default_settings_text.mjs <原文路径>，随后重新构建。',
  ' * BGI 块 SHA-256（UTF-8）：' + hash + '；字节 ' + bytes + '；字符 ' + block.length + ' */',
  'const TL_DEFAULT_BATTLE_SETTINGS_TEXT = ' + JSON.stringify(block) + ';',
  '',
].join('\n');
fs.writeFileSync(outPath, out, 'utf8');
console.log(`已从代码块提取 BGI 战斗设置项块（${bytes} 字节 / ${block.length} 字符，SHA-256 ${hash}）→ ${path.relative(root, outPath)}`);
