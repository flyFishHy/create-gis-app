import console from 'node:console';
import { readFile, writeFile } from 'node:fs/promises';
import { relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { ESLint } from 'eslint';

const root = fileURLToPath(new URL('../', import.meta.url));
const baselinePath = new URL('../eslint.quality-baseline.json', import.meta.url);
const eslint = new ESLint({
  cwd: root,
  overrideConfigFile: fileURLToPath(new URL('../eslint.quality.config.js', import.meta.url)),
});
const results = await eslint.lintFiles(['packages/*/src/**/*.{js,cjs,mjs,ts,cts,mts,vue}']);
const counts = new Map();
let errors = 0;
let warnings = 0;
for (const result of results) {
  const path = relative(root, result.filePath).replaceAll('\\', '/');
  errors += result.errorCount;
  warnings += result.warningCount;
  for (const message of result.messages) {
    const severity = message.severity === 2 ? 'error' : 'warning';
    const key = `${path} | ${severity} | ${message.ruleId ?? 'parser'}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
}

if (process.argv.includes('--update-baseline')) {
  if (results.some((result) => result.fatalErrorCount > 0)) {
    throw new Error('Resolve ESLint parser errors before updating the quality baseline.');
  }
  const sorted = Object.fromEntries(
    [...counts].sort(([left], [right]) => left.localeCompare(right))
  );
  await writeFile(baselinePath, JSON.stringify(sorted, null, 2) + '\n');
} else {
  const baseline = JSON.parse(await readFile(baselinePath, 'utf8'));
  for (const [key, count] of counts) {
    const allowed = baseline[key] ?? 0;
    if (count > allowed) {
      console.error(`${key}: ${count} (baseline: ${allowed})`);
      process.exitCode = 1;
    }
  }
}
console.log(`Quality lint found ${errors} errors and ${warnings} warnings.`);
