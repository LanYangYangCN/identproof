// identproof · 从权威 Unicode 表生成 src/casefold-data.mjs
//
// 为什么必须生成而不能手写：手写表实测漏了 95 条 F 类映射（希腊语 ᾀ 系列等），
// 而 `String.prototype.toLowerCase()` 本身漏了 108 条 C 类映射
// （µ→μ、ς→σ、ϑ→θ 这些「特殊小写」不参与简单小写）。
// 两者都不完整 ⇒ 「大小写不敏感」这个维度的判定会系统性漏报。
//
// 用法：node scripts/gen-casefold.mjs <CaseFolding.txt>
// 数据源：Unicode 17.0.0（与本机 ICU 78 / Node 17.0 对齐，见 README 的版本说明）。

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, basename } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const src = process.argv[2] ?? join(HERE, '..', 'vendor', 'CaseFolding-17.0.0.txt');
const text = readFileSync(src, 'utf8');

const single = []; // C：单字符通用折叠
const full = []; // F：全折叠（可能展开成多字符）
let version = 'unknown';

for (const raw of text.split('\n')) {
  // 版本号在注释行里，所以要在剥掉 `#` 之前匹配
  const vm = raw.match(/CaseFolding-([\d.]+)\.txt/);
  if (vm) version = vm[1];
  const line = raw.split('#')[0].trim();
  if (line === '') continue;
  const parts = line.split(';').map((p) => p.trim());
  if (parts.length < 3) continue;
  const [cpHex, status, mapHex] = parts;
  const cp = parseInt(cpHex, 16);
  const mapped = mapHex.split(/\s+/).map((h) => parseInt(h, 16));
  if (status === 'C') single.push([cp, mapped]);
  else if (status === 'F') full.push([cp, mapped]);
}

single.sort((a, b) => a[0] - b[0]);
full.sort((a, b) => a[0] - b[0]);

const fmtMap = (arr) => arr.map(([cp, mapped]) => `  [0x${cp.toString(16)}, [${mapped.map((c) => `0x${c.toString(16)}`).join(', ')}]],`).join('\n');

const out = `// identproof · 自动生成，请勿手改 —— 由 scripts/gen-casefold.mjs 从权威表生成。
//
// 数据源：Unicode ${version} CaseFolding.txt
// 生成命令：node scripts/gen-casefold.mjs vendor/CaseFolding-${version}.0.txt
//
// 与宿主的关系（关键）：本表是**自带的权威事实**，不依赖宿主的 toLowerCase()。
// 实测宿主 toLowerCase() 漏掉 108 条 C 类映射（µ→μ、ς→σ），
// 手写补丁又漏掉 95 条 F 类映射 —— 两者都不完整。所以这里自带完整表，
// 并由 test/unicode-parity.test.mjs 逐条与宿主能力交叉核对（宿主能覆盖的部分必须一致）。

export const CASEFOLD_SOURCE_VERSION = ${JSON.stringify(version)};

/** C 类（单字符通用折叠）：${single.length} 条。 */
export const CASEFOLD_SINGLE = Object.freeze(new Map([
${fmtMap(single)}
]));

/** F 类（全折叠，可展开为多字符）：${full.length} 条。 */
export const CASEFOLD_FULL = Object.freeze(new Map([
${fmtMap(full)}
]));
`;

writeFileSync(join(HERE, '..', 'src', 'casefold-data.mjs'), out);
console.log(`生成 src/casefold-data.mjs：C 类 ${single.length} 条，F 类 ${full.length} 条，源版本 ${version}`);
