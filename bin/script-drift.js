#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { check } from '../src/check.js';

const usage = 'Usage: script-drift [--base <git-ref>]';

try {
  const { values } = parseArgs({
    options: {
      base: { type: 'string', default: 'origin/main' },
      help: { type: 'boolean', short: 'h' },
    },
  });

  if (values.help) {
    console.log(usage);
  } else {
    const findings = await check(process.cwd(), values.base);
    if (findings.length === 0) {
      console.log('No references to removed npm scripts.');
    } else {
      for (const { path, line, script } of findings) {
        console.log(`${path}:${line}  npm run ${script}  (script removed)`);
      }
      process.exitCode = 1;
    }
  }
} catch (error) {
  console.error(`script-drift: ${error.message}`);
  process.exitCode = 2;
}
