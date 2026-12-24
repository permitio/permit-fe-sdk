import { readFileSync, writeFileSync } from 'node:fs';

// TypeScript keeps the source aliases in require() calls. Jest 27 and 28 need sibling paths.
for (const file of ['lib/index.js', 'lib/service.js']) {
  const output = readFileSync(file, 'utf8')
    .replaceAll('require("#transport")', 'require("./transport.js")')
    .replaceAll('require("#client")', 'require("./index.js")');
  writeFileSync(file, output);
}
