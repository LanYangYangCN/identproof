// identproof · L0 叶子模块：错误类型与退出码
// 本模块不 import 任何内部模块。

/** 规格/输入文件本身有问题（用户要改的是文件，不是代码）。退出码 2。 */
export class SpecError extends Error {
  constructor(message, path) {
    super(path ? `${message}（位于 ${path}）` : message);
    this.name = 'SpecError';
    this.path = path ?? null;
  }
}

/** 命令行用法错误。退出码 2。 */
export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

/**
 * 退出码语义（四个值，互不重叠）：
 *   0  sound     —— 三条义务全部证明成立
 *   1  unsound   —— 至少一条被反例证伪（已发生的事实）
 *   2  usage     —— 规格或用法错误（工具没开始判）
 *   3  unproven  —— 没找到反例，但也没证明（域不可穷举 / 两实现不一致）
 *
 * 优先级：unsound > unproven。反例是已发生的事实，缺前提不能推翻事实。
 */
export const EXIT_CODES = Object.freeze({
  sound: 0,
  unsound: 1,
  usage: 2,
  unproven: 3,
});

/** 把结论映射成退出码。未知结论一律按 usage（宁可报用法错，也不给绿灯）。 */
export function exitCodeForVerdict(verdict) {
  return Object.prototype.hasOwnProperty.call(EXIT_CODES, verdict)
    ? EXIT_CODES[verdict]
    : EXIT_CODES.usage;
}
