// node --test apps-script/test/slip-check.test.js   (runs slip-check/Code.gs against small stand-ins for the Google services)
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'slip-check', 'Code.gs'), 'utf8');
const un = v => typeof v === 'string' && v[0] === "'" ? v.slice(1) : v;
const FILE = n => 'file' + n + 'x'.repeat(24);

function world(me = 'owner@kku.ac.th', text = '') {
  const sheet = v => ({ v, getDataRange: () => ({ getValues: () => v.map(r => r.slice()) }), appendRow: r => { v.push(r.map(un)); },
    getRange: (r, c) => ({ setValue: x => { v[r - 1][c - 1] = un(x); } }) });
  const row = (id, n, x = {}) => ({ RegID: id, Payment: 'Slip to check', Name: 'ก', Affiliation: '', Fee: 3500, Slip: 'https://drive.google.com/file/d/' + FILE(n) + '/view', 'Slip uploaded at': new Date(n), 'Registered at': new Date(n), 'Slip check': '', 'Receipt name': '', 'Emails sent': 'slip', Notes: '', ...x });
  const people = [row('TDCS-BBBBB', 2), row('TDCS-AAAAA', 1), row('TDCS-CCCCC', 3, { Payment: 'Paid' })], head = Object.keys(people[0]);
  const ctx = { console: { error() {}, log() {} },
    Session: { getActiveUser: () => ({ getEmail: () => w.me }), getEffectiveUser: () => ({ getEmail: () => 'owner@kku.ac.th' }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => 's' }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    SpreadsheetApp: { openById: () => ({ getSheetByName: n => w.tabs[n] }), flush() {} },
    Utilities: { formatDate: d => d.toISOString(), base64Encode: () => 'AAAA' },
    HtmlService: { createHtmlOutput: t => t },
    DriveApp: { getFileById: id => ({ getBlob: () => ({ getContentType: () => 'image/png', getBytes: () => [], id }) }) },
    Drive: { Files: { create: () => { w.copies++; return { id: 'copy' }; }, remove: () => { w.copies--; w.reads++; } } },
    DocumentApp: { openById: () => ({ getBody: () => ({ getText: () => w.text }) }) } };
  const w = { me, text, ctx, copies: 0, reads: 0 };
  vm.createContext(ctx); vm.runInContext(src, ctx);
  w.tabs = { Participants: sheet([head].concat(people.map(p => head.map(h => p[h])))), 'Slip checks': sheet([ctx.LOG_COLS.slice()]),
    Settings: sheet([['Setting', 'Value', ''], ['slip_checkers', 'Checker@kku.ac.th, two@kku.ac.th', '']]) };
  w.pay = id => w.tabs.Participants.v.find(r => r[0] === id)[1];
  w.set = (id, col, val) => { w.tabs.Participants.v.find(r => r[0] === id)[head.indexOf(col)] = val; };
  return w;
}
// builds a valid slip QR for a 20-character reference
const slipQr = (ctx, ref) => { const inner = '0006000001' + '0103014' + '02' + String(ref.length).padStart(2, '0') + ref, s = '00' + String(inner.length).padStart(2, '0') + inner + '5102TH9104'; return s + ctx.crc_(s); };
const states = c => c.map(x => x.state);

test('only the owner and the listed checkers get in, on every entry point', () => {
  const w = world('checker@kku.ac.th'); assert.equal(w.ctx.listWaiting().length, 2);
  for (const me of ['', 'someone@kku.ac.th']) {
    w.me = me; assert.match(w.ctx.doGet(), /ไม่มีสิทธิ์/);
    for (const f of ['listWaiting', 'getSlip', 'checkSlip', 'decide', 'undo']) assert.throws(() => w.ctx[f]('TDCS-AAAAA', FILE(1), 'Paid'), /no_access/);
    assert.throws(() => w.ctx.setup(), /no_access/);
  }
  const open = [...src.matchAll(/^function (\w+[^_\s(])\(/gm)].map(m => m[1]).sort();
  assert.deepEqual(open, ['checkSlip', 'decide', 'doGet', 'getSlip', 'listWaiting', 'setup', 'undo']);
});
test('the QR reader accepts a real slip layout and refuses altered or other codes', () => {
  const { ctx } = world(), q = slipQr(ctx, '20260112abcdefghijkl');
  assert.equal(ctx.crc_('123456789'), '29B1');
  assert.deepEqual({ ...ctx.parseSlipQr_(q) }, { bank: '014', ref: '20260112abcdefghijkl' });
  for (const bad of ['', 'https://example.com', q.replace('0112', '0113'), q.slice(0, -1), '9999']) assert.equal(ctx.parseSlipQr_(bad), null);
});
test('a good slip gives four ticks and is read only once', () => {
  const w = world(undefined, 'โอนเงินสำเร็จ จาก xxx-x-x1234-x ไปยัง xxx-xxx668-4 จำนวน 3,500.00 บาท ค่าธรรมเนียม 0.00'), q = slipQr(w.ctx, 'REF0000000000000001');
  assert.deepEqual(states(w.ctx.checkSlip('TDCS-AAAAA', FILE(1), q)), ['ok', 'ok', 'ok', 'ok']);
  w.ctx.checkSlip('TDCS-AAAAA', FILE(1), q); assert.equal(w.reads, 1); assert.equal(w.copies, 0);
  assert.deepEqual(states(w.ctx.listWaiting()[0].checks), ['ok', 'ok', 'ok', 'ok']);
  const second = w.ctx.checkSlip('TDCS-BBBBB', FILE(2), q);
  assert.ok(second.some(c => c.state === 'warn' && /ซ้ำกับ TDCS-AAAAA/.test(c.text)));
});
test('wrong amount, wrong account and unreadable slips are said plainly', () => {
  let w = world(undefined, 'จาก xxx-x-x1234-x ไปยัง xxx-x-x9999-x 350.00 บาท');
  let c = w.ctx.checkSlip('TDCS-AAAAA', FILE(1), 'https://example.com');
  assert.deepEqual(states(c), ['warn', 'warn', 'warn']); assert.match(c[1].text, /3,500 บาท.*350 บาท/);
  w = world(); assert.deepEqual(states(w.ctx.checkSlip('TDCS-AAAAA', FILE(1), '')), ['unknown', 'unknown', 'unknown']);
});
test('account matching with hidden digits', () => {
  const { ctx } = world();
  for (const x of ['551-3-02668-4', 'xxx-x-x2668-x', 'XXX-X-XX668-4', '๕๕๑-๓-๐๒๖๖๘-๔']) assert.equal(ctx.account_(x), 'match', x);
  for (const x of ['xxx-x-x2669-x', '551-3-02668-5']) assert.equal(ctx.account_(x), 'other', x);
  assert.equal(ctx.account_('12-13 ก.พ. 2570 081-234'), '');
});
test('decide and undo', () => {
  const w = world(); assert.throws(() => w.ctx.decide('TDCS-AAAAA', FILE(1), 'Waived'), /bad_request/);
  w.ctx.decide('TDCS-AAAAA', FILE(1), 'Paid'); assert.equal(w.pay('TDCS-AAAAA'), 'Paid');
  assert.throws(() => w.ctx.decide('TDCS-AAAAA', FILE(1), 'Slip problem'), /changed/);
  w.ctx.undo('TDCS-AAAAA', FILE(1)); assert.equal(w.pay('TDCS-AAAAA'), 'Slip to check');
  assert.throws(() => w.ctx.decide('TDCS-AAAAA', FILE(9), 'Paid'), /changed/);
  w.ctx.decide('TDCS-AAAAA', FILE(1), 'Paid'); w.set('TDCS-AAAAA', 'Emails sent', 'slip confirmed');
  assert.throws(() => w.ctx.undo('TDCS-AAAAA', FILE(1)), /sent/); assert.equal(w.pay('TDCS-AAAAA'), 'Paid');
});
