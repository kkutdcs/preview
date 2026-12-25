/**
 * Private slip-check page for the PMS & tDCS 2027 registration.
 *
 * A separate Apps Script project from the registration form, so a change here can never
 * stop registration. It reads the same Sheet and changes one thing: the Payment cell.
 *
 * Who can open it: the script owner, plus the KKU addresses written in the Settings tab,
 * row "slip_checkers" (separated by commas). Everyone else sees a refusal.
 *
 * The checks are hints. A slip can look right without the money having arrived, so a person
 * always presses the button, after Finance has seen the transfer in the account.
 *
 * First use: run setup() once, then Deploy > New deployment > Web app
 * (Execute as: Me, Who has access: anyone within Khon Kaen University).
 */

var SHEET_NAME = 'PMS tDCS 2027 Registration';
var ACCOUNT = '5513026684';
var LOG = 'Slip checks';
var LOG_COLS = ['File ID', 'RegID', 'QR', 'Bank', 'Reference', 'Amounts read', 'Account read', 'Checked at'];
var BANKS = { '002': 'กรุงเทพ', '004': 'กสิกรไทย', '006': 'กรุงไทย', '011': 'ทีเอ็มบีธนชาต', '014': 'ไทยพาณิชย์',
  '022': 'ซีไอเอ็มบี ไทย', '024': 'ยูโอบี', '025': 'กรุงศรีอยุธยา', '030': 'ออมสิน', '033': 'อาคารสงเคราะห์',
  '034': 'ธ.ก.ส.', '067': 'ทิสโก้', '069': 'เกียรตินาคินภัทร', '073': 'แลนด์ แอนด์ เฮ้าส์' };

/* ------------------------------------------------------------ web app
 * A page can call every function here whose name has no trailing underscore,
 * so each of those starts with guard_(). */

function doGet() {
  if (!allowed_()) {
    return HtmlService.createHtmlOutput('<p style="font:16px sans-serif">บัญชีนี้ไม่มีสิทธิ์เปิดหน้านี้ กรุณาเข้าด้วยบัญชี KKU ที่ได้รับสิทธิ์ หรือติดต่อฝ่ายทะเบียน</p>');
  }
  return HtmlService.createTemplateFromFile('Page').evaluate()
    .setTitle('ตรวจสลิป PMS & tDCS').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function include_(name) { return HtmlService.createHtmlOutputFromFile(name).getContent(); }

/** The slips that wait, oldest first. */
function listWaiting() {
  guard_();
  var set = settings_(), reg = tab_('Participants'), log = tab_(LOG).rows;
  return reg.rows.filter(function (r) { return r.Payment === 'Slip to check' && r.Slip; })
    .sort(function (a, b) { return new Date(a['Slip uploaded at']) - new Date(b['Slip uploaded at']); })
    .map(function (r) {
      var file = fileId_(r.Slip);
      return { id: r.RegID, name: r.Name, org: r.Affiliation, fee: Number(r.Fee), file: file, url: r.Slip,
        receipt: r['Receipt name'], uploaded: when_(r['Slip uploaded at']), registered: when_(r['Registered at']),
        sameFile: String(r['Slip check'] || ''), checks: checks_(byFile_(log, file), r, reg.rows, log) };
    });
}

/** The slip itself, for the page to show and to read its QR code. */
function getSlip(id, file) {
  guard_();
  var blob = DriveApp.getFileById(waiting_(id, file).file).getBlob();
  return { mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

/** Saves what the page read from the QR code, reads the text on the slip, and returns the checks. */
function checkSlip(id, file, qr) {
  guard_();
  var w = waiting_(id, file), log = tab_(LOG), known = byFile_(log.rows, file);
  if (!known) {
    var q = parseSlipQr_(qr), text = readText_(file);
    known = { 'File ID': file, 'RegID': id, 'QR': !qr ? 'none' : q ? 'ok' : 'other', 'Bank': q ? q.bank : '', 'Reference': q ? q.ref : '',
      'Amounts read': amounts_(text).join(' '), 'Account read': account_(text), 'Checked at': new Date() };
    log.sheet.appendRow(LOG_COLS.map(function (c) { return cell_(known[c]); }));
    log.rows.push(known);
  }
  return checks_(known, w.row, w.rows, log.rows);
}

/** Paid or Slip problem. Refused if the slip was replaced or somebody else decided first. */
function decide(id, file, result) {
  guard_();
  if (['Paid', 'Slip problem'].indexOf(result) < 0) throw new Error('bad_request');
  return locked_(function () {
    var w = waiting_(id, file);
    w.sheet.getRange(w.row._row, w.head.indexOf('Payment') + 1).setValue(result);
    note_(w, result);
    return true;
  });
}

/** Takes a decision back, as long as the email to the participant has not gone out. */
function undo(id, file) {
  guard_();
  return locked_(function () {
    var t = tab_('Participants'), r = t.rows.filter(function (x) { return x.RegID === id; })[0];
    if (!r || fileId_(r.Slip) !== file || ['Paid', 'Slip problem'].indexOf(r.Payment) < 0) throw new Error('changed');
    if ((' ' + r['Emails sent'] + ' ').indexOf(r.Payment === 'Paid' ? ' confirmed ' : ' problem ') >= 0) throw new Error('sent');
    t.sheet.getRange(r._row, t.head.indexOf('Payment') + 1).setValue('Slip to check');
    note_({ sheet: t.sheet, head: t.head, row: r }, 'undone');
    return true;
  });
}

/* ------------------------------------------------------------ access */

function me_() { return String(Session.getActiveUser().getEmail() || '').toLowerCase(); }

function allowed_() {
  var me = me_();
  if (!me) return false;
  return [Session.getEffectiveUser().getEmail()].concat(String(settings_().slip_checkers || '').split(/[\s,;]+/))
    .map(function (x) { return x.toLowerCase(); }).indexOf(me) >= 0;
}

function guard_() { if (!allowed_()) throw new Error('no_access'); }

/* ------------------------------------------------------------ automatic checks */

/** Each check: what, state (ok, warn, unknown) and a sentence for the person deciding. */
function checks_(k, r, rows, log) {
  if (!k) return null;
  var out = [], fee = Number(r.Fee);
  function add(state, text) { out.push({ state: state, text: text }); }

  if (k.QR === 'ok') add('ok', 'QR บนสลิปถูกรูปแบบ ธนาคาร' + (BANKS[k.Bank] || ' ' + k.Bank) + ' เลขอ้างอิง ' + k.Reference);
  else if (k.QR === 'other') add('warn', 'QR ในภาพไม่ใช่ QR ของสลิปโอนเงิน');
  else add('unknown', 'อ่าน QR บนสลิปไม่ได้');

  var twin = k.Reference && log.filter(function (x) { return x.RegID !== r.RegID && x.Reference === k.Reference && x.Bank === k.Bank; })[0];
  if (twin) add('warn', 'เลขอ้างอิงซ้ำกับ ' + twin.RegID);
  var same = String(r['Slip check'] || '').match(/TDCS-\w+/);
  if (same) add('warn', 'ไฟล์สลิปซ้ำกับ ' + same[0]);
  if (!twin && !same && k.Reference) add('ok', 'ไม่พบสลิปซ้ำในระบบ');

  var sums = String(k['Amounts read'] || '').split(' ').filter(String).map(Number);
  if (sums.indexOf(fee) >= 0) add('ok', 'พบยอด ' + baht_(fee) + ' บนสลิป');
  else if (sums.some(function (x) { return x > 0; })) add('warn', 'ไม่พบยอด ' + baht_(fee) + ' บนสลิป อ่านได้ ' + sums.filter(function (x) { return x > 0; }).map(baht_).join(', '));
  else add('unknown', 'อ่านยอดเงินไม่ได้');

  if (k['Account read'] === 'match') add('ok', 'เลขบัญชีผู้รับที่อ่านได้ตรงกับบัญชีของงาน');
  else if (k['Account read'] === 'other') add('warn', 'ไม่พบเลขบัญชีของงานบนสลิป');
  else add('unknown', 'อ่านเลขบัญชีผู้รับไม่ได้');
  return out;
}

/** Thai bank slip QR: 00[00 "000001", 01 bank, 02 reference] 51 "TH" 91 checksum. Null for anything else. */
function parseSlipQr_(s) {
  s = String(s || '').trim();
  var top = tlv_(s), inner = top && tlv_(top['00']);
  if (!inner || inner['00'] !== '000001' || !/^\d{3}$/.test(inner['01'] || '') || !/^[\w-]{6,40}$/.test(inner['02'] || '')) return null;
  if (!top['91'] || s.slice(-8, -4) !== '9104' || crc_(s.slice(0, -4)) !== top['91'].toUpperCase()) return null;
  return { bank: inner['01'], ref: inner['02'] };
}

function tlv_(s) {
  var out = {};
  for (var i = 0; s && i < s.length;) {
    var n = Number(s.substr(i + 2, 2)), v = s.substr(i + 4, n);
    if (!/^\d{4}/.test(s.substr(i, 4)) || v.length !== n) return null;
    out[s.substr(i, 2)] = v;
    i += 4 + n;
  }
  return s ? out : null;
}

function crc_(s) {
  var c = 0xFFFF;
  for (var i = 0; i < s.length; i++) {
    c ^= s.charCodeAt(i) << 8;
    for (var k = 0; k < 8; k++) c = (c & 0x8000 ? c << 1 ^ 0x1021 : c << 1) & 0xFFFF;
  }
  return ('000' + c.toString(16).toUpperCase()).slice(-4);
}

/** Text on the slip, read by Google Drive's own OCR. The working copy is deleted straight away. */
function readText_(file) {
  var copy;
  try {
    copy = Drive.Files.create({ name: 'slip text (temporary)', mimeType: 'application/vnd.google-apps.document' },
      DriveApp.getFileById(file).getBlob(), { ocrLanguage: 'th' });
    return DocumentApp.openById(copy.id).getBody().getText();
  } catch (e) {
    console.error('OCR: ' + e);
    return '';
  } finally {
    if (copy) Drive.Files.remove(copy.id);
  }
}

function amounts_(text) {
  var out = [];
  (thaiDigits_(text).match(/\d[\d,]*\.\d{2}(?!\d)/g) || []).forEach(function (x) {
    var n = Number(x.replace(/,/g, ''));
    if (out.indexOf(n) < 0) out.push(n);
  });
  return out;
}

/** Banks hide some digits (xxx-x-x2668-x), so a number matches when every visible digit is in its place. */
function account_(text) {
  var seen = (thaiDigits_(text).match(/[\dxX*•]+(?:-[\dxX*•]+)+/g) || [])
    .map(function (x) { return x.replace(/-/g, ''); })
    .filter(function (x) { return /[xX*•]/.test(x) || x.length === 10; })
    .filter(function (x) { return x.replace(/\D/g, '').length >= 3; });
  if (!seen.length) return '';
  return seen.some(function (x) {
    if (x.length > 10) x = x.slice(-10);
    var end = ACCOUNT.slice(-x.length);
    return x.split('').every(function (c, i) { return /\D/.test(c) || c === end.charAt(i); });
  }) ? 'match' : 'other';
}

function thaiDigits_(s) {
  return String(s || '').replace(/[๐-๙]/g, function (c) { return String(c.charCodeAt(0) - 0x0E50); });
}

/* ------------------------------------------------------------ the Sheet */

function book_() { return SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID')); }

function tab_(name) {
  var sheet = book_().getSheetByName(name), v = sheet.getDataRange().getValues(), head = v[0].map(String);
  return { sheet: sheet, head: head, rows: v.slice(1).map(function (x, i) {
    var r = { _row: i + 2 };
    head.forEach(function (h, j) { r[h] = x[j]; });
    return r;
  }) };
}

function settings_() {
  var out = {};
  tab_('Settings').rows.forEach(function (r) { out[r.Setting] = r.Value; });
  return out;
}

function waiting_(id, file) {
  var t = tab_('Participants'), r = t.rows.filter(function (x) { return x.RegID === id; })[0];
  if (!r || r.Payment !== 'Slip to check' || fileId_(r.Slip) !== file) throw new Error('changed');
  return { sheet: t.sheet, head: t.head, rows: t.rows, row: r, file: file };
}

/** Who decided and when, kept in the Notes column. */
function note_(w, what) {
  var line = when_(new Date()) + ' ' + what + ' (' + me_() + ')';
  w.sheet.getRange(w.row._row, w.head.indexOf('Notes') + 1).setValue(cell_((w.row.Notes ? w.row.Notes + '\n' : '') + line));
}

function byFile_(rows, file) { return rows.filter(function (x) { return x['File ID'] === file; })[0]; }
function fileId_(url) { return (String(url).match(/[-\w]{25,}/) || [''])[0]; }
function when_(d) { return d ? Utilities.formatDate(new Date(d), 'Asia/Bangkok', 'd/M/yyyy HH:mm') : ''; }
function baht_(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + ' บาท'; }
function cell_(v) { return v == null ? '' : typeof v === 'string' && v ? "'" + v : v; }

function locked_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('busy');
  try { return fn(); } finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}

/** Run once from the editor. Finds the registration Sheet and adds what this page needs. Safe to run again. */
function setup() {
  if (me_() !== Session.getEffectiveUser().getEmail().toLowerCase()) throw new Error('no_access');
  var found = DriveApp.searchFiles('title = "' + SHEET_NAME + '" and mimeType = "application/vnd.google-apps.spreadsheet" and "me" in owners and trashed = false');
  if (!found.hasNext()) throw new Error('Registration Sheet not found');
  var id = found.next().getId();
  if (found.hasNext()) throw new Error('More than one Sheet is named ' + SHEET_NAME);
  PropertiesService.getScriptProperties().setProperty('SHEET_ID', id);
  var ss = book_();
  if (!ss.getSheetByName(LOG)) {
    var sh = ss.insertSheet(LOG, ss.getNumSheets());
    sh.getRange(1, 1, 1, LOG_COLS.length).setValues([LOG_COLS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  if (!('slip_checkers' in settings_())) {
    ss.getSheetByName('Settings').appendRow(['slip_checkers', '', 'KKU emails that may open the slip-check page, separated by commas. The script owner always can.']);
  }
  console.log('Ready: ' + ss.getUrl());
}
