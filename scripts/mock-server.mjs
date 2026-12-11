// Local stand-in for the Apps Script web app: runs the real Code.js
// validation and flow against in-memory fakes, so the page can be tested
// end to end without touching the club's sheet.
//   node scripts/mock-server.mjs            normal
//   node scripts/mock-server.mjs --fail-first=2   drop the first 2 POSTs (bad network)
//   node scripts/mock-server.mjs --delay-ms=3000  slow responses
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url));
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const port = Number(arg('port') || 8787);
let failFirst = Number(arg('fail-first') || 0);
const delayMs = Number(arg('delay-ms') || 0);

const ctx = vm.createContext({ console });
for (const f of ['apps-script/Options.js', 'apps-script/Code.js']) {
  vm.runInContext(readFileSync(root + f, 'utf8'), ctx, { filename: f });
}

const cache = new Map();
const rows = [];
const svc = {
  now: () => new Date(),
  cache: { get: (k) => cache.get(k) ?? null, put: (k, v) => void cache.set(k, v) },
  lock: { tryLock: () => true, releaseLock() {} },
  store: {
    hasSubmission: (id) => rows.some((r) => r.includes(id)),
    append: (row) => void rows.push(row),
    setEmailStatus: (id, s) => console.log(`email for ${id}: ${s}`),
  },
  mail: { getRemainingDailyQuota: () => 100, sendEmail: (m) => console.log(`mail to ${m.to}: ${m.subject}`) },
};

const cors = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' };

createServer((req, res) => {
  if (req.method === 'GET') {
    res.writeHead(200, cors).end(JSON.stringify({ ok: true, service: 'saii-join-mock', rows: rows.length }));
    return;
  }
  if (req.method !== 'POST') {
    res.writeHead(204, cors).end();
    return;
  }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (failFirst > 0) {
      failFirst--;
      console.log('dropping request (FAIL_FIRST)');
      req.socket.destroy();
      return;
    }
    setTimeout(() => {
      const result = ctx.handleSubmission(ctx.parseBody(body), svc);
      console.log(JSON.stringify(result), `rows=${rows.length}`);
      res.writeHead(200, cors).end(JSON.stringify(result));
    }, delayMs);
  });
}).listen(port, () => console.log(`mock Apps Script on http://localhost:${port}`));
