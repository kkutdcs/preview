/* Photo booth: camera, countdown, slip, QR code, and an upload queue that survives a lost connection. */
(() => {
  const $ = i => document.getElementById(i), wait = ms => new Promise(r => setTimeout(r, ms));
  const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} } };
  const IDLE = 90000;
  let tpl, key, shots = [], busy = false, idle = 0, current = '', live = false;

  // The booth key arrives once in the private link, is kept on this iPad, and is taken out of the address bar.
  const h = location.hash.slice(1);
  if (/^[0-9a-f]{64}$/.test(h)) { store.set('booth-key', h); }
  if (h) history.replaceState(null, '', location.pathname);
  key = store.get('booth-key') || (/^[0-9a-f]{64}$/.test(h) ? h : '');

  const view = v => { ['home', 'result', 'staff'].forEach(i => { $(i).hidden = i !== v; }); clearTimeout(idle); if (v === 'result') idle = setTimeout(reset, IDLE); };
  const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b & 31]).join('');
  const count = () => +tpl.layout;

  /* ---------- upload queue (IndexedDB, so photos wait here if the internet drops) ---------- */
  const db = new Promise((ok, no) => { const r = indexedDB.open('booth', 1); r.onupgradeneeded = () => r.result.createObjectStore('q', { keyPath: 'k' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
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
          let r; try { r = await (await fetch(BOOTH.api, { method: 'POST', body: JSON.stringify({ action: 'save', key, id: o.id, n: o.n, of: o.of, data: o.data }) })).json(); } catch (e) { problem = 'network'; break; }
          if (r.ok) { problem = ''; await del(k); } else if (['bad_photo', 'bad_request', 'closed'].includes(r.error)) { problem = r.error; await del(k); } else { problem = r.error; break; }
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
    $('sent').textContent = left ? (problem ? 'ส่งรูปยังไม่สำเร็จ ระบบจะลองใหม่เอง' : 'กำลังส่งรูป') : problem === 'closed' ? 'หมดเวลาดาวน์โหลดแล้ว' : 'ดาวน์โหลดได้แล้ว';
  }
  setInterval(pump, 15000); addEventListener('online', pump);

  /* ---------- camera ---------- */
  async function camera() {
    const v = $('vid'), t = v.srcObject && v.srcObject.getVideoTracks()[0];
    if (!t || t.readyState !== 'live') v.srcObject = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 1920 }, height: { ideal: 1280 } } });
    await v.play();
  }
  function snap() {                                   // what the screen shows, 3:2, not mirrored
    const v = $('vid'), W = v.videoWidth, H = v.videoHeight, w = Math.min(W, H * 1.5), hh = w / 1.5, k = Math.min(1, 1600 / w);
    const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(hh * k);
    c.getContext('2d').drawImage(v, (W - w) / 2, (H - hh) / 2, w, hh, 0, 0, c.width, c.height); return c;
  }
  async function home() {
    current = ''; shots = []; view('home'); $('intro').hidden = false; $('count').textContent = $('nth').textContent = '';
    try { await camera(); } catch (e) { staff(e.name === 'NotAllowedError' ? 'The camera is blocked. Allow the camera for this site in the browser settings, then press Back to the booth.' : 'No camera was found. Close other apps that use it, then press Back to the booth.'); }
  }
  const reset = () => { if (!busy) home(); };
  async function shoot() {
    if (busy) return; busy = true; shots = [];
    try {
      view('home'); await camera(); $('intro').hidden = true;
      for (let i = 0; i < count(); i++) {
        $('nth').textContent = `รูปที่ ${i + 1} จาก ${count()}`;
        for (let n = 3; n; n--) { $('count').textContent = n; await wait(900); }
        $('count').textContent = ''; shots.push(snap()); $('flash').className = 'on'; await wait(160); $('flash').className = ''; await wait(500);
      }
      current = ''; const id = newId(); $('slipbox').dataset.id = id; draw(BOOTH.photo + '#' + id);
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
    const id = $('slipbox').dataset.id, q = qrcode(0, 'M'); q.addData(BOOTH.photo + '#' + id); q.make();
    const n = q.getModuleCount(), m = 8, c = $('qr'), x = c.getContext('2d'); c.width = c.height = (n + 8) * m; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect((k + 4) * m, (r + 4) * m, m, m);
    try {
      for (let n = 1; n <= 2; n++) {
        const pic = keepsake(n === 2); let data; for (let q = .9; q > .4; q -= .15) { data = pic.toDataURL('image/jpeg', q).split(',')[1]; if (data.length < 4e6) break; }   // the script takes up to 4 MB
        await put({ k: `${id}-${n}`, id, n, of: 2, data });
      }
      problem = ''; current = id; $('ask').hidden = true; $('got').hidden = false; $('open').href = BOOTH.photo + '#' + id; await status(); pump();
    } catch (e) { current = ''; staff('This iPad could not keep the photos. Turn off Private Browsing or free some space.'); }
    busy = false; if (!$('result').hidden) idle = setTimeout(reset, IDLE);
  }

  /* ---------- staff ---------- */
  function staff(t) { $('why').textContent = t || ''; $('why').hidden = !t; view('staff'); }
  const good = t => t && t.v === 1 && ['1', '3', '4'].includes(t.layout) && Array.isArray(t.hosts) && Array.isArray(t.sponsors) && [...t.hosts, ...t.sponsors].every(l => l && /^data:image\//.test(l.src));
  $('gear').onclick = () => { if (!busy) staff(''); };
  $('back').onclick = () => { if (live) home(); };
  $('tpl').onchange = async e => { try { const t = JSON.parse(await e.target.files[0].text()); if (!good(t)) throw 0; t.qrkind = 'photo'; await BoothSlip.ready(t); tpl = t; store.set('booth-template', JSON.stringify(t)); staff('The new slip is in use.'); } catch (_) { staff('That file is not a slip template. Use Save template on the design page.'); } e.target.value = ''; };
  $('std').onclick = async () => { store.set('booth-template', null); tpl = await standard(); staff('The conference slip is in use.'); };
  const standard = async () => { const t = await (await fetch(BOOTH.template)).json(); await BoothSlip.ready(t); return t; };
  $('go').onclick = shoot; $('redo').onclick = shoot; $('use').onclick = use; $('done').onclick = reset;

  (async () => {
    if (!key) return staff('Open the private booth link once on this iPad. It carries the key that lets the booth send photos.');
    let t = null; try { t = JSON.parse(store.get('booth-template')); } catch (e) {}
    try { if (good(t)) { await BoothSlip.ready(t); tpl = t; } else tpl = await standard(); } catch (e) { return staff('The slip design did not load. Check the internet and reload the page.'); }
    live = true; pump(); home();
  })();
})();
