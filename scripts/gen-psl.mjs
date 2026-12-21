// Extracts multi-label public suffixes (ICANN + private), wildcards, and exceptions from tldts's compiled PSL trie
// into shared/passwords/psl.txt so iOS, Android, and Server share the exact same Public Suffix List.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve(import.meta.dirname, '..');
const triePath = path.join(ROOT, 'node_modules/tldts/dist/cjs/src/data/trie.js');
const require = createRequire(import.meta.url);
const { edgeChild, edgeLength, edgeStart, exceptionsRoot, labelText, nodeFlags, rulesRoot } = require(triePath);

const numberOfNodes = nodeFlags.length;
const edgeOffset = new Uint32Array(edgeLength.length);
for (let node = 0, offset = 0; node < numberOfNodes; node++) {
  for (let edge = edgeStart[node]; edge < edgeStart[node + 1]; edge++) {
    edgeOffset[edge] = offset;
    offset += edgeLength[edge];
  }
}

function walk(root, prefix, out) {
  const stack = [[root, []]];
  while (stack.length) {
    const [node, labels] = stack.pop();
    if (nodeFlags[node] !== 0 && labels.length > 0) {
      // Keep all multi-label rules, wildcards, and exceptions (single-label TLDs are handled by default rule).
      const rule = labels.slice().reverse().join('.');
      if (prefix || labels.length >= 2 || rule.includes('*')) {
        out.push(prefix + rule);
      }
    }
    for (let edge = edgeStart[node]; edge < edgeStart[node + 1]; edge++) {
      const off = edgeOffset[edge];
      const lbl = labelText.slice(off, off + edgeLength[edge]);
      stack.push([edgeChild[edge], [...labels, lbl]]);
    }
  }
}

const rules = [];
walk(rulesRoot, '', rules);
walk(exceptionsRoot, '!', rules);
rules.sort();

const outPath = path.join(ROOT, 'shared/passwords/psl.txt');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, rules.join('\n') + '\n', 'utf8');
console.log(`Wrote ${rules.length} rules (${fs.statSync(outPath).size} bytes) to ${path.relative(ROOT, outPath)}`);
