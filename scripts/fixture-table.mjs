// 开发期辅助：打印全部夹具的结论表（不属于五道门，只是排障用）。
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSpec } from '../src/spec.mjs';
import { verify } from '../src/verify.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, '..', 'examples', 'specs');
const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
console.log('夹具'.padEnd(28), '结论'.padEnd(9), '退出', 'M1    ', '规则码');
for (const f of files) {
  const raw = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const spec = parseSpec(raw);
  const r = verify(spec);
  const codes = [...new Set(r.findings.map((x) => x.code))].join(',');
  const exit = { sound: 0, unsound: 1, unproven: 3 }[r.verdict];
  console.log(
    f.replace(/\.json$/, '').padEnd(28),
    r.verdict.padEnd(9),
    String(exit).padEnd(4),
    String(r.evidence.completeEnumeration).padEnd(6),
    codes,
  );
}
