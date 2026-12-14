#!/usr/bin/env node
// identproof CLI 入口。
// 铁律 128：退出码行由 CLI 统一追加到**最后一行**。
import { run } from '../src/cli.mjs';

const code = run(process.argv.slice(2));
process.exitCode = code;
console.log(`退出码 ${code}`);
