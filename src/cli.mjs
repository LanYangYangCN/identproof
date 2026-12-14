// identproof · L4 模块：CLI
// import：spec / verify / report / compare / rules / errors / text
//
// 铁律 128：退出码行必须由 CLI 层统一追加到**最后一行**，不能由报告体自己拼。
// 铁律 4（家族）：不用 process.exit()，用 process.exitCode + 自然退出。

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseSpec } from './spec.mjs';
import { verify } from './verify.mjs';
import { compareSpecs, renderComparison } from './compare.mjs';
import { renderReport, renderJson, renderRules, renderRuleDetail } from './report.mjs';
import { SpecError, UsageError, exitCodeForVerdict, EXIT_CODES } from './errors.mjs';
import { foldKey } from './fold.mjs';
import { VERSION } from './version.mjs';

export const USAGE = `identproof ${VERSION} · 标识符折叠策略健全性证明

用法：
  identproof check <spec.json> [--json] [--verbose] [--budget N]
      证明一份身份策略是否健全（幂等性 / 域内单射性 / 意图一致性）

  identproof fold <spec.json> <identifier>...
      打印给定标识符的身份键

  identproof compare <before.json> <after.json> [--json]
      对比两份规格的结论差异

  identproof explain <spec.json> [--json]
      只输出证据与归因，不判结论

  identproof rules [<code>]
      列出全部规则，或解释一条规则

  identproof version
      打印版本

退出码：
  0  健全        三条义务全部证明成立
  1  不健全      至少一条义务被反例证伪
  2  用法/规格错误
  3  未能证明    域不可穷举或两方法不一致

示例：
  identproof check examples/specs/casefold-collision.json
  identproof compare examples/specs/casefold-collision.json examples/specs/casefold-declared.json
`;

/** 解析命令行。同名参数聚成数组（支持重复指定）。 */
export function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        if (flags[key] === undefined) flags[key] = next;
        else if (Array.isArray(flags[key])) flags[key].push(next);
        else flags[key] = [flags[key], next];
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

/** 解析整数参数（命令行值是字符串，`Number.isFinite('2')` 是 false）。 */
function intArg(v, name, fallback) {
  if (v === undefined || v === true) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new UsageError(`--${name} 需要一个正整数，收到 ${JSON.stringify(v)}`);
  return n;
}

function loadSpec(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    throw new UsageError(`读不到规格文件 ${path}：${e.code ?? e.message}`);
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new SpecError(`JSON 解析失败：${e.message}`, path);
  }
  return parseSpec(raw);
}

const KNOWN_COMMANDS = ['check', 'fold', 'compare', 'explain', 'rules', 'version', 'help'];

export function run(argv, { out = console.log, err = console.error } = {}) {
  const { positional, flags } = parseArgs(argv);
  const [command, ...rest] = positional;

  if (!command || command === 'help' || flags.help) {
    out(USAGE);
    return EXIT_CODES.usage;
  }
  if (command === 'version') {
    out(VERSION);
    return 0;
  }
  if (!KNOWN_COMMANDS.includes(command)) {
    // 屏幕上的原因必须是真原因（铁律 16）：先判是不是命令名拼错
    err(`未知子命令：${command}（可用：${KNOWN_COMMANDS.join('、')}）`);
    return EXIT_CODES.usage;
  }

  try {
    // intArg 必须放在 try 里面：它在参数非法时抛 UsageError，
    // 放到 try 外面会让 UsageError 逃出捕获 → 进程崩溃 + 栈回溯，
    // 而正确的行为是「报一句人话 + 退出码 2」。
    const budget = intArg(flags.budget, 'budget', undefined);
    const opts = budget === undefined ? {} : { budget };

    switch (command) {
      case 'check': {
        if (rest.length === 0) { err('check 需要一个规格文件路径'); return EXIT_CODES.usage; }
        const spec = loadSpec(rest[0]);
        const result = verify(spec, opts);
        out(flags.json ? renderJson(result) : renderReport(result, { verbose: Boolean(flags.verbose) }));
        return exitCodeForVerdict(result.verdict);
      }
      case 'explain': {
        if (rest.length === 0) { err('explain 需要一个规格文件路径'); return EXIT_CODES.usage; }
        const spec = loadSpec(rest[0]);
        const result = verify(spec, opts);
        if (flags.json) { out(renderJson(result)); return exitCodeForVerdict(result.verdict); }
        out(renderReport(result, { verbose: true }));
        return exitCodeForVerdict(result.verdict);
      }
      case 'fold': {
        if (rest.length < 2) { err('fold 需要规格文件路径和至少一个标识符'); return EXIT_CODES.usage; }
        const spec = loadSpec(rest[0]);
        const ids = rest.slice(1);
        const lines = [`策略：${spec.name}`, ''];
        for (const id of ids) {
          const key = foldKey(spec, id);
          lines.push(`${JSON.stringify(id)} → ${JSON.stringify(key)}${key === id ? '（不变）' : ''}`);
        }
        out(lines.join('\n'));
        return 0;
      }
      case 'compare': {
        if (rest.length < 2) { err('compare 需要两个规格文件路径'); return EXIT_CODES.usage; }
        const before = loadSpec(rest[0]);
        const after = loadSpec(rest[1]);
        const cmp = compareSpecs(before, after, opts);
        if (flags.json) {
          out(JSON.stringify(cmp, null, 2));
        } else {
          out(renderComparison(cmp));
        }
        // 对比的退出码：结论**退化** → 1（有东西坏了），其余 → 0。
        // 注意「改善」也是 0：compare 是问「这次改动有没有引入问题」，
        // 所以只有退化才该让 CI 红灯。verdictDelta 返回的 'resolved'/'unchanged'
        // 都是可接受的，未知方向按退化处理（宁可报错也不放过）。
        return cmp.delta === 'resolved' || cmp.delta === 'unchanged' ? 0 : EXIT_CODES.unsound;
      }
      case 'rules': {
        if (rest.length === 0) { out(renderRules()); return 0; }
        const detail = renderRuleDetail(rest[0]);
        if (!detail) { err(`未知规则码：${rest[0]}`); return EXIT_CODES.usage; }
        out(detail);
        return 0;
      }
      default:
        err(`未知子命令：${command}`);
        return EXIT_CODES.usage;
    }
  } catch (e) {
    if (e instanceof SpecError || e instanceof UsageError) {
      err(`${e.name === 'SpecError' ? '规格错误' : '用法错误'}：${e.message}`);
      return EXIT_CODES.usage;
    }
    throw e;
  }
}

export { VERSION, resolve };
