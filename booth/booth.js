/* Photo booth: consent, camera, countdown, slip, QR code, printing, and an upload queue that survives a lost connection. */
(async () => {
  const EV = await BoothEvent, HERE = location.pathname.replace(/[^/]*$/, '');      // settings are kept per booth page, so two events never mix
  const $ = i => document.getElementById(i), wait = ms => new Promise(r => setTimeout(r, ms));
  const store = { get(k) { try { return localStorage.getItem(HERE + k); } catch (e) { return null; } }, set(k, v) { try { v === null ? localStorage.removeItem(HERE + k) : localStorage.setItem(HERE + k, v); } catch (e) {} } };
  const IDLE = 90000;
  let tpl, key, shots = [], busy = false, idle = 0, current = '', live = false, agreed = '', printing = false;
  let P = { kind: 'none', host: '', device: 'local_printer', paper: '', cut: true, auto: true, copies: 1, pin: '' };
  try { P = { ...P, ...JSON.parse(store.get('printer') || '{}') }; } catch (e) {}
  const post = async b => (await fetch(EV.api, { method: 'POST', body: JSON.stringify({ key, ...b }) })).json();

  // The booth key arrives once in the private link, is kept on this iPad, and is taken out of the address bar.
  const h = location.hash.slice(1);
  if (/^[0-9a-f]{64}$/.test(h)) { store.set('booth-key', h); }
  if (h) history.replaceState(null, '', location.pathname);
  key = store.get('booth-key') || (/^[0-9a-f]{64}$/.test(h) ? h : '');

  // Practice: on a test booth the whole flow also works without the private link (pictures stay on this device) and without a camera (drawn pictures).
  const practice = !key && EV.test, strip = document.createElement('div'), words = document.createElement('span'), retry = document.createElement('button'); let trouble = '', blocked = false;
  strip.style.cssText = 'margin:0;padding:8px 24px;background:#ffd24a;color:#1d1a10;font-size:15px;text-align:center'; retry.textContent = 'Try the camera again'; retry.style.cssText = 'margin-left:12px;padding:6px 14px;min-height:0;font-size:15px;background:#1d1a10;color:#fff'; strip.append(words, retry); strip.hidden = true; document.querySelector('header').after(strip);
  const tell = () => { words.textContent = [practice && 'Practice mode. Pictures stay on this device and the QR code opens only here. To save them online, open the private booth link.', trouble].filter(Boolean).join(' '); retry.hidden = !trouble; strip.hidden = !words.textContent; };

  const view = v => { ['home', 'result', 'staff'].forEach(i => { $(i).hidden = i !== v; }); clearTimeout(idle); if (v === 'result') idle = setTimeout(reset, IDLE); };
  const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b & 31]).join('');
  const count = () => +tpl.layout;

  /* ---------- upload queue (IndexedDB, so photos wait here if the internet drops) ---------- */
  const db = new Promise((ok, no) => { const r = indexedDB.open('booth:' + HERE, 1); r.onupgradeneeded = () => r.result.createObjectStore('q', { keyPath: 'k' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const tx = async (mode, fn) => { const t = (await db).transaction('q', mode), r = fn(t.objectStore('q')); return new Promise((ok, no) => { t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); }); };
  const put = o => tx('readwrite', s => s.put(o)), del = k => tx('readwrite', s => s.delete(k)), keys = () => tx('readonly', s => s.getAllKeys()), one = k => tx('readonly', s => s.get(k));
  let pumping = false, again = false, problem = '';
  async function pump() {
    if (pumping) { again = true; return; }
    pumping = true;
    try {
      do {
        again = false;
        for (const k of await keys()) {
          const o = await one(k); if (!o) continue;
          let r; try { r = await post({ action: 'save', id: o.id, n: o.n, of: o.of, data: o.data, consent: o.consent }); } catch (e) { problem = 'network'; break; }
          if (r.ok) { problem = ''; await del(k); } else if (['bad_photo', 'bad_request', 'closed', 'no_consent'].includes(r.error)) { problem = r.error; await del(k); } else { problem = r.error; break; }
          await status();
        }
      } while (again);
    } catch (e) { problem = 'storage'; }
    pumping = false; await status();
  }
  async function status() {
    let all = []; try { all = await keys(); } catch (e) {}
    $('queue').textContent = all.length ? `รอส่ง ${all.length} รูป` : '';
    if (!current) return;
    const left = all.filter(k => k.startsWith(current)).length;
    $('sent').textContent = left ? (problem ? 'ส่งรูปยังไม่สำเร็จ ระบบจะลองใหม่เอง' : 'กำลังส่งรูป') : problem === 'closed' ? 'หมดเวลาดาวน์โหลดแล้ว' : ['bad_photo', 'bad_request', 'no_consent'].includes(problem) ? 'เก็บรูปไม่สำเร็จ กรุณาถ่ายใหม่' : 'ดาวน์โหลดได้แล้ว';
  }
  if (!practice) { setInterval(pump, 15000); addEventListener('online', pump); }

  /* ---------- camera ---------- */
  async function camera() {
    const v = $('vid'), t = v.srcObject && v.srcObject.getVideoTracks()[0];
    if (!t || t.readyState !== 'live') {
      try { v.srcObject = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 1920 }, height: { ideal: 1280 } } }); trouble = ''; blocked = false; }
      catch (e) {
        trouble = { NotAllowedError: 'The camera is blocked. Allow it for this site in the browser, and for the browser in the computer’s privacy settings.', NotReadableError: 'The camera is in use by another app. Close that app.', NotFoundError: 'No camera was found.' }[e.name] || `The camera did not start (${e.name}).`;
        if (EV.test) { trouble += ' Drawn pictures are used for now.'; v.srcObject = drawn(); } else blocked = true;
      }
      tell();
    }
    $('go').disabled = !agreed || blocked; if (!blocked) await v.play();
  }
  function drawn() {                                  // a moving drawn face in place of the camera
    const c = document.createElement('canvas'), x = c.getContext('2d'); c.width = 1200; c.height = 800;
    const paint = () => { const a = Date.now() / 900, X = 600 + Math.sin(a) * 90, Y = 400, oval = (px, py, w, h, f) => { x.fillStyle = f; x.beginPath(); x.ellipse(px, py, w, h, 0, 0, 7); x.fill(); };
      const g = x.createLinearGradient(0, 0, 1200, 800); g.addColorStop(0, '#9fc7c4'); g.addColorStop(1, '#e9dcc0'); x.fillStyle = g; x.fillRect(0, 0, 1200, 800);
      oval(X, 900, 330, 260, '#35618a'); oval(X, Y - 40, 190, 230, '#3a2a22'); oval(X, Y, 165, 210, '#d9ad8c'); oval(X - 60, Y - 30, 15, 20, '#241a16'); oval(X + 60, Y - 30, 15, 20, '#241a16');
      x.strokeStyle = '#8c3b32'; x.lineWidth = 12; x.beginPath(); x.arc(X, Y + 50, 65, .3, 2.84); x.stroke(); };
    paint(); const s = c.captureStream(10), t = setInterval(() => s.getVideoTracks()[0].readyState === 'live' ? paint() : clearInterval(t), 100); return s;
  }
  function snap() {                                   // what the screen shows, 3:2, not mirrored
    const v = $('vid'), W = v.videoWidth, H = v.videoHeight, w = Math.min(W, H * 1.5), hh = w / 1.5, k = Math.min(1, 1600 / w);
    const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(hh * k);
    c.getContext('2d').drawImage(v, (W - w) / 2, (H - hh) / 2, w, hh, 0, 0, c.width, c.height); return c;
  }
  async function home() {
    current = ''; shots = []; agreed = ''; $('agree').checked = false; $('go').disabled = true; if ($('policy').open) $('policy').close(); view('home'); $('intro').hidden = false; $('count').textContent = $('nth').textContent = '';
    try { await camera(); } catch (e) {}
  }
  const reset = () => { if (!busy) home(); };
  async function shoot() {
    if (busy || !agreed) return; busy = true; shots = [];
    try {
      view('home'); await camera(); if (blocked) throw 0; $('intro').hidden = true;
      for (let i = 0; i < count(); i++) {
        $('nth').textContent = `รูปที่ ${i + 1} จาก ${count()}`;
        for (let n = 3; n; n--) { $('count').textContent = n; await wait(900); }
        $('count').textContent = ''; shots.push(snap()); $('flash').className = 'on'; await wait(160); $('flash').className = ''; await wait(500);
      }
      current = ''; const id = newId(); $('slipbox').dataset.id = id; draw(EV.photoPage + '#' + id);
      $('ask').hidden = false; $('got').hidden = true; view('result');
    } catch (e) { busy = false; return home(); }
    busy = false;
  }
  function draw(link) { const c = BoothSlip.make(tpl, shots, link); $('slipbox').textContent = ''; $('slipbox').append(c); $('slipbox').scrollTop = 0; }

  // What the guest downloads: the finished slip in black and white and in colour, with a white edge. Both leave out
  // the download QR, so a shared picture does not carry the link that can open or delete it.
  function keepsake(colour) {
    const s = colour ? BoothSlip.colour(tpl, shots) : BoothSlip.make(tpl, shots, ''), f = Math.max(1, Math.round(1152 / s.width)), m = 48, c = document.createElement('canvas'), x = c.getContext('2d');
    c.width = s.width * f + m * 2; c.height = s.height * f + m * 2; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.imageSmoothingEnabled = false; x.drawImage(s, m, m, s.width * f, s.height * f); return c;
  }

  async function use() {
    if (busy) return; busy = true; clearTimeout(idle);
    const id = $('slipbox').dataset.id, q = qrcode(0, 'M'); q.addData(EV.photoPage + '#' + id); q.make();
    const n = q.getModuleCount(), m = 8, c = $('qr'), x = c.getContext('2d'); c.width = c.height = (n + 8) * m; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect((k + 4) * m, (r + 4) * m, m, m);
    try {
      const kept = [];
      for (let n = 1; n <= 2; n++) {
        const pic = keepsake(n === 2); let data; for (let q = .9; q > .4; q -= .15) { data = pic.toDataURL('image/jpeg', q).split(',')[1]; if (data.length < 4e6) break; }   // the script takes up to 4 MB
        if (practice) kept.push({ n, data }); else await put({ k: `${id}-${n}`, id, n, of: 2, data, consent: agreed });
      }
      problem = ''; current = id; $('ask').hidden = true; $('got').hidden = false; $('open').href = EV.photoPage + '#' + id;
      if (practice) { current = ''; await caches.delete('booth-practice'); await (await caches.open('booth-practice')).put(EV.practice + id, new Response(JSON.stringify({ ok: true, of: 2, photos: kept }))); $('sent').textContent = 'เก็บรูปไว้ในเครื่องนี้เท่านั้น'; } else { await status(); pump(); }
      $('print').hidden = P.kind === 'none'; $('pstat').textContent = ''; if (P.kind !== 'none' && P.auto) print();
    } catch (e) { current = ''; staff('This device could not keep the photos. Turn off Private Browsing or free some space.'); }
    busy = false; if (!$('result').hidden) idle = setTimeout(reset, IDLE);
  }

  /* ---------- printer ---------- */
  async function print() {
    if (printing) return; printing = true; $('print').disabled = true; $('pstat').textContent = 'กำลังพิมพ์สลิป'; clearTimeout(idle);
    try { await BoothPrint.send($('slipbox').querySelector('canvas'), P, post); $('pstat').textContent = P.kind === 'station' ? 'ส่งสลิปไปที่เครื่องพิมพ์แล้ว' : P.kind === 'window' ? '' : 'พิมพ์แล้ว รับสลิปได้เลย'; store.set('printer-error', null); }
    catch (e) { $('pstat').textContent = 'พิมพ์ไม่สำเร็จ กรุณาแจ้งเจ้าหน้าที่ รูปยังดาวน์โหลดได้ด้วย QR code'; store.set('printer-error', new Date().toLocaleTimeString('en-GB') + ' ' + e.message); }
    printing = false; $('print').disabled = false; if (!$('result').hidden) { clearTimeout(idle); idle = setTimeout(reset, IDLE); }
  }
  const sized = t => P.paper && t ? { ...t, paper: P.paper } : t;      // the paper width of the printer wins over the template's
  function sample() {                                  // a test slip: greys, a fine pattern and a face-sized circle
    const list = [0, 1, 2, 3].map(i => { const c = document.createElement('canvas'), x = c.getContext('2d'); c.width = 900; c.height = 600; const g = x.createLinearGradient(0, 0, 900, 0); g.addColorStop(0, '#111'); g.addColorStop(1, '#eee'); x.fillStyle = g; x.fillRect(0, 0, 900, 600); x.fillStyle = '#c9a184'; x.beginPath(); x.ellipse(450, 290, 150, 190, 0, 0, 7); x.fill(); x.fillStyle = '#fff'; x.font = '700 90px sans-serif'; x.textAlign = 'center'; x.fillText('TEST ' + (i + 1), 450, 570); return c; });
    return BoothSlip.make(tpl, list, EV.photoPage);
  }
  function form() {
    const k = document.querySelector('#kinds input:checked')?.value || 'none';
    $('net').hidden = !['epson', 'star'].includes(k); $('dev').hidden = k !== 'epson'; $('pc').hidden = k !== 'station'; $('how').hidden = k === 'none'; $('air').hidden = k !== 'window'; $('cutrow').hidden = !['epson', 'star'].includes(k);
  }
  function fill() {
    document.querySelector(`#kinds input[value="${P.kind}"]`).checked = true; $('host').value = P.host; $('device').value = P.device; $('paper').value = P.paper; $('cut').checked = P.cut; $('auto').checked = P.auto; $('copies').value = P.copies; $('pin').value = P.pin;
    $('station').value = new URL('station.html', location.href).href.split('#')[0] + '#' + key; $('lasterr').textContent = store.get('printer-error') ? 'Last printing problem, ' + store.get('printer-error') : ''; form();
  }
  async function save() {
    const was = P.paper; P = { kind: document.querySelector('#kinds input:checked').value, host: $('host').value.trim(), device: $('device').value.trim() || 'local_printer', paper: $('paper').value, cut: $('cut').checked, auto: $('auto').checked, copies: Math.min(5, Math.max(1, +$('copies').value || 1)), pin: /^\d{4,8}$/.test($('pin').value.trim()) ? $('pin').value.trim() : '' };
    store.set('printer', JSON.stringify(P)); if (was !== P.paper) tpl = sized(await pick());
  }

  /* ---------- staff ---------- */
  function staff(t) { $('why').textContent = t || ''; $('why').hidden = !t; if (live) fill(); $('panel').hidden = !live; view('staff'); $('staff').scrollTop = 0; }
  const note = t => { $('result2').textContent = t; };
  const good = t => t && t.v === 1 && ['1', '3', '4'].includes(t.layout) && Array.isArray(t.hosts) && Array.isArray(t.sponsors) && [...t.hosts, ...t.sponsors].every(l => l && /^data:image\//.test(l.src));
  $('gear').onclick = () => { if (busy || !$('staff').hidden) return; if (P.pin) { $('pinbox').value = ''; $('lock').showModal(); } else staff(''); };
  $('unlock').onsubmit = e => { e.preventDefault(); if ($('pinbox').value === P.pin) { $('lock').close(); staff(''); } else { $('pinbox').value = ''; $('pinbox').placeholder = 'Wrong PIN'; } };
  $('nolock').onclick = () => $('lock').close();
  $('back').onclick = async () => { if (!live) return; await save(); home(); };
  $('kinds').onchange = form;
  $('test').onclick = async () => { await save(); if (P.kind === 'none') return note('Choose a printer first.'); note('Sending a test slip.'); $('test').disabled = true;
    try { await BoothPrint.send(sample(), { ...P, copies: 1 }, post); note(P.kind === 'station' ? 'Sent. The print station prints it within a few seconds.' : P.kind === 'window' ? 'The print window was opened.' : 'The printer accepted the test slip. Check the faces, the Thai text, and scan the QR code.'); } catch (e) { note(e.message); } $('test').disabled = false; };
  $('check').onclick = async () => { if (practice) return note('Practice mode has no photo storage. Open the private booth link to connect it.'); note('Checking the photo storage.');
    try { const a = await (await fetch(EV.api)).json(), b = await post({ action: 'check' }); note(!a.ok ? 'The storage script has an error.' : a.lastDay !== EV.lastDay ? `The last day is ${a.lastDay} in the storage script but ${EV.lastDay} in event.json. Make them the same.` : !a.open ? 'The storage script is closed, because the last day has passed.' : !b.ok ? 'The booth key is wrong. Open the private booth link again.' : `Photo storage works. ${b.count} pictures saved so far. Last day ${EV.lastDay}.`); } catch (e) { note('No internet, or the storage address in event.json is wrong.'); } };
  $('copy').onclick = async () => { try { await navigator.clipboard.writeText($('station').value); note('Link copied.'); } catch (e) { $('station').select(); } };
  $('agree').onchange = () => { agreed = $('agree').checked ? `${new Date().toISOString()} notice ${EV.consentVersion}` : ''; $('go').disabled = !agreed || blocked; };
  $('terms').onclick = e => { if (!e.target.closest('a')) return; e.preventDefault(); if ($('pframe').src !== EV.privacyPage) $('pframe').src = EV.privacyPage; $('policy').showModal(); };
  $('pclose').onclick = () => $('policy').close();
  $('print').onclick = print;
  $('tpl').onchange = async e => { try { const t = JSON.parse(await e.target.files[0].text()); if (!good(t)) throw 0; t.qrkind = 'photo'; await BoothSlip.ready(t); store.set('booth-template', JSON.stringify(t)); tpl = sized(t); staff('The new slip is in use.'); } catch (_) { staff('That file is not a slip template. Use Save template on the design page.'); } e.target.value = ''; };
  $('std').onclick = async () => { store.set('booth-template', null); tpl = sized(await standard()); staff('The event’s own slip is in use.'); };
  const standard = async () => { const t = await (await fetch(EV.template, { cache: 'no-cache' })).json(); await BoothSlip.ready(t); return t; };
  const pick = async () => { let t = null; try { t = JSON.parse(store.get('booth-template')); } catch (e) {} if (good(t)) { await BoothSlip.ready(t); return t; } return standard(); };
  retry.onclick = async () => { if (busy) return; const v = $('vid'); if (v.srcObject) v.srcObject.getTracks().forEach(t => t.stop()); v.srcObject = null; retry.disabled = true; try { await camera(); } catch (e) {} retry.disabled = false; };
  $('go').onclick = shoot; $('redo').onclick = shoot; $('use').onclick = use; $('done').onclick = reset;

  BoothSlip.colours(EV.colours); document.title = $('name').textContent = EV.name;
  for (const k of ['background', 'button']) document.documentElement.style.setProperty('--' + k, EV.colours[k]);
  $('kinds').innerHTML = Object.entries(BoothPrint.KINDS).map(([k, t]) => `<label><input type="radio" name="kind" value="${k}"><span>${t}</span></label>`).join('');
  { const [a, b, c] = EV.consent.replace('{lastDay}', EV.lastDayText).split(/[[\]]/), l = document.createElement('a'); l.href = EV.privacyPage; l.textContent = b || ''; $('terms').append(a, ...(b ? [l, c] : [])); }
  $('open').hidden = !EV.test;
  (async () => {
    if (!EV.api || !EV.privacyPage) return staff('event.json is not complete. It needs the storage script address (api) and a privacy notice (privacyPage).');
    if (!key && !practice) return staff('Open the private booth link once on this device. It carries the key that lets the booth send photos.');
    try { tpl = sized(await pick()); } catch (e) { return staff('The slip design did not load. Check the internet and reload the page.'); }
    live = true; tell(); if (!practice) pump(); home();
  })();
})();
