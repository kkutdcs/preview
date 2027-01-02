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
 * Another event: change LAST_DAY, then run setup() again. It keeps folder and key.
 */

var LAST_DAY = '2027-02-27';             // photos can be downloaded until the end of this day, Thai time
var MAX_BYTES = 4 * 1024 * 1024;         // one photo
var MAX_PHOTOS = 4;                      // photos per guest
var MAX_FILES = 4000;                    // stops a runaway booth from filling the Drive
var ID = /^[A-HJ-NP-Z2-9]{16}$/;         // 16 characters, no 0 O 1 I

function setup() {
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('FOLDER_ID')) p.setProperty('FOLDER_ID', DriveApp.createFolder('Photo booth (private)').getId());
  if (!p.getProperty('BOOTH_KEY')) p.setProperty('BOOTH_KEY', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'cleanup') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('cleanup').timeBased().everyDays(1).atHour(3).inTimezone('Asia/Bangkok').create();
  console.log('Booth key: ' + p.getProperty('BOOTH_KEY'));
}

function doGet() { return json_(function () { return { open: !over_() }; }); }

function doPost(e) {
  return json_(function () {
    var b = JSON.parse(e.postData.contents);
    if (b.action === 'save') return save_(b);
    if (b.action === 'get') return get_(b);
    if (b.action === 'remove') return remove_(b);
    throw fail_('bad_request');
  });
}

/** One photo. Sending the same one again is harmless, so the iPad can retry after a lost connection. */
function save_(b) {
  if (!b.key || b.key !== prop_('BOOTH_KEY')) throw fail_('no_access');
  if (over_()) throw fail_('closed');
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
    f.createFile(Utilities.newBlob(bytes, 'image/jpeg', name));
    p.setProperty('COUNT', String(count + 1));
  } finally { lock.releaseLock(); }
  return { saved: n };
}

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
