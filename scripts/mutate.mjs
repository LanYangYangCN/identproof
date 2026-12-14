#!/usr/bin/env node
// 变异测试：往实现里注入 bug，看测试能不能抓住。
//
// 四条纪律（家族铁律 18 / 55 / 129）：
//   1. **先断言基线全绿**。基线本来就红的话，每个变异都会被算成「抓住」——
//      那是只产绿灯的机器。
//   2. **变异必须真的改变被检查的东西**。`find` 命中次数不是 1 就是「无效变异」，
//      不能当成「脚本失效」或「抓住」。
//   3. **必须红在预期的那条用例上**（铁律 129）。只断言「有测试红了」等于允许
//      任意一条无关用例替这个 bug 背锅；`expectName` 必须能在失败列表里命中。
//   4. **存活要补断言，不要删变异**。这里只如实报告存活。
//
// 只跑 `expect` 指的那个测试文件，而不是整套：整套 6 秒 × 19 个变异 ≈ 2 分钟，
// 门禁慢到没人愿意跑就等于没有门禁。基线仍跑整套（这才是「基线全绿」的定义）。
//
// 退出码：0 全部抓住 / 1 有存活 / 2 基线红或变异无效。

import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// 每条变异都必须能被**指定文件里指定名字的用例**抓住。
const MUTATIONS = [
  {
    id: 'IP040',
    file: 'src/verify.mjs',
    find: 'const collisionsM1 = m1Complete ? groupByKey(spec, m1.candidates).collisions : [];',
    replace: 'const collisionsM1 = [];',
    why: '完整枚举的碰撞集被丢掉：M2 报得出碰撞、M1 说没有 —— 正是 IP040 要抓的两方法不一致',
    expect: 'test/verify.test.mjs',
    expectName: /未声明的折叠碰撞/,
  },
  {
    file: 'src/fold.mjs',
    find: ").join('\\u0000');",
    replace: ").join('');",
    why: '复合键拼接丢掉 U+0000 分隔：a::b 与 ab 算出同一把键，归约定理的前提被悄悄拆掉',
    expect: 'test/fold.test.mjs',
    expectName: /归约定理/,
  },
  {
    file: 'src/chars.mjs',
    find: 'const full = CASEFOLD_FULL.get(cp);',
    replace: 'const full = undefined;',
    why: 'F 类（完整折叠）映射被忽略：ß 不再折成 ss，连字不再展开',
    expect: 'test/chars.test.mjs',
    expectName: /连字/,
  },
  {
    file: 'src/chars.mjs',
    find: 'const single = CASEFOLD_SINGLE.get(cp);',
    replace: 'const single = undefined;',
    why: 'C 类映射被忽略：µ 不再折成 μ、ς 不再折成 σ —— 108 条特殊小写全部漏掉',
    expect: 'test/chars.test.mjs',
    expectName: /toLowerCase 漏掉/,
  },
  {
    file: 'src/chars.mjs',
    find: 'out += ch; // 表里没有 = 折叠到自身（表是完整的，不是"查不到就猜"）',
    replace: 'out += ch.toLowerCase();',
    why: '表外码点折到小写而不是自身：切罗基文变成 2-循环，幂等性破掉（全码点扫描才会红）',
    expect: 'test/chars.test.mjs',
    expectName: /全码点扫描/,
  },
  {
    file: 'src/domain.mjs',
    find: '    if (extraAllowed.has(ch)) { out.push(ch); continue; }',
    replace: '    if (false) { out.push(ch); continue; }',
    why: 'extraAllowed 不再压过 profile：显式允许的字符进不了枚举集，M1 自称完整却漏候选',
    expect: 'test/domain.test.mjs',
    expectName: /extraAllowed/,
  },
  {
    file: 'src/domain.mjs',
    find: "if (domain.separator != null && domain.separator !== '' && s.includes(domain.separator)) {",
    replace: 'if (false) {',
    why: '复合标识符按整串判域：shop::Alice 长度 11 永远出域，段级判定退化成整串判定',
    expect: 'test/domain.test.mjs',
    expectName: /段/,
  },
  {
    file: 'src/enumerate.mjs',
    find: '  return { conflict: chars.length > 0, chars };',
    replace: '  return { conflict: false, chars };',
    why: '分隔符与域冲突永不成立：IP003 永不触发，归约前提破了也没人知道',
    expect: 'test/enumerate.test.mjs',
    expectName: /分隔符字符在域内即冲突/,
  },
  {
    file: 'src/enumerate.mjs',
    find: '    return { candidates: [], complete: false, reason: feasible.reason };',
    replace: '    return { candidates: [], complete: true, reason: feasible.reason };',
    why: '不可行也报「完整」：空枚举 + complete=true 会让「没找到」冒充「不存在」',
    expect: 'test/enumerate.test.mjs',
    expectName: /不可行时返回空集/,
  },
  {
    file: 'src/verify.mjs',
    find: 'const m1Complete = m1.complete && !sepConflict.conflict;',
    replace: 'const m1Complete = m1.complete;',
    why: '归约前提被 IP003 破了还继续用段级枚举结论：复合键单射性变成无根据的绿灯',
    expect: 'test/verify.test.mjs',
    expectName: /归约前提破/,
  },
  {
    file: 'src/verify.mjs',
    find: "const sig = e.reasons.join('|');",
    replace: 'const sig = e.id;',
    why: 'IP011 按标识符去重而不是按原因：同一句话刷满屏幕（5 条同义噪声）',
    expect: 'test/verify.test.mjs',
    expectName: /IP011 按原因去重/,
  },
  {
    file: 'src/attribute.mjs',
    find: 'caseInsensitive: (a, b) => [unicodeCaseFold(a), unicodeCaseFold(b)],',
    replace: 'caseInsensitive: (a, b) => [a.toLowerCase(), b.toLowerCase()],',
    why: '归因用简化小写而不是完整折叠：ß/ss、连字这类合并被报成「未声明碰撞」',
    expect: 'test/attribute.test.mjs',
    expectName: /ß 与 ss/,
  },
  {
    file: 'src/attribute.mjs',
    find: '    return { explained: false, by: [], residual: { a, b } };',
    replace: '    return { explained: true, by: [], residual: null };',
    why: '未声明合并被无条件判成「已解释」：IP020 永不触发，只产绿灯',
    expect: 'test/verify.test.mjs',
    expectName: /未声明的折叠碰撞/,
  },
  {
    file: 'src/verdict.mjs',
    find: 'const RANK = { unsound: 3, unproven: 2, sound: 1, usage: 0 };',
    replace: 'const RANK = { unsound: 3, unproven: 4, sound: 1, usage: 0 };',
    why: '优先级反转：unproven 压过 unsound，反例被「缺前提」推翻 —— 事实不该被假设推翻',
    expect: 'test/verify.test.mjs',
    expectName: /worstVerdict 的次序/,
  },
  {
    file: 'src/errors.mjs',
    find: '  unproven: 3,',
    replace: '  unproven: 0,',
    why: '未能证明被映射成退出码 0：CI 里「没证明」与「证明成立」变成同一件事',
    expect: 'test/cli.test.mjs',
    expectName: /未能证明：退出码 3/,
  },
  {
    file: 'src/report.mjs',
    find: '  const MAX_PER_CODE = 5;',
    replace: '  const MAX_PER_CODE = 1000;',
    why: '同类问题不再折叠：2418 对碰撞把报告刷成噪声墙，真正的问题被埋掉',
    expect: 'test/cli.test.mjs',
    expectName: /最多列 5 条/,
  },
  {
    file: 'src/compare.mjs',
    find: "  if (a < b) return 'resolved'; // 数值变小 = 变好",
    replace: "  if (a < b) return 'regressed'; // 数值变小 = 变好",
    why: '对比方向反了：修好的规格被报成「退化」，用户会去回滚一个正确的修复',
    expect: 'test/cli.test.mjs',
    expectName: /compareSpecs 识别「解决」/,
  },
  {
    file: 'src/report.mjs',
    find: '  const w = displayWidth(text);',
    replace: '  const w = String(text).length;',
    why: '列宽按 UTF-16 长度算而不是显示宽度：中文表头整体左移，表格串列',
    expect: 'test/cli.test.mjs',
    expectName: /按显示宽度对齐/,
  },
  {
    file: 'src/intent.mjs',
    find: '    } else if (keysEqual && !effective.has(key) && !isExplained(a, b)) {',
    replace: '    } else if (keysEqual && !effective.has(key)) {',
    why: 'isExplained 抑制失效：连字/ß 这类已被声明维度解释的合并仍报 IP031（假阳性）',
    expect: 'test/intent.test.mjs',
    expectName: /声明的维度若被\*\*任何\*\*声明维度解释/,
  },
  {
    file: 'src/spec.mjs',
    find: '  domain.separator = separator;',
    replace: '  domain.separator = null;',
    why: '分隔符没镜像进域：键按段算、域按整串判，两边对「一段是什么」给出不同答案',
    expect: 'test/spec.test.mjs',
    expectName: /separator 镜像进 domain/,
  },
];

/** 跑指定测试文件（默认整套），返回 { green, failed, names }。 */
function runTests(file) {
  // NODE_TEST_CONTEXT 必须**删除**，不能设成空字符串：只要这个变量存在，
  // node 就以为自己在子测试上下文里，不打 `# tests N` 汇总行。
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const args = file ? ['--test', file] : ['--test', 'test/*.test.mjs'];
  const res = spawnSync(process.execPath, args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 300_000,
    env,
  });
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
  const fail = /^# fail (\d+)$/m.exec(out);
  const names = [...out.matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1]);
  return {
    status: res.status,
    failed: fail ? Number(fail[1]) : null,
    green: res.status === 0 && fail !== null && Number(fail[1]) === 0,
    names,
    tail: out.split('\n').filter((l) => /^# (tests|pass|fail)/.test(l)).join(' · '),
  };
}

process.stdout.write('基线检查（整套）…\n');
const baseline = runTests(null);
if (!baseline.green) {
  process.stdout.write(`基线不绿，拒绝注入任何变异。\n  ${baseline.tail}\n`);
  process.stdout.write('先修测试：基线红的时候，每个变异都会被算成「抓住」。\n');
  process.exitCode = 2;
} else {
  process.stdout.write(`基线 ${baseline.tail}\n\n`);

  const results = [];
  for (const mut of MUTATIONS) {
    const path = resolve(ROOT, mut.file);
    const original = readFileSync(path, 'utf8');
    const hits = original.split(mut.find).length - 1;

    if (hits !== 1) {
      results.push({ ...mut, outcome: 'invalid', detail: `find 命中 ${hits} 次（需要恰好 1 次）` });
      continue;
    }

    let outcome;
    let detail = '';
    try {
      writeFileSync(path, original.replace(mut.find, mut.replace), 'utf8');
      const run = runTests(mut.expect);
      const hit = run.names.some((n) => mut.expectName.test(n));
      if (run.failed === null) {
        outcome = 'invalid';
        detail = '测试运行器没有输出 `# fail N`（可能直接崩了）';
      } else if (run.failed === 0) {
        outcome = 'survived';
        detail = `${mut.expect} 全绿 —— 这个 bug 没有任何断言盯着`;
      } else if (!hit) {
        // 红了，但不是预期的那条用例红 —— 抓到的可能是另一个副作用（铁律 27/129）
        outcome = 'wrong-test';
        detail = `红在 ${run.names.slice(0, 3).join(' / ')}，与 expectName ${mut.expectName} 不符`;
      } else {
        outcome = 'caught';
        detail = `${run.failed} 个用例失败，含「${run.names.find((n) => mut.expectName.test(n))}」`;
      }
    } finally {
      writeFileSync(path, original, 'utf8');
      if (readFileSync(path, 'utf8') !== original) {
        process.stdout.write(`!! ${mut.file} 还原失败\n`);
        process.exitCode = 2;
      }
    }
    results.push({ ...mut, outcome, detail });
  }

  const tag = { caught: ' 抓住 ', survived: ' 存活 ', invalid: ' 无效 ', 'wrong-test': ' 错红 ' };
  for (const r of results) {
    process.stdout.write(`${tag[r.outcome]} ${r.file}\n        ${r.why}\n        ${r.detail}\n`);
  }

  const count = (o) => results.filter((r) => r.outcome === o).length;
  process.stdout.write(
    `\n${results.length} 个变异：抓住 ${count('caught')} · 存活 ${count('survived')} · `
    + `错红 ${count('wrong-test')} · 无效 ${count('invalid')}\n`,
  );
  if (count('survived') > 0) {
    process.stdout.write('存活的变异说明测试的形状没覆盖实现的形状 —— 补断言，不要删变异。\n');
  }
  if (count('wrong-test') > 0) {
    process.stdout.write('错红说明断言的位置不对：bug 被别的用例顺手兜住了，真正该红的那条没红。\n');
  }

  // 还原后基线复跑：确认仓库没被留在坏状态。
  const after = runTests(null);
  process.stdout.write(`还原后基线 ${after.tail}\n`);
  if (!after.green) {
    process.stdout.write('还原后基线不绿 —— 有文件没恢复干净。\n');
    process.exitCode = 2;
  } else {
    process.exitCode = count('survived') === 0 && count('wrong-test') === 0 && count('invalid') === 0 ? 0 : 1;
  }
}
