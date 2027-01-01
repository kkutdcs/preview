/**
 * PMS & tDCS 2027 registration (standalone Google Apps Script web app).
 *
 * The form on the website posts here. Each registration becomes one row in the
 * "Participants" tab, slips go to a private Drive folder, and emails go out from
 * the account that owns this script.
 *
 * First use: run setup() once, then Deploy > New deployment > Web app
 * (Execute as: Me, Who has access: Anyone).
 *
 * Day to day: open the Sheet. To confirm a payment, set Payment to "Paid" and the
 * confirmation email with the QR code goes out within 10 minutes. To reject a slip,
 * set it to "Slip problem". Dates and seat numbers are in the "Settings" tab.
 *
 * The Participants tab follows the KKU Event Scanner layout (RegID, PIN, Name,
 * Ticket type, Payment), so the same Sheet drives check-in on the day.
 */

var SITE = 'https://kkutdcs.github.io';
var TZ = 'Asia/Bangkok';
var EVENT_TH = 'อบรมเชิงปฏิบัติการ เทคนิค PMS และ tDCS';
var SENDER = 'PMS & tDCS 2027';
var ACCOUNT_TH = 'ธนาคารไทยพาณิชย์ (SCB) เลขที่บัญชี 551-3-02668-4 ชื่อบัญชี เงินรายได้มหาวิทยาลัยขอนแก่น (คณะแพทยศาสตร์)';
var CONTACT_TH = 'ผศ.ดร.อรทัย ตันกำเนิดไทย torata@kku.ac.th โทร 088-5616479';
var MAX_SLIP_BYTES = 6 * 1024 * 1024;

var TICKETS = {
  LEC: { name: 'Lecture', th: 'ฟังบรรยายออนไลน์ผ่าน Zoom (PMS + tDCS)', fee: 0, seats: 'lecture_seats' },
  WKS: { name: 'Lecture + Workshop', th: 'บรรยาย + Workshop ออนไซต์ (PMS + tDCS)', fee: 3500, seats: 'workshop_seats' }
};

var COLS = ['RegID', 'PIN', 'Registered at', 'Ticket type', 'Payment', 'Hold until', 'Name', 'Name EN',
  'Tag name', 'Email', 'Phone', 'LINE ID', 'Profession', 'Affiliation', 'Province', 'PT licence no.',
  'Fee', 'Slip', 'Slip uploaded at', 'Slip check', 'Slip fingerprint',
  'Receipt name', 'Receipt address', 'Tax ID', 'Diet', 'Allergy', 'Special needs',
  'Photo consent', 'Privacy accepted at', 'Workshop group', 'Emails sent', 'Notes', 'Medical licence no.'];

// Payment values. Everything except Expired and Cancelled holds a place.
// Inter-faculty check: chose to have the fee moved between KKU faculties. Holds the place, no slip, no QR code. A person checks the receipt first (it must not be under the Faculty of Medicine), then sets Inter-faculty to send the QR code, or Pending to ask for a bank transfer (set Hold until first).
// Inter-faculty: checked. Confirmed with the QR code, though the fee is still to be collected; set it to Paid when it is settled (no second email).
var PAY = ['Free', 'Pending', 'Slip to check', 'Slip problem', 'Inter-faculty', 'Inter-faculty check', 'Paid', 'Waived', 'Expired', 'Cancelled'];
var GONE = ['Expired', 'Cancelled'];
var CONFIRMED = ['Free', 'Inter-faculty', 'Paid', 'Waived'];

var SETTINGS = [
  ['open', 'yes', 'yes or no. "no" closes the form at once.'],
  ['closes_at', '2027-01-31 23:59', 'Last minute to register, Thai time.'],
  ['lecture_seats', 60, 'Places for Lecture.'],
  ['workshop_seats', 40, 'Places for Lecture + Workshop.'],
  ['hold_days', 7, 'Days an unpaid workshop place is held. While places are left, it is extended by the same number of days.'],
  ['remind_days_before', 2, 'Payment reminder goes out this many days before the place is released.'],
  ['digest_to', '', 'Gets one email every Monday listing the slips waiting to be checked. Blank = the script owner.']
];

/* ------------------------------------------------------------ web app */

function doGet() {
  return json_(function () { return status_(); });
}

function doPost(e) {
  return json_(function () {
    var b = JSON.parse(e.postData.contents);
    if (b.website) return { state: 'ok' };          // hidden field that only bots fill in
    if (b.action === 'register') return register_(b);
    if (b.action === 'slip') return addSlip_(b);
    throw fail_('bad_request');
  });
}

function json_(fn) {
  var out;
  try { out = fn(); out.ok = true; }
  catch (err) {
    if (!err.code) console.error(err && err.stack || err);
    out = { ok: false, error: err.code || 'server' };
    if (err.field) out.field = err.field;
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(code, field) { var e = new Error(code); e.code = code; e.field = field; return e; }

function status_() {
  var set = settings_(), rows = table_().rows, out = { open: isOpen_(set), left: {} };
  Object.keys(TICKETS).forEach(function (k) { out.left[k] = left_(set, rows, k); });
  return out;
}

function isOpen_(set) {
  return String(set.open).toLowerCase() === 'yes' && new Date() <= closesAt_(set);
}

function closesAt_(set) {
  var v = set.closes_at;
  if (Object.prototype.toString.call(v) === '[object Date]') return new Date(v.getTime() + 59999);
  return new Date(String(v).trim().replace(' ', 'T') + ':59+07:00');
}

function left_(set, rows, code) {
  var t = TICKETS[code];
  var used = rows.filter(function (r) {
    return r.RegID && r['Ticket type'] === t.name && GONE.indexOf(r.Payment) < 0;
  }).length;
  return Math.max(0, Number(set[t.seats]) - used);
}

/* ------------------------------------------------------------ registering */

function register_(b) {
  var p = clean_(b), t = TICKETS[p.ticket];
  var kku = t.fee > 0 && b.pay_by === 'kku';
  var slip = t.fee && !kku && b.slip ? readSlip_(b.slip) : null;
  checkCanRegister_(p);                            // quick answer before storing a file
  return locked_(function () {
    var tab = checkCanRegister_(p), now = new Date();
    var id = newId_(tab.rows), r = {
      'RegID': id, 'PIN': newPin_(tab.rows), 'Registered at': now, 'Ticket type': t.name,
      'Payment': kku ? 'Inter-faculty check' : t.fee ? 'Pending' : 'Free',
      'Hold until': t.fee && !kku ? new Date(now.getTime() + Number(settings_().hold_days) * 864e5) : '',
      'Name': p.title + (/^(นาย|นาง|นางสาว)$/.test(p.title) ? '' : ' ') + p.name_th,
      'Name EN': p.name_en, 'Tag name': p.tag_name || p.name_th, 'Email': p.email, 'Phone': p.phone,
      'LINE ID': p.line, 'Profession': p.profession, 'Affiliation': p.org, 'Province': p.province,
      'PT licence no.': p.licence, 'Medical licence no.': p.md_licence, 'Fee': t.fee, 'Receipt name': p.rcpt_name, 'Receipt address': p.rcpt_addr,
      'Tax ID': p.tax_id, 'Diet': p.diet, 'Allergy': p.allergy, 'Special needs': p.needs,
      'Photo consent': p.photo, 'Privacy accepted at': now
    };
    if (slip) attachSlip_(r, slip, tab.rows);
    tab.sheet.appendRow(tab.head.map(function (c) { return cell_(r[c]); }));   // the Sheet's own column order
    process_(id);
    return { state: r.Payment === 'Free' ? 'confirmed' : kku ? 'kku_check' : slip ? 'slip' : 'pending', id: id, holdUntil: thaiDate_(r['Hold until']) };
  });
}

function checkCanRegister_(p) {
  var set = settings_(), tab = table_();
  if (!isOpen_(set)) throw fail_('closed');
  if (tab.rows.some(function (r) { return sameEmail_(r.Email, p.email) && GONE.indexOf(r.Payment) < 0; })) throw fail_('duplicate');
  if (left_(set, tab.rows, p.ticket) < 1) throw fail_('full');
  return tab;
}

/** Removes characters nobody can see, such as the zero-width spaces that come along when Thai text is pasted. */
function visible_(v) { return String(v == null ? '' : v).replace(/[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, ''); }

function clean_(b) {
  var p = {}, max = { rcpt_addr: 500, allergy: 300, needs: 300 };
  ['ticket', 'title', 'name_th', 'name_en', 'tag_name', 'email', 'phone', 'line', 'profession', 'org', 'province',
   'licence', 'md_licence', 'rcpt_name', 'rcpt_addr', 'tax_id', 'diet', 'allergy', 'needs', 'photo'].forEach(function (k) {
    p[k] = visible_(b[k]).replace(/\s+/g, ' ').trim().slice(0, max[k] || 150);
  });
  if (!TICKETS.hasOwnProperty(p.ticket)) throw fail_('invalid', 'ticket');
  var need = ['title', 'name_th', 'name_en', 'email', 'phone', 'profession', 'org'];
  if (p.ticket === 'WKS') need = need.concat(['rcpt_name', 'rcpt_addr', 'diet']);
  else ['tag_name', 'licence', 'rcpt_name', 'rcpt_addr', 'tax_id', 'diet', 'allergy', 'needs'].forEach(function (k) { p[k] = ''; });
  need.forEach(function (k) { if (!p[k]) throw fail_('invalid', k); });
  if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>".]{2,}$/.test(p.email)) throw fail_('invalid', 'email');
  if (p.phone.replace(/\D/g, '').length < 9) throw fail_('invalid', 'phone');
  if (p.tax_id && !/^\d{13}$/.test(p.tax_id = p.tax_id.replace(/[\s-]/g, ''))) throw fail_('invalid', 'tax_id');
  if (['yes', 'no'].indexOf(p.photo) < 0) throw fail_('invalid', 'photo');
  if (b.pdpa !== true) throw fail_('invalid', 'pdpa');
  return p;
}

/* ------------------------------------------------------------ payment slips */

/** A participant uploads a slip after registering. The ID and the email must match. */
function addSlip_(b) {
  var id = String(b.id || '').trim().toUpperCase(), slip = readSlip_(b.slip);
  findForSlip_(table_().rows, id, b.email);
  return locked_(function () {
    var tab = table_(), r = findForSlip_(tab.rows, id, b.email);
    if (r.Payment === 'Expired') {                 // the place was released: take it back only if one is free
      if (tab.rows.some(function (x) { return x.RegID !== r.RegID && sameEmail_(x.Email, r.Email) && GONE.indexOf(x.Payment) < 0; })) throw fail_('duplicate');
      if (left_(settings_(), tab.rows, 'WKS') < 1) throw fail_('full');
    }
    attachSlip_(r, slip, tab.rows);
    forget_(r, ['slip', 'problem']);
    save_(tab, r);
    process_(id);
    return { state: 'slip' };
  });
}

function findForSlip_(rows, id, email) {
  var r = rows.filter(function (x) { return id && x.RegID === id && sameEmail_(x.Email, email); })[0];
  if (!r || !Number(r.Fee) || r.Payment === 'Cancelled') throw fail_('not_found');
  if (CONFIRMED.indexOf(r.Payment) >= 0) throw fail_('already_paid');
  return r;
}

function readSlip_(s) {
  var bytes;
  try { bytes = Utilities.base64Decode(String(s.data)); } catch (e) { throw fail_('invalid', 'slip'); }
  if (!bytes.length || bytes.length > MAX_SLIP_BYTES) throw fail_('invalid', 'slip');
  var hex = bytes.slice(0, 12).map(function (x) { return ('0' + (x & 255).toString(16)).slice(-2); }).join('');
  var kind = /^ffd8ff/.test(hex) ? ['image/jpeg', 'jpg'] : /^89504e47/.test(hex) ? ['image/png', 'png']
    : /^52494646.{8}57454250/.test(hex) ? ['image/webp', 'webp'] : /^25504446/.test(hex) ? ['application/pdf', 'pdf'] : null;
  if (!kind) throw fail_('invalid', 'slip');
  var print = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)
    .map(function (x) { return ('0' + (x & 255).toString(16)).slice(-2); }).join('').slice(0, 24);
  return { bytes: bytes, mime: kind[0], ext: kind[1], print: print };
}

function attachSlip_(r, slip, rows) {
  var name = r.RegID + '_' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '.' + slip.ext;
  var file = DriveApp.getFolderById(prop_('SLIP_FOLDER_ID')).createFile(Utilities.newBlob(slip.bytes, slip.mime, name));
  r.Slip = file.getUrl();
  r['Slip uploaded at'] = new Date();
  r['Slip fingerprint'] = slip.print;
  r.Payment = 'Slip to check';
  var same = rows.filter(function (x) { return x.RegID !== r.RegID && x['Slip fingerprint'] === slip.print; })[0];
  r['Slip check'] = same ? 'Same file as ' + same.RegID : '';
}

/* ------------------------------------------------------------ emails and time limits */

/** Runs every 10 minutes: sends due emails, and extends or releases unpaid places. */
function everyTenMinutes() {
  locked_(function () { process_(null); });
}

/** Handles one registration, or all of them when id is null. Call inside the lock. */
function process_(id) {
  var tab = table_(), set = settings_(), now = Date.now();
  tab.rows.forEach(function (r) {
    if (!r.RegID || !r.Email || (id && r.RegID !== id)) return;
    try { step_(tab, r, set, now); }
    catch (err) { console.error(r.RegID + ': ' + (err && err.stack || err)); }   // tried again in 10 minutes
  });
}

function step_(tab, r, set, now) {
  var hold = r['Hold until'] ? new Date(r['Hold until']).getTime() : 0;
  if (r.Payment === 'Slip problem' && !sent_(r, 'problem')) {
    r['Hold until'] = new Date(now + Number(set.hold_days) * 864e5);
    mail_(tab, r, 'problem');
    return;
  }
  if ((r.Payment === 'Pending' || r.Payment === 'Slip problem') && hold && hold < now) {
    var later = extension_(tab, set, hold, now);
    if (later) {
      r['Hold until'] = later;
      save_(tab, r);                               // first the new deadline, so a failed email can never release the place
      mail_(tab, r, 'extended');
      return;
    }
    r.Payment = 'Expired';
    save_(tab, r);
    mail_(tab, r, 'expired');
    return;
  }
  if (CONFIRMED.indexOf(r.Payment) >= 0) { if (!sent_(r, 'confirmed')) mail_(tab, r, 'confirmed'); return; }
  if (r.Payment === 'Slip to check') { if (!sent_(r, 'slip')) mail_(tab, r, 'slip'); return; }
  if (r.Payment === 'Inter-faculty check') { if (!sent_(r, 'kku')) mail_(tab, r, 'kku'); return; }
  if (r.Payment === 'Pending') {
    if (!sent_(r, 'pending')) mail_(tab, r, 'pending');
    else if (!sent_(r, 'reminder') && hold - now < Number(set.remind_days_before) * 864e5) mail_(tab, r, 'reminder');
  }
}

/** While workshop places are left, an unpaid place gets hold_days more instead of being released, but never past the close of registration. Returns the new deadline, or null to release the place. */
function extension_(tab, set, hold, now) {
  if (left_(set, tab.rows, 'WKS') < 1) return null;
  var add = Number(set.hold_days) * 864e5, later = hold + add;
  if (later <= now) later = now + add;
  later = Math.min(later, Math.floor(closesAt_(set).getTime() / 6e4) * 6e4);
  return later > now ? new Date(later) : null;
}

function sent_(r, key) { return (' ' + r['Emails sent'] + ' ').indexOf(' ' + key + ' ') >= 0; }
function forget_(r, keys) {
  r['Emails sent'] = String(r['Emails sent'] || '').split(' ').filter(function (k) { return k && keys.indexOf(k) < 0; }).join(' ');
}

function mail_(tab, r, key) {
  if (MailApp.getRemainingDailyQuota() < 1) throw new Error('Daily email limit reached');
  var m = message_(r, key), opt = { name: SENDER, htmlBody: m.html };
  if (/"cid:qr"/.test(m.html)) opt.inlineImages = { qr: Utilities.newBlob(qrPng_(r.RegID), 'image/png', r.RegID + '.png') };
  MailApp.sendEmail(r.Email, m.subject, m.text, opt);
  forget_(r, [key]);
  r['Emails sent'] = (r['Emails sent'] + ' ' + key).trim();
  save_(tab, r);
}

function message_(r, key) {
  var workshop = r['Ticket type'] === TICKETS.WKS.name;
  var ticket = workshop ? TICKETS.WKS.th : TICKETS.LEC.th;
  var fee = baht_(r.Fee);
  var link = SITE + '/register/pay/?id=' + encodeURIComponent(r.RegID);
  var until = thaiDate_(r['Hold until']);
  var pay = ['ค่าลงทะเบียน ' + fee, 'โอนเข้า ' + ACCOUNT_TH, 'แนบสลิปที่ ' + link];
  var receipt = 'ใบเสร็จรับเงินจะมอบให้ในวันงาน ออกโดยเงินรายได้คณะแพทยศาสตร์ มหาวิทยาลัยขอนแก่น';
  var subject, lines;
  if (key === 'confirmed') {
    subject = 'ยืนยันการลงทะเบียน';
    lines = ['การลงทะเบียนของท่านเรียบร้อยแล้ว', 'ประเภท: ' + ticket];
    if (!workshop) lines.push('วันที่ 12-13 กุมภาพันธ์ 2570',     // free lecture: Zoom only, so no room, map or QR code
      'บรรยาย 08.30-12.00 น.',
      'Lunch symposium 12.00-13.00 น.',
      'ทั้งหมดจัดออนไลน์ผ่าน Zoom Webinar เท่านั้น ไม่มีที่นั่งในห้องบรรยาย', '',
      'รหัสลงทะเบียน ' + r.RegID, 'ลิงก์ Zoom จะส่งให้ทางอีเมล 3-5 วันก่อนงาน');
    else lines.push('วันที่ 12-13 กุมภาพันธ์ 2570',
      'บรรยาย 08.30-12.00 น. เลือกเข้าฟังที่ห้อง Hybrid 1-2 หรือผ่าน Zoom Webinar',
      'Lunch symposium 12.00-13.00 น. ออนไซต์หรือผ่าน Zoom',
      'Workshop 13.00-16.30 น. ที่ห้อง 5AB และ 7AB',
      'สถานที่ ชั้น 1 อาคารเตรียมวิทยาศาสตร์คลินิก (ปรีคลินิก) คณะแพทยศาสตร์ มหาวิทยาลัยขอนแก่น',
      '', 'กรุณาแสดง QR code นี้เมื่อเช็คอินในวันงาน', '[QR]',
      'รหัสลงทะเบียน ' + r.RegID + ' / PIN ' + r.PIN + ' ใช้แทนได้หากเปิด QR code ไม่ได้', '',
      'ลิงก์ Zoom และแผนที่จะส่งให้ทางอีเมล 3-5 วันก่อนงาน');
    if (r.Payment === 'Inter-faculty') lines.push('', 'ค่าลงทะเบียน ' + fee + ' ชำระโดยการตัดโอนระหว่างคณะ ซึ่งคณะทำงานจะดำเนินการแยกต่างหาก ท่านไม่ต้องโอนเงินหรือแนบสลิป');
    if (Number(r.Fee) && r.Payment !== 'Waived') lines.push(receipt);
  } else if (key === 'pending') {
    subject = 'ได้รับการลงทะเบียนแล้ว กรุณาชำระเงินภายใน ' + until;
    lines = ['ได้รับการลงทะเบียนของท่านแล้ว รหัสลงทะเบียน ' + r.RegID, 'ประเภท: ' + ticket, '']
      .concat(pay, ['', 'ระบบสำรองที่นั่งไว้ถึงวันที่ ' + until + ' หากยังไม่ได้รับสลิป ที่นั่งจะเปิดให้ผู้อื่น', receipt]);
  } else if (key === 'kku') {
    subject = 'ได้รับการลงทะเบียนแล้ว รอตรวจสอบข้อมูลใบเสร็จ';
    lines = ['ได้รับการลงทะเบียนของท่านแล้ว รหัสลงทะเบียน ' + r.RegID, 'ประเภท: ' + ticket, '',
      'ท่านเลือกชำระค่าลงทะเบียน ' + fee + ' โดยการตัดโอนระหว่างคณะ ตอนนี้ยังไม่ต้องโอนเงินหรือแนบสลิป และระบบสำรองที่นั่งของท่านไว้แล้ว', '',
      'คณะทำงานจะตรวจสอบข้อมูลใบเสร็จก่อน ใช้เวลาประมาณ 1-2 วัน เมื่อตรวจสอบแล้ว ท่านจะได้รับอีเมลยืนยันพร้อม QR code สำหรับเช็คอิน',
      'หากใบเสร็จออกในนามคณะแพทยศาสตร์หรือโรงพยาบาลศรีนครินทร์ จะตัดโอนไม่ได้ คณะทำงานจะติดต่อกลับเรื่องวิธีชำระเงิน'];
  } else if (key === 'reminder') {
    subject = 'เตือนชำระค่าลงทะเบียนภายใน ' + until;
    lines = ['ยังไม่ได้รับสลิปการโอนเงินสำหรับรหัสลงทะเบียน ' + r.RegID, '']
      .concat(pay, ['', 'ระบบสำรองที่นั่งไว้ถึงวันที่ ' + until]);
  } else if (key === 'extended') {
    subject = 'ขยายเวลาชำระค่าลงทะเบียนถึง ' + until;
    lines = ['ยังไม่ได้รับสลิปการโอนเงินสำหรับรหัสลงทะเบียน ' + r.RegID, 'เนื่องจาก Workshop ยังมีที่นั่งว่าง ระบบจึงขยายเวลาสำรองที่นั่งของท่านถึงวันที่ ' + until, '']
      .concat(pay, ['', 'หาก Workshop เต็มและยังไม่ได้รับสลิปเมื่อครบกำหนด ที่นั่งจะเปิดให้ผู้อื่น']);
  } else if (key === 'slip') {
    subject = 'ได้รับสลิปแล้ว กำลังตรวจสอบ';
    lines = ['ได้รับการลงทะเบียนและสลิปการโอนเงินแล้ว รหัสลงทะเบียน ' + r.RegID, 'ประเภท: ' + ticket, '',
      'การตรวจสอบสลิปอาจใช้เวลาประมาณ 1 สัปดาห์ ระหว่างนี้ที่นั่งของท่านยังสำรองไว้', 'เมื่อตรวจสอบแล้ว ท่านจะได้รับอีเมลยืนยันพร้อม QR code สำหรับเช็คอิน', receipt];
  } else if (key === 'problem') {
    subject = 'กรุณาส่งสลิปการโอนเงินใหม่';
    lines = ['ไม่สามารถยืนยันการชำระเงินจากสลิปของรหัสลงทะเบียน ' + r.RegID + ' ได้', 'กรุณาตรวจสอบรายการโอนและแนบสลิปใหม่', '']
      .concat(pay, ['', 'ระบบสำรองที่นั่งไว้ถึงวันที่ ' + until]);
  } else {
    subject = 'การสำรองที่นั่งหมดเวลาแล้ว';
    lines = ['รหัสลงทะเบียน ' + r.RegID + ' ยังไม่มีการชำระเงินภายในกำหนด ที่นั่งจึงเปิดให้ผู้อื่นแล้ว', '',
      'หากยังต้องการเข้าร่วม ลงทะเบียนใหม่ได้ที่ ' + SITE + '/register/',
      'หากโอนเงินแล้ว กรุณาแนบสลิปที่ ' + link + ' หรือติดต่อผู้จัด'];
  }
  lines = ['เรียน ' + r.Name, ''].concat(lines, ['', 'สอบถาม: ' + CONTACT_TH, EVENT_TH, SITE]);
  return {
    subject: subject + ' | PMS & tDCS 12-13 ก.พ. 2570',
    text: lines.filter(function (l) { return l !== '[QR]'; }).join('\n'),
    html: '<div style="font-family:sans-serif;font-size:16px;line-height:1.6;color:#10292e">' + lines.map(function (l) {
      if (l === '[QR]') return '<img src="cid:qr" alt="QR ' + esc_(r.RegID) + '" width="232" height="232">';
      return esc_(l).replace(/https:\/\/[^\s]+/g, '<a href="$&">$&</a>');
    }).join('<br>') + '</div>'
  };
}

function baht_(n) { return String(n).replace(/\B(?=(\d{3})+$)/g, ',') + ' บาท'; }

/** Runs every Monday morning: one email listing the slips that wait to be checked. */
function everyMonday() {
  var set = settings_(), rows = table_().rows;
  var wait = rows.filter(function (r) { return r.Payment === 'Slip to check'; });
  if (!wait.length) return;
  var link = function (url, name) { return '<a href="' + esc_(url) + '">' + name + '</a>'; };
  var sheet = SpreadsheetApp.openById(prop_('SHEET_ID')).getUrl();
  var body = function (html) {     // named links in the HTML version: mail apps other than Gmail show a bare address as a long google.com/url one
    var t = html ? esc_ : String;
    return [
      'สลิปค่าลงทะเบียน Workshop รอตรวจสอบ ' + wait.length + ' รายการ', 'บัญชี: ' + ACCOUNT_TH, '',
      wait.map(function (r, i) {
        return t((i + 1) + '. ' + r.RegID + ' ' + r.Name + ' ' + baht_(r.Fee) + (r['Slip check'] ? ' (ไฟล์สลิปซ้ำกับ ' + String(r['Slip check']).slice(13) + ')' : '')) +
          '\n' + (html ? link(r.Slip, 'เปิดสลิป ' + esc_(r.RegID)) : r.Slip);
      }).join('\n\n'), '',
      'บันทึกผลในตาราง แท็บ Participants ช่อง Payment',
      '- Paid: ยอดเงินถูกต้อง ระบบจะส่งอีเมลยืนยันพร้อม QR code ให้ผู้ลงทะเบียน',
      '- Slip problem: สลิปไม่ถูกต้อง ระบบจะขอสลิปใหม่จากผู้ลงทะเบียน',
      html ? link(sheet, 'เปิดตารางลงทะเบียน') : sheet, '',
      'อีเมลนี้ส่งอัตโนมัติทุกวันจันทร์ เฉพาะเมื่อมีสลิปรอตรวจ'
    ].join('\n');
  };
  MailApp.sendEmail(String(set.digest_to || Session.getEffectiveUser().getEmail()),
    'สลิปค่าลงทะเบียนรอตรวจสอบ ' + wait.length + ' รายการ | PMS & tDCS', body(false), {
      name: SENDER,
      htmlBody: '<div style="font-family:sans-serif;font-size:16px;line-height:1.6;color:#10292e">' + body(true).replace(/\n/g, '<br>') + '</div>'
    });
}

/* ------------------------------------------------------------ the Sheet */

function table_() {
  var sheet = SpreadsheetApp.openById(prop_('SHEET_ID')).getSheetByName('Participants');
  var v = sheet.getDataRange().getValues(), head = v[0].map(String);
  COLS.forEach(function (c) { if (head.indexOf(c) < 0) throw new Error('Column missing: ' + c); });
  return { sheet: sheet, head: head, rows: v.slice(1).map(function (x, i) {
    var r = { _row: i + 2, _was: {} };
    head.forEach(function (h, j) { r[h] = r._was[h] = x[j]; });
    return r;
  }) };
}

/** Writes back only the cells this script changed, so a Payment set by staff in the meantime is not undone. */
function save_(tab, r) {
  ['Payment', 'Hold until', 'Slip', 'Slip uploaded at', 'Slip check', 'Slip fingerprint', 'Emails sent'].forEach(function (c) {
    if (r[c] === r._was[c]) return;
    r._was[c] = r[c];
    tab.sheet.getRange(r._row, tab.head.indexOf(c) + 1, 1, 1).setValues([[cell_(r[c])]]);
  });
}

/** Text goes in with a leading apostrophe: keeps 081... intact and stops typed-in formulas running. */
function cell_(v) { return v == null ? '' : typeof v === 'string' && v ? "'" + v : v; }

function settings_() {
  var out = {};
  SETTINGS.forEach(function (s) { out[s[0]] = s[1]; });
  SpreadsheetApp.openById(prop_('SHEET_ID')).getSheetByName('Settings').getDataRange().getValues()
    .slice(1).forEach(function (r) { if (r[0]) out[r[0]] = r[1]; });
  return out;
}

function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }

function locked_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) throw fail_('busy');
  try { return fn(); } finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}

function sameEmail_(a, b) { return String(a).trim().toLowerCase() === String(b).trim().toLowerCase(); }

function newId_(rows) {
  var abc = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ', id;      // no 0/O or 1/I
  do { id = 'TDCS-'; for (var i = 0; i < 5; i++) id += abc.charAt(Math.floor(Math.random() * abc.length)); }
  while (rows.some(function (r) { return r.RegID === id; }));
  return id;
}

function newPin_(rows) {
  var pin;
  do { pin = String(100000 + Math.floor(Math.random() * 900000)); }
  while (rows.some(function (r) { return String(r.PIN) === pin; }));
  return pin;
}

function thaiDate_(d) {
  if (!d) return '';
  var m = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  var p = Utilities.formatDate(new Date(d), TZ, 'yyyy-M-d-HH.mm').split('-');
  return p[2] + ' ' + m[p[1] - 1] + ' ' + (Number(p[0]) + 543) + ' เวลา ' + p[3] + ' น.';
}

function esc_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Run once from the editor. Safe to run again: it only creates what is missing. */
function setup() {
  var props = PropertiesService.getScriptProperties();
  if (!prop_('SHEET_ID')) {
    var folder = DriveApp.createFolder('PMS tDCS 2027 Registration');
    var slips = folder.createFolder('Payment slips (private)');
    var ss = SpreadsheetApp.create('PMS tDCS 2027 Registration');
    ss.setSpreadsheetTimeZone(TZ);
    DriveApp.getFileById(ss.getId()).moveTo(folder);
    var sh = ss.getSheets()[0].setName('Participants');
    sh.getRange(1, 1, 1, COLS.length).setValues([COLS]).setFontWeight('bold').setBackground('#0b4f5c').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    sh.getRange(2, COLS.indexOf('Payment') + 1, sh.getMaxRows() - 1, 1)
      .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(PAY, true).setAllowInvalid(false).build());
    ['Registered at', 'Hold until', 'Slip uploaded at', 'Privacy accepted at'].forEach(function (c) {
      sh.getRange(2, COLS.indexOf(c) + 1, sh.getMaxRows() - 1, 1).setNumberFormat('yyyy-mm-dd hh:mm');
    });
    var st = ss.insertSheet('Settings');
    st.getRange(1, 1, 1, 3).setValues([['Setting', 'Value', 'What it does']]).setFontWeight('bold');
    st.getRange(2, 2, SETTINGS.length, 1).setNumberFormat('@');
    st.getRange(2, 1, SETTINGS.length, 3).setValues(SETTINGS.map(function (s) { return [s[0], String(s[1]), s[2]]; }));
    st.setFrozenRows(1);
    props.setProperties({ SHEET_ID: ss.getId(), SLIP_FOLDER_ID: slips.getId() });
  }
  var settingsTab = SpreadsheetApp.openById(prop_('SHEET_ID')).getSheetByName('Settings');
  var known = settingsTab.getDataRange().getValues().map(function (r) { return r[0]; });
  SETTINGS.forEach(function (s) { if (known.indexOf(s[0]) < 0) settingsTab.appendRow([s[0], String(s[1]), s[2]]); });
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('everyTenMinutes').timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger('everyMonday').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(8).create();
  console.log('Ready: ' + SpreadsheetApp.openById(prop_('SHEET_ID')).getUrl());
}

/* ------------------------------------------------------------ QR code
 * Version 1, level Q, alphanumeric (up to 16 characters: the RegID only), as a PNG.
 * Made here so participant IDs are never sent to an outside QR service. */

function qrMatrix_(text) {
  var abc = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:', bits = '';
  if (text.length > 16) throw new Error('Too long for this QR size');
  function put(v, n) { for (var i = n - 1; i >= 0; i--) bits += (v >> i) & 1; }
  put(2, 4); put(text.length, 9);
  for (var i = 0; i < text.length; i += 2) {
    var a = abc.indexOf(text[i]);
    if (i + 1 < text.length) put(a * 45 + abc.indexOf(text[i + 1]), 11); else put(a, 6);
  }
  bits += '0000'.slice(0, 104 - bits.length);
  while (bits.length % 8) bits += '0';
  var data = bits.match(/.{8}/g).map(function (b) { return parseInt(b, 2); });
  for (var pad = 0xEC; data.length < 13; pad ^= 0xFD) data.push(pad);

  // Reed-Solomon, 13 error correction bytes
  var exp = [], log = [], x = 1;
  for (i = 0; i < 255; i++) { exp[i] = x; log[x] = i; x <<= 1; if (x & 256) x ^= 285; }
  function mul(p, q) { return p && q ? exp[(log[p] + log[q]) % 255] : 0; }
  var gen = [1];
  for (i = 0; i < 13; i++) {
    var next = gen.concat(0);
    gen.forEach(function (g, j) { next[j + 1] ^= mul(g, exp[i]); });
    gen = next;
  }
  var rem = data.concat([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  for (i = 0; i < 13; i++) {
    var lead = rem[i];
    gen.forEach(function (g, j) { rem[i + j] ^= mul(g, lead); });
  }
  var all = data.concat(rem.slice(13)), n = 21, m = [], r, c;
  for (r = 0; r < n; r++) { m.push([]); for (c = 0; c < n; c++) m[r].push(null); }

  function finder(R, C) {
    for (var y = -1; y < 8; y++) for (var z = -1; z < 8; z++) {
      if (R + y < 0 || C + z < 0 || R + y >= n || C + z >= n) continue;
      var d = Math.max(Math.abs(y - 3), Math.abs(z - 3));
      m[R + y][C + z] = d === 3 || d <= 1 ? 1 : 0;
    }
  }
  finder(0, 0); finder(0, 14); finder(14, 0);
  for (i = 8; i < 13; i++) m[6][i] = m[i][6] = (i + 1) % 2;
  m[13][8] = 1;

  var fmt = 3 << 3, f = fmt << 10;                       // level Q, mask 0
  for (i = 14; i >= 10; i--) if (f >> i & 1) f ^= 0x537 << (i - 10);
  f = (fmt << 10 | f) ^ 0x5412;
  for (i = 0; i < 15; i++) {
    var b = f >> i & 1;
    if (i < 6) m[i][8] = b; else if (i < 8) m[i + 1][8] = b; else m[n - 15 + i][8] = b;
    if (i < 8) m[8][n - 1 - i] = b; else if (i < 9) m[8][7] = b; else m[8][14 - i] = b;
  }

  var k = 0;
  for (var right = n - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (var v = 0; v < n; v++) for (var h = 0; h < 2; h++) {
      r = up ? n - 1 - v : v; c = right - h;
      if (m[r][c] !== null) continue;
      var bit = all[k >> 3] >> (7 - (k & 7)) & 1; k++;
      m[r][c] = bit ^ ((r + c) % 2 === 0 ? 1 : 0);
    }
  }
  return m;
}

/** Black and white PNG, 8 pixels per module with the required white border. Returns signed bytes. */
function qrPng_(text) {
  var m = qrMatrix_(text), px = 8, size = (21 + 8) * px, raw = [];
  for (var y = 0; y < size; y++) {
    raw.push(0);
    for (var x = 0; x < size; x += 8) {
      var R = Math.floor(y / px) - 4, C = x / px - 4;
      raw.push(m[R] && m[R][C] ? 0 : 255);
    }
  }
  function be(v) { return [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255]; }
  function crc(b) {
    var c = -1;
    b.forEach(function (v) { c ^= v; for (var k = 0; k < 8; k++) c = c & 1 ? c >>> 1 ^ 0xEDB88320 : c >>> 1; });
    return be(~c);
  }
  function chunk(type, body) {
    var t = type.split('').map(function (s) { return s.charCodeAt(0); }).concat(body);
    return be(body.length).concat(t, crc(t));
  }
  var s1 = 1, s2 = 0;
  raw.forEach(function (v) { s1 = (s1 + v) % 65521; s2 = (s2 + s1) % 65521; });
  var len = raw.length;
  var z = [0x78, 1, 1, len & 255, len >> 8, ~len & 255, ~len >> 8 & 255].concat(raw, [s2 >> 8, s2 & 255, s1 >> 8, s1 & 255]);
  return [137, 80, 78, 71, 13, 10, 26, 10]
    .concat(chunk('IHDR', be(size).concat(be(size), [1, 0, 0, 0, 0])), chunk('IDAT', z), chunk('IEND', []))
    .map(function (v) { return v > 127 ? v - 256 : v; });
}
