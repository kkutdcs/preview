/**
 * Photo booth storage (standalone Google Apps Script web app).
 *
 * The booth iPad sends each guest's photos here. They are kept in a private Drive
 * folder, and the download page shows them only to someone who has the code from
 * the QR on the slip. The folder itself is never shared.
 *
 * First use: run setup() once and copy the booth key from the log into the booth
 * iPad. Then Deploy > New deployment > Web app (Execute as: Me, Access: Anyone).
 *
 * Another event: make a new project with this file and change LAST_DAY, so each event
 * has its own folder and key. LAST_DAY must match lastDay in the booth's event.json.
 */

var LAST_DAY = '2027-02-27';             // photos can be downloaded until the end of this day, Thai time
var MAX_BYTES = 4 * 1024 * 1024;         // one photo
var MAX_PHOTOS = 4;                      // photos per guest
var MAX_FILES = 4000;                    // stops a runaway booth from filling the Drive
var JOB_MINUTES = 15;                    // a slip waiting longer than this for the print station is dropped
var ID = /^[A-HJ-NP-Z2-9]{16}$/;         // 16 characters, no 0 O 1 I

function setup() {
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('FOLDER_ID')) p.setProperty('FOLDER_ID', DriveApp.createFolder('Photo booth (private)').getId());
  if (!p.getProperty('BOOTH_KEY')) p.setProperty('BOOTH_KEY', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'cleanup') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('cleanup').timeBased().everyDays(1).atHour(3).inTimezone('Asia/Bangkok').create();
  console.log('Booth key: ' + p.getProperty('BOOTH_KEY'));
}

function doGet() { return json_(function () { return { open: !over_(), lastDay: LAST_DAY }; }); }

function doPost(e) {
  return json_(function () {
    var b = JSON.parse(e.postData.contents);
    if (b.action === 'save') return save_(b);
    if (b.action === 'get') return get_(b);
    if (b.action === 'remove') return remove_(b);
    if (b.action === 'check') { booth_(b); return { count: Number(prop_('COUNT') || 0) }; }
    if (b.action === 'job') return job_(b);
    if (b.action === 'next') return next_(b);
    if (b.action === 'printed') return printed_(b);
    throw fail_('bad_request');
  });
}

/** One photo. Sending the same one again is harmless, so the iPad can retry after a lost connection. */
function save_(b) {
  booth_(b);
  if (over_()) throw fail_('closed');
  if (!/^\d{4}-\d\d-\d\dT[\d:.]+Z notice [\w.-]{1,40}$/.test(String(b.consent))) throw fail_('no_consent');
  var n = Number(b.n), of = Number(b.of);
  if (!ID.test(String(b.id)) || !(of >= 1 && of <= MAX_PHOTOS && of % 1 === 0) || !(n >= 1 && n <= of && n % 1 === 0)) throw fail_('bad_request');
  var bytes;
  try { bytes = Utilities.base64Decode(String(b.data)); } catch (err) { throw fail_('bad_photo'); }
  if (bytes.length > MAX_BYTES || (bytes[0] & 255) !== 0xFF || (bytes[1] & 255) !== 0xD8) throw fail_('bad_photo');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw fail_('busy');
  try {
    var name = b.id + '-' + n + 'of' + of + '.jpg', f = folder_();
    if (f.getFilesByName(name).hasNext()) return { saved: n };
    var p = PropertiesService.getScriptProperties(), count = Number(p.getProperty('COUNT') || 0);
    if (count >= MAX_FILES) throw fail_('full');
    f.createFile(Utilities.newBlob(bytes, 'image/jpeg', name)).setDescription('PDPA consent ticked at the booth ' + b.consent);
    p.setProperty('COUNT', String(count + 1));
  } finally { lock.releaseLock(); }
  return { saved: n };
}

/* Print station: a slip waits here until the computer beside the printer has taken it. */
function job_(b) {
  booth_(b);
  if (over_()) throw fail_('closed');
  var bytes;
  try { bytes = Utilities.base64Decode(String(b.data)); } catch (err) { throw fail_('bad_photo'); }
  if (bytes.length > MAX_BYTES || (bytes[0] & 255) !== 0x89 || bytes[1] !== 0x50) throw fail_('bad_photo');
  var file = folder_().createFile(Utilities.newBlob(bytes, 'image/png', 'print-' + Date.now() + '.png'));
  jobs_(function (list) { list.push([file.getId(), Date.now()]); return list; });
  return {};
}

/** The oldest waiting slip. Slips older than 15 minutes are dropped, so nothing old prints the next morning. */
function next_(b) {
  booth_(b);
  var list = JSON.parse(prop_('JOBS') || '[]'), old = list.filter(function (j) { return Date.now() - j[1] > JOB_MINUTES * 60000; });
  old.forEach(function (j) { drop_(j[0]); });
  var job = list[old.length];
  return job ? { job: job[0], data: Utilities.base64Encode(DriveApp.getFileById(job[0]).getBlob().getBytes()) } : { job: '' };
}

function printed_(b) { booth_(b); drop_(String(b.job)); return {}; }

/** Only files on the waiting list can be dropped. */
function drop_(id) {
  var found = false;
  jobs_(function (list) { return list.filter(function (j) { if (j[0] === id) found = true; return j[0] !== id; }); });
  if (found) DriveApp.getFileById(id).setTrashed(true);
}

function jobs_(change) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw fail_('busy');
  try {
    var list = change(JSON.parse(prop_('JOBS') || '[]')).slice(-50);
    PropertiesService.getScriptProperties().setProperty('JOBS', JSON.stringify(list));
  } finally { lock.releaseLock(); }
}

function booth_(b) { if (!b.key || b.key !== prop_('BOOTH_KEY')) throw fail_('no_access'); }

/** Photos for one code. "of" says how many to expect, so the page can wait for a late upload. */
function get_(b) {
  if (over_()) throw fail_('closed');
  var files = files_(b.id);
  if (!files.length) throw fail_('not_found');
  return { of: files[0].of, photos: files.map(function (x) { return { n: x.n, data: Utilities.base64Encode(x.file.getBlob().getBytes()) }; }) };
}

function remove_(b) {
  var files = files_(b.id);
  files.forEach(function (x) { x.file.setTrashed(true); });
  return { removed: files.length };
}

function files_(id) {
  if (!ID.test(String(id))) throw fail_('not_found');
  var f = folder_(), out = [];
  for (var of = 1; of <= MAX_PHOTOS; of++) for (var n = 1; n <= of; n++) {
    var it = f.getFilesByName(id + '-' + n + 'of' + of + '.jpg');
    if (it.hasNext()) out.push({ n: n, of: of, file: it.next() });
  }
  return out;
}

/** Runs every night. After the last day every photo goes to the Drive bin, which Google empties after 30 days. */
function cleanup() {
  if (!over_()) return;
  var it = folder_().getFiles(), stop = Date.now() + 5 * 60 * 1000;
  while (it.hasNext() && Date.now() < stop) it.next().setTrashed(true);
  if (!it.hasNext()) PropertiesService.getScriptProperties().deleteProperty('COUNT');
}

function over_() { return new Date() > new Date(LAST_DAY + 'T23:59:59+07:00'); }
function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }
function folder_() { return DriveApp.getFolderById(prop_('FOLDER_ID')); }
function fail_(code) { var e = new Error(code); e.code = code; return e; }
function json_(fn) {
  var out;
  try { out = fn(); out.ok = true; } catch (err) { if (!err.code) console.error(err && err.stack || err); out = { ok: false, error: err.code || 'server' }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
