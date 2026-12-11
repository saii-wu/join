// Copies src/options.json into the Apps Script project so the form and the
// server validate against the same lists. Run before every `clasp push`.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const options = JSON.parse(readFileSync(`${root}src/options.json`, 'utf8'));

const out = `// Generated from src/options.json by scripts/gen-gas-options.mjs. Do not edit by hand.
var OPTIONS = ${JSON.stringify(options, null, 2)};
`;

writeFileSync(`${root}apps-script/Options.js`, out);
console.log('apps-script/Options.js updated');
