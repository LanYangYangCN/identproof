#!/usr/bin/env node
// README 体检：把文档里的每条命令**真跑一遍**，并逐字节比对示例输出。
//
// 两种标记（与家族其他项目一致）：
//   <!-- run: cmd -->       跑 cmd，并把紧随其后的 fenced block 与 stdout 逐字节比对
//                           （--fill 模式下改为把 stdout 注入 block）
//   <!-- run-only: cmd -->  只跑 cmd，判据是「没有未捕获异常」，不比对输出
//
// 两种标记都支持在末尾追加 `exit: N`：断言真实退出码就是 N。
// 本项目的契约是「发现问题 → 退出码 1」，所以**不能**把退出码当失败信号；
// 但文档里写着「退出码 1」时，那个 1 必须被真的断言到，否则读者会以为是自己跑错了。
//
// 第三条检查：`bash` 块里每一行 `$ 命令` 都必须有对应的 run 标记 ——
// 否则「文档里的命令」与「被测过的命令」会悄悄分叉（铁律 2）。
//
// 退出码：0 全部通过 / 1 有不一致 / 2 脚本自身问题。

import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const README = resolve(ROOT, 'README.md');
const FILL = process.argv.includes('--fill');

// 自身命令必须排除，否则无限套娃。
const SELF_MARKERS = ['check:readme', 'check-readme-commands'];

const problems = [];
const stats = { compared: 0, ranOnly: 0, skipped: 0, filled: 0, exitChecked: 0 };

function crashOf(text) {
  const stripped = text
    .split('\n')
    .map((line) => line.replace(/^(ok|not ok)\s+\d+\s+-\s+/, '').replace(/^#\s?/, ''))
    .join('\n');
  const patterns = [
    /^\s+at .+\(?file:\/\//m,
    /\bERR_MODULE_NOT_FOUND\b/,
    /\bCannot find module\b/,
    /\bSyntaxError:/,
    /\bReferenceError:/,
    /\bTypeError:/,
    /\bRangeError:/,
    /UnhandledPromiseRejection/,
    /ERR_UNHANDLED_ERROR/,
  ];
  for (const re of patterns) {
    const m = re.exec(stripped);
    if (m) return `${m[0].trim()}（…${stripped.slice(Math.max(0, m.index - 60), m.index + 80).replace(/\n/g, ' ⏎ ')}…）`;
  }
  return null;
}

function runCommand(cmd) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const res = spawnSync('/bin/sh', ['-c', cmd], { cwd: ROOT, encoding: 'utf8', timeout: 300_000, env });
  if (res.error) return { ok: false, reason: `启动失败：${res.error.message}`, stdout: '', stderr: '' };
  if (res.signal) return { ok: false, reason: `被信号 ${res.signal} 终止`, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
  const out = res.stdout ?? '';
  const err = res.stderr ?? '';
  const crash = crashOf(`${out}\n${err}`);
  if (crash) return { ok: false, reason: `未捕获异常：${crash}`, stdout: out, stderr: err };
  return { ok: true, stdout: out, stderr: err, status: res.status };
}

const lines = readFileSync(README, 'utf8').split('\n');
const patches = [];
const covered = new Set(); // 被 run/run-only 覆盖到的命令原文

for (let i = 0; i < lines.length; i += 1) {
  const m = /^<!--\s*(run|run-only):\s*(.+?)\s*-->$/.exec(lines[i].trim());
  if (!m) continue;

  const kind = m[1];
  // 末尾可带 `exit: N`
  let cmd = m[2];
  let wantExit = null;
  const exitM = /\s+exit:\s*(\d+)\s*$/.exec(cmd);
  if (exitM) {
    wantExit = Number(exitM[1]);
    cmd = cmd.slice(0, exitM.index).trim();
  }
  covered.add(cmd);

  if (SELF_MARKERS.some((s) => cmd.includes(s))) {
    stats.skipped += 1;
    continue;
  }

  let fenceStart = -1;
  for (let j = i + 1; j < Math.min(i + 6, lines.length); j += 1) {
    if (/^```/.test(lines[j].trim())) {
      fenceStart = j;
      break;
    }
  }
  if (fenceStart < 0) {
    problems.push({ cmd, detail: '标记后面没有 fenced block' });
    continue;
  }
  let fenceEnd = -1;
  for (let j = fenceStart + 1; j < lines.length; j += 1) {
    if (/^```\s*$/.test(lines[j].trim())) {
      fenceEnd = j;
      break;
    }
  }
  if (fenceEnd < 0) {
    problems.push({ cmd, detail: 'fenced block 没有闭合' });
    continue;
  }

  const res = runCommand(cmd);
  if (!res.ok) {
    problems.push({ cmd, detail: res.reason });
    continue;
  }

  if (wantExit !== null) {
    stats.exitChecked += 1;
    if (res.status !== wantExit) {
      problems.push({ cmd, detail: `文档写退出码 ${wantExit}，实跑 ${res.status}` });
      continue;
    }
  }

  if (kind === 'run-only') {
    stats.ranOnly += 1;
    continue;
  }

  const expected = lines.slice(fenceStart + 1, fenceEnd).join('\n');
  const actual = res.stdout.replace(/\n+$/, '');

  if (FILL) {
    patches.push({ fenceStart, fenceEnd, body: actual.length === 0 ? [] : actual.split('\n') });
    stats.filled += 1;
    continue;
  }

  stats.compared += 1;
  if (expected !== actual) {
    const exp = expected.split('\n');
    const act = actual.split('\n');
    let at = 0;
    while (at < exp.length && at < act.length && exp[at] === act[at]) at += 1;
    problems.push({
      cmd,
      detail:
        `示例输出不一致（第 ${at + 1} 行起）\n`
        + `      文档：${JSON.stringify(exp[at] ?? '<缺行>')}\n`
        + `      实跑：${JSON.stringify(act[at] ?? '<多行>')}`,
    });
  }
}

// ── 未覆盖的 `$ 命令`：文档里写了但没人跑过 ──────────────────────────────────
{
  let inBash = false;
  const uncovered = [];
  for (const line of lines) {
    if (/^```bash\s*$/.test(line.trim())) { inBash = true; continue; }
    if (inBash && /^```\s*$/.test(line.trim())) { inBash = false; continue; }
    if (!inBash) continue;
    const m = /^\$\s+(.+)$/.exec(line.trim());
    if (!m) continue;
    const cmd = m[1].replace(/\s+#\s*exit:\s*\d+\s*$/, '').trim();
    if (!covered.has(cmd)) uncovered.push(cmd);
  }
  if (uncovered.length > 0) {
    problems.push({
      cmd: '(README bash 块)',
      detail: `这些命令没有 run 标记，等于没被测过：\n      ${uncovered.join('\n      ')}`,
    });
  }
}

if (FILL) {
  // 必须**从后往前**注入：正序 splice 会让后面所有块的下标偏移。
  const out = [...lines];
  for (const p of patches.sort((a, b) => b.fenceStart - a.fenceStart)) {
    out.splice(p.fenceStart + 1, p.fenceEnd - p.fenceStart - 1, ...p.body);
  }
  if (patches.length > 0) writeFileSync(README, out.join('\n'), 'utf8');
}

for (const p of problems) process.stdout.write(` FAIL  ${p.cmd}\n       ${p.detail}\n`);

if (FILL) {
  process.stdout.write(`\n注入 ${stats.filled} 段输出，跳过自身 ${stats.skipped} 条，${problems.length} 条命令有问题\n`);
} else {
  process.stdout.write(
    `\n逐字节比对 ${stats.compared} 段 · 只跑不比对 ${stats.ranOnly} 条 · 断言退出码 ${stats.exitChecked} 条 · `
    + `跳过自身 ${stats.skipped} 条 · 问题 ${problems.length} 条\n`,
  );
}
process.exitCode = problems.length === 0 ? 0 : 1;
process.stdout.write(`退出码 ${process.exitCode}\n`);
