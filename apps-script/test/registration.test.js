// node --test apps-script/test/registration.test.js   (runs Code.gs against small stand-ins for the Google services)
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const src = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
const signed = b => Array.from(b, v => v > 127 ? v - 256 : v);
const un = v => typeof v === 'string' && v[0] === "'" ? v.slice(1) : v;

function world(opts = {}) {
  let now = Date.parse('2027-01-10T03:00:00Z');
  class FakeDate extends Date { constructor(...a) { a.length ? super(...a) : super(now); } static now() { return now; } }
  const mails = [], files = [], props = { SHEET_ID: 's', SLIP_FOLDER_ID: 'f', ...opts.props };
  const sheet = v => ({ v,
    getDataRange: () => ({ getValues: () => v.map(r => r.slice()) }),
    getRange: (r, c) => ({ setValues: x => { v[r - 1][c - 1] = un(x[0][0]); } }),
    appendRow: r => { v.push(r.map(un)); } });
  const tabs = {};
  const ctx = { console: { error: opts.quiet ? () => {} : console.error, log() {} }, Date: FakeDate,
    SpreadsheetApp: { openById: () => ({ getSheetByName: n => tabs[n], getUrl: () => 'sheet-url' }), flush() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ContentService: { MimeType: {}, createTextOutput: t => ({ setMimeType: () => t }) },
    DriveApp: { getFolderById: () => ({ createFile: b => { files.push(b); return { getUrl: () => 'https://drive/' + b.name }; } }) },
    MailApp: { getRemainingDailyQuota: () => opts.quota ? opts.quota() : 100, sendEmail: (to, subject, text, o) => mails.push({ to, subject, text, ...o }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'owner@kku.ac.th' }) },
    Utilities: { DigestAlgorithm: {}, base64Decode: s => signed(Buffer.from(s, 'base64')), base64Encode: b => Buffer.from(b).toString('base64'),
      computeDigest: (_, b) => signed(crypto.createHash('sha256').update(Buffer.from(b)).digest()),
      newBlob: (bytes, mime, name) => ({ bytes, mime, name }),
      formatDate: (d, tz, f) => { const t = new Date(+d + 7 * 36e5).toISOString();
        return f[4] === '-' ? `${+t.slice(0, 4)}-${+t.slice(5, 7)}-${+t.slice(8, 10)}-${t.slice(11, 13)}.${t.slice(14, 16)}` : t.replace(/\D/g, '').slice(0, 14); } } };
  vm.createContext(ctx); vm.runInContext(src, ctx);
  tabs.Participants = sheet([ctx.COLS.slice()]);
  tabs.Settings = sheet([['Setting', 'Value', '']].concat(ctx.SETTINGS.map(s => [s[0], String(s[1]), s[2]])));
  const w = { ctx, mails, files, tabs, props,
    post: b => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(b) } })), get: () => JSON.parse(ctx.doGet()),
    rows: () => ctx.table_().rows, set: (id, col, val) => { const r = ctx.table_().rows.find(x => x.RegID === id); tabs.Participants.v[r._row - 1][ctx.COLS.indexOf(col)] = val; },
    setting: (k, v) => { tabs.Settings.v.find(r => r[0] === k)[1] = v; }, days: n => { now += n * 864e5; }, at: s => { now = Date.parse(s); }, tick: () => ctx.everyTenMinutes() };
  return w;
}
let n = 0;
const lec = x => ({ action: 'register', ticket: 'LEC', title: 'นาย', name_th: 'สมชาย ใจดี', name_en: 'Somchai Jaidee', email: `p${++n}@example.com`, phone: '081-234-5678', profession: 'อื่น ๆ', org: 'มข.', photo: 'no', pdpa: true, ...x });
const wks = x => lec({ ticket: 'WKS', rcpt_name: 'สมชาย', rcpt_addr: 'ขอนแก่น', diet: 'ปกติ', ...x });
const slip = (s = 'a') => ({ data: Buffer.from('\x89PNG\r\n\x1a\n' + s, 'latin1').toString('base64') });
const keys = w => w.rows().map(r => r['Emails sent']);

test('lecture is confirmed at once: Zoom only, no room, map or QR', () => {
  const w = world(), r = w.post(lec());
  assert.equal(r.state, 'confirmed'); assert.equal(w.mails.length, 1);
  assert.equal(w.mails[0].inlineImages, undefined); assert.match(w.mails[0].text, new RegExp(r.id));
  assert.match(w.mails[0].text, /Zoom Webinar เท่านั้น/); assert.doesNotMatch(w.mails[0].htmlBody, /5AB|Hybrid|แผนที่|QR|PIN/);
  assert.doesNotMatch(w.mails[0].text, /ใบเสร็จ/);
  w.tick(); assert.equal(w.mails.length, 1);
  assert.equal(w.get().left.LEC, 59);
});
test('workshop: pending, slip, staff marks Paid, QR goes out once', () => {
  const w = world(), b = wks(), r = w.post(b);
  assert.equal(r.state, 'pending'); assert.match(w.mails[0].text, /551-3-02668-4/); assert.match(w.mails[0].text, /ในวันงาน/);
  assert.match(r.holdUntil, /^17 ม.ค. 2570/);
  assert.equal(w.post({ action: 'slip', id: r.id, email: 'other@example.com', slip: slip() }).error, 'not_found');
  assert.equal(w.post({ action: 'slip', id: r.id.toLowerCase(), email: b.email.toUpperCase(), slip: slip() }).state, 'slip');
  assert.equal(w.rows()[0].Payment, 'Slip to check'); w.days(30); w.tick(); assert.equal(w.rows()[0].Payment, 'Slip to check');
  w.set(r.id, 'Payment', 'Paid'); w.tick(); w.tick();
  assert.deepEqual(keys(w), ['pending slip confirmed']); assert.match(w.mails[2].text, /ใบเสร็จรับเงินจะมอบให้ในวันงาน/);
  assert.ok(w.mails[2].inlineImages.qr.bytes.length > 500); assert.match(w.mails[2].text, /Hybrid 1-2[^]*5AB[^]*PIN[^]*แผนที่/);
  assert.equal(w.post({ action: 'slip', id: r.id, email: b.email, slip: slip() }).error, 'already_paid');
});
test('unpaid place: reminder on day 5, released on day 7, seat opens, late slip takes it back', () => {
  const w = world(), b = wks(), r = w.post(b);
  w.days(4.9); w.tick(); assert.deepEqual(keys(w), ['pending']);
  w.days(0.2); w.tick(); w.tick(); assert.deepEqual(keys(w), ['pending reminder']);
  assert.equal(w.get().left.WKS, 39); w.days(2); w.tick(); w.tick();
  assert.equal(w.rows()[0].Payment, 'Expired'); assert.equal(w.get().left.WKS, 40); assert.deepEqual(keys(w), ['pending reminder expired']);
  assert.equal(w.post({ action: 'slip', id: r.id, email: b.email, slip: slip() }).state, 'slip'); assert.equal(w.get().left.WKS, 39);
});
test('inter-faculty: no slip, QR code at once, no time limit, one email even after Paid', () => {
  const w = world(), b = wks({ pay_by: 'kku', slip: slip(), rcpt_name: 'นาย ก', rcpt_addr: '123 คณะเทคนิคการแพทย์ มข.' }), r = w.post(b), row = () => w.rows()[0];
  assert.equal(r.state, 'kku'); assert.equal(r.holdUntil, ''); assert.equal(w.files.length, 0);
  assert.equal(row().Payment, 'Inter-faculty'); assert.equal(row().Fee, 3500); assert.equal(row()['Hold until'], '');
  assert.ok(w.mails[0].inlineImages.qr); assert.match(w.mails[0].text, /PIN/); assert.match(w.mails[0].text, /3,500 บาท ชำระโดยการตัดโอนระหว่างคณะ/); assert.doesNotMatch(w.mails[0].text, /551-3|register\/pay/);
  w.days(20); w.tick(); w.tick(); assert.equal(w.get().left.WKS, 39);
  w.set(r.id, 'Payment', 'Paid'); w.tick(); assert.deepEqual(keys(w), ['confirmed']); assert.equal(w.mails.length, 1);
});
test('inter-faculty: a Faculty of Medicine receipt is held without a QR code until someone decides', () => {
  const w = world(), r = w.post(wks({ pay_by: 'kku', rcpt_name: 'สาขาสรีรวิทยา คณะแพทยศาสตร์ มข.' }));
  assert.equal(r.state, 'kku_check'); assert.equal(w.rows()[0].Payment, 'Inter-faculty check');
  assert.equal(w.mails[0].inlineImages, undefined); assert.doesNotMatch(w.mails[0].text, /PIN|551-3/);
  w.days(20); w.tick(); w.tick(); assert.deepEqual(keys(w), ['kku']); assert.equal(w.get().left.WKS, 39);
  w.set(r.id, 'Payment', 'Inter-faculty'); w.tick(); assert.deepEqual(keys(w), ['kku confirmed']); assert.ok(w.mails[1].inlineImages.qr);
});
test('inter-faculty: which receipts pass', () => {
  const ok = world().ctx.kkuReceiptOk_;
  for (const [n, a] of [['คณะเทคนิคการแพทย์', 'มข.'], ['นาย วิ', '123 คณะเทคนิคการแพทย์ มข.'], ['คณะทันตแพทยศาสตร์', 'มข.'], ['คณะสัตวแพทยศาสตร์ มหาวิทยาลัยขอนแก่น', ''], ['คณะพยาบาลศาสตร์', ''], ['Faculty of Veterinary Medicine', 'KKU'], ['สำนักงานอธิการบดี', '123 ถ.มิตรภาพ']]) assert.equal(ok(n, a), true, n);
  for (const [n, a] of [['คณะแพทยศาสตร์', ''], ['คณะ แพทย์ศาสตร์', ''], ['นางสาว ข', 'สาขาวิชาสรีรวิทยา มข.'], ['โรงพยาบาลศรีนครินทร์', ''], ['รพ. ศรีนครินทร์', ''], ['Faculty of Medicine, KKU', ''], ['MD KKU', ''], ['คณะแพทย์ มข', ''], ['-', '-'], ['', 'มข.']]) assert.equal(ok(n, a), false, n);
});
test('inter-faculty: invisible characters and spacing cannot hide a Faculty of Medicine receipt', () => {
  const addr = 'หน่วยกายภาพบำบัด\u200b งานเวชกรรมฟื้นฟู\u200b รพ.ศรี\u200bนครินทร์\u200b', w = world(), ok = w.ctx.kkuReceiptOk_;
  assert.equal(ok('นางสาว ข\u200b', addr), false);
  for (const c of ['\u200b', '\u200c', '\u200d', '\u2060', '\ufeff', '\u00ad', '\u00a0', ' ', '-', '\n']) {
    assert.equal(ok('คณะแพทย' + c + 'ศาสตร์', ''), false); assert.equal(ok('นางสาว ข', 'สรีร' + c + 'วิทยา'), false);
    assert.equal(ok('คณะทันต' + c + 'แพทยศาสตร์', 'มข.'), true);
  }
  assert.equal(ok('\u200b\u200b\u200b', 'มข.'), false);
  const r = w.post(wks({ pay_by: 'kku', rcpt_name: 'ทดสอบ\u200b ระบบ', rcpt_addr: addr }));
  assert.equal(r.state, 'kku_check'); assert.equal(w.rows()[0].Payment, 'Inter-faculty check'); assert.equal(w.mails[0].inlineImages, undefined);
  assert.equal(w.rows()[0]['Receipt address'], 'หน่วยกายภาพบำบัด งานเวชกรรมฟื้นฟู รพ.ศรีนครินทร์');
  const b = lec(); assert.ok(w.post(b).ok); assert.equal(w.post({ ...b, email: b.email + '\u200b' }).error, 'duplicate');
});
test('inter-faculty: free lecture stays free; moving an old row over in the Sheet sends the QR code', () => {
  const w = world(); assert.equal(w.post(lec({ pay_by: 'kku' })).state, 'confirmed');
  const r = w.post(wks({ pay_by: 'transfer' })); assert.equal(r.state, 'pending');
  w.set(r.id, 'Payment', 'Inter-faculty'); w.set(r.id, 'Emails sent', 'kku'); w.days(20); w.tick(); w.tick();
  assert.equal(w.rows()[1].Payment, 'Inter-faculty'); assert.deepEqual(keys(w)[1], 'kku confirmed');
});
test('late slip is refused when the workshop is full', () => {
  const w = world(); w.setting('workshop_seats', '1'); const b = wks(), r = w.post(b); w.days(8); w.tick();
  assert.equal(w.post(wks()).ok, true); assert.equal(w.post({ action: 'slip', id: r.id, email: b.email, slip: slip() }).error, 'full');
});
test('slip problem: asks again, new slip goes back to checking, second problem asks again', () => {
  const w = world(), b = wks({ slip: slip() }), r = w.post(b);
  assert.equal(r.state, 'slip'); w.days(9); w.set(r.id, 'Payment', 'Slip problem'); w.tick(); w.tick();
  assert.equal(w.rows()[0].Payment, 'Slip problem'); assert.deepEqual(keys(w), ['slip problem']);
  w.post({ action: 'slip', id: r.id, email: b.email, slip: slip('b') }); assert.deepEqual(keys(w), ['slip']);
  w.set(r.id, 'Payment', 'Slip problem'); w.tick(); assert.deepEqual(keys(w), ['slip problem']);
  w.days(8); w.tick(); assert.equal(w.rows()[0].Payment, 'Expired');
});
test('quotas are separate, duplicates and closing are refused', () => {
  const w = world(); w.setting('lecture_seats', '2');
  const a = lec(); assert.ok(w.post(a).ok); assert.equal(w.post(a).error, 'duplicate'); assert.ok(w.post(lec()).ok);
  assert.equal(w.post(lec()).error, 'full'); assert.ok(w.post(wks()).ok);
  w.at('2027-01-31T16:59:30Z'); assert.ok(w.get().open); w.at('2027-01-31T17:00:01Z'); assert.equal(w.get().open, false);
  assert.equal(w.post(wks()).error, 'closed'); w.at('2027-01-12T00:00:00Z'); w.setting('open', 'no'); assert.equal(w.post(wks()).error, 'closed');
});
test('bad input is refused', () => {
  const w = world(), bad = (x, f) => { const r = w.post(x); assert.equal(r.error, 'invalid'); assert.equal(r.field, f); };
  bad(lec({ ticket: 'toString' }), 'ticket'); bad(lec({ email: 'a@b' }), 'email'); bad(lec({ email: 'a@b.com,c@d.com' }), 'email'); bad(lec({ phone: '12' }), 'phone');
  bad(lec({ pdpa: false }), 'pdpa'); bad(lec({ photo: '' }), 'photo'); bad(wks({ rcpt_addr: '' }), 'rcpt_addr'); bad(wks({ tax_id: '12' }), 'tax_id');
  bad(wks({ slip: { data: Buffer.from('<html>').toString('base64') } }), 'slip'); assert.equal(w.rows().length, 0);
  assert.ok(w.post(lec({ website: 'x' })).ok); assert.equal(w.rows().length, 0);
});
test('text is stored as text and escaped in email', () => {
  const w = world(); assert.equal(w.ctx.cell_('=1+1'), "'=1+1"); assert.equal(w.ctx.cell_('0812'), "'0812");
  w.post(lec({ name_th: '<b>x</b>' })); assert.match(w.mails[0].htmlBody, /&lt;b&gt;x/);
});
test('the same slip file on two registrations is flagged', () => {
  const w = world(), a = w.post(wks({ slip: slip() })); w.post(wks({ slip: slip() })); w.post(wks({ slip: slip('z') }));
  assert.deepEqual(w.rows().map(r => r['Slip check']), ['', 'Same file as ' + a.id, '']);
});
test('an email that could not be sent goes out later', () => {
  let q = 0; const w = world({ quota: () => q, quiet: true }); assert.ok(w.post(lec()).ok); assert.equal(w.mails.length, 0); q = 5; w.tick(); assert.equal(w.mails.length, 1);
});
test('Monday email only when slips wait', () => {
  const w = world(); w.ctx.everyMonday(); assert.equal(w.mails.length, 0);
  const r = w.post(wks({ slip: slip() })); w.ctx.everyMonday();
  const m = w.mails[1]; assert.equal(m.to, 'owner@kku.ac.th'); assert.match(m.text, new RegExp('1. ' + r.id + ' .* 3,500 บาท')); assert.match(m.text, /https:\/\/drive/);
  const html = w.mails[w.mails.length - 1].htmlBody;     // no bare address in the visible text
  assert.match(html, new RegExp('<a href="[^"]+">เปิดสลิป ' + r.id + '</a>')); assert.doesNotMatch(html.replace(/<[^>]+>/g, ''), /https?:/);
  w.set(r.id, 'Payment', 'Paid'); w.ctx.everyMonday(); assert.equal(w.mails.length, 2);
});
test('Paid set by staff while an email is going out is kept', () => {
  const w = world(), r = w.post(wks({ slip: slip() }));
  w.set(r.id, 'Emails sent', ''); const send = w.ctx.MailApp.sendEmail; let once = true;
  w.ctx.MailApp.sendEmail = (...a) => { if (once) { once = false; w.set(r.id, 'Payment', 'Paid'); } send(...a); };
  w.tick(); assert.equal(w.rows()[0].Payment, 'Paid'); w.tick(); assert.deepEqual(keys(w), ['slip confirmed']);
});
test('columns added or moved in the Sheet do not shift the data', () => {
  const w = world(), head = w.tabs.Participants.v[0]; head.splice(20, 0, 'Extra'); head.reverse();
  w.post(wks({ rcpt_name: 'Receipt R', diet: 'Diet D', slip: slip() })); const r = w.rows()[0];
  assert.equal(r['Receipt name'], 'Receipt R'); assert.equal(r.Diet, 'Diet D'); assert.equal(r.Extra, ''); assert.equal(r['Emails sent'], 'slip'); assert.equal(r['Slip fingerprint'].length, 24);
});
test('medical licence column added at the end: old rows, old page and new page all work', () => {
  const w = world(), v = w.tabs.Participants.v, head = w.ctx.COLS.slice(0, -1);
  assert.equal(w.ctx.COLS[w.ctx.COLS.length - 1], 'Medical licence no.');
  const old = head.map(h => h === 'RegID' ? 'TDCS-OLD22' : h === 'Payment' ? 'Free' : h === 'Emails sent' ? 'confirmed' : h === 'Ticket type' ? 'Lecture' : h);
  v.splice(0, v.length, head.concat('Medical licence no.'), old.concat('')); const before = JSON.stringify(v[1]);
  w.post(lec({ profession: 'แพทย์', md_licence: 'ว.12345' })); w.post(wks({ profession: 'นักกายภาพบำบัด', licence: 'ก.678' })); w.post(wks());
  w.tick(); const r = w.rows();
  assert.equal(JSON.stringify(v[1]), before); assert.equal(w.mails.filter(m => m.to === 'Email').length, 0);
  assert.deepEqual(r.map(x => [x['PT licence no.'], x['Medical licence no.']]).slice(1), [['', 'ว.12345'], ['ก.678', ''], ['', '']]);
  assert.equal(r[1].Notes, ''); assert.equal(r[2]['Emails sent'], 'pending');
});
module.exports = { world };
