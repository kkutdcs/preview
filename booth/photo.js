/* The guest's download page. Put <div id="photobooth"></div> on any page, then event.js and this file. */
(async () => {
  const el = document.getElementById('photobooth');
  el.innerHTML = `<style>
#photobooth [hidden]{display:none}
#photobooth .shots{display:grid;grid-template-columns:minmax(0,420px);gap:14px;margin:0 0 24px;padding:0;list-style:none}
#photobooth .shots.pair{grid-template-columns:repeat(2,minmax(0,420px))}
#photobooth .shots.many{grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),420px))}
#photobooth .shots img{display:block;width:100%;height:auto;border:1px solid #d5dcdc;margin-top:14px;-webkit-touch-callout:default}
#photobooth button.big{width:100%;min-height:48px;padding:8px;border:0;border-radius:8px;background:var(--pb-button);color:#fff;font-family:inherit;font-size:17px;font-weight:600;line-height:1.4;cursor:pointer}
#photobooth button.auto{width:auto;padding:8px 24px}
#photobooth button.plain{background:none;border:0;padding:12px 0;font:inherit;text-decoration:underline;cursor:pointer;color:inherit}
#photobooth button:focus-visible{outline:3px solid #f2a33a;outline-offset:2px}
</style><p id="msg" role="status">กำลังโหลดรูป</p><button class="big auto" id="again" hidden>ลองอีกครั้ง</button>
<div id="photos" hidden><ul class="shots" id="shots"></ul>
<p>หากปุ่มไม่ทำงาน ให้กดค้างที่รูปแล้วเลือกบันทึก หรือเปิดหน้านี้ใน Safari หรือ Chrome</p>
<p>ดาวน์โหลดได้ถึงวันที่ <span id="last"></span> จากนั้นรูปจะถูกลบ ผู้ที่มี QR code นี้เท่านั้นที่เปิดดูรูปได้</p>
<button class="plain" id="del">ลบรูปของฉัน</button>
<div id="sure" hidden><p>เมื่อลบแล้วจะดาวน์โหลดจากหน้านี้ไม่ได้อีก</p><button class="big auto" id="yes">ลบรูป</button> <button class="plain" id="no">ไม่ลบ</button></div></div>`;
  const $ = i => el.querySelector('#' + i), say = t => { $('msg').textContent = t; $('msg').hidden = !t; };
  let ev; try { ev = await BoothEvent; } catch (e) { return say('โหลดหน้านี้ไม่สำเร็จ กรุณาตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง'); }
  el.style.setProperty('--pb-button', ev.colours.button); $('last').textContent = ev.lastDayText;
  const id = () => decodeURIComponent(location.hash.slice(1)).trim().toUpperCase();
  const call = async b => {
    if (ev.test && window.caches) { const u = ev.practice + b.id, c = await caches.open('booth-practice'), m = await c.match(u); if (m) { if (b.action !== 'remove') return m.json(); await c.delete(u); return { ok: true }; } }
    return online(b);
  };
  const online = async b => (await fetch(ev.api, { method: 'POST', body: JSON.stringify(b) })).json();
  let urls = [], tries = 0, timer = 0;

  function show(list, of) {
    urls.forEach(URL.revokeObjectURL); urls = []; $('shots').textContent = '';
    const pair = of === 2, label = n => pair ? ['แบบขาวดำ', 'แบบสี'][n - 1] : of > 1 ? `รูปที่ ${n}` : 'รูป', tag = n => pair ? ['-bw', '-colour'][n - 1] : of > 1 ? '-' + n : '';
    $('shots').className = 'shots' + (pair ? ' pair' : of > 2 ? ' many' : '');
    list.sort((a, b) => a.n - b.n).forEach(p => {
      const bytes = Uint8Array.from(atob(p.data), c => c.charCodeAt(0));
      const file = new File([bytes], `${ev.fileName}${tag(p.n)}.jpg`, { type: 'image/jpeg' }), url = URL.createObjectURL(file);
      urls.push(url);
      const li = document.createElement('li'), img = new Image(), b = document.createElement('button');
      img.src = url; img.alt = pair ? 'สลิป' + label(p.n) : label(p.n);
      b.className = 'big'; b.textContent = 'บันทึก' + label(p.n);
      b.onclick = async () => {
        if (matchMedia('(pointer:coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
          try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
        }
        const a = document.createElement('a'); a.href = url; a.download = file.name; document.body.append(a); a.click(); a.remove();
      };
      li.append(b, img); $('shots').append(li);
    });
    $('photos').hidden = false;
  }

  async function load() {
    clearTimeout(timer); $('again').hidden = true;
    if (!/^[A-HJ-NP-Z2-9]{16}$/.test(id())) { say('ลิงก์ไม่ถูกต้อง กรุณาสแกน QR code บนสลิปอีกครั้ง'); return; }
    let r; try { r = await call({ action: 'get', id: id() }); } catch (e) { r = { ok: false, error: 'network' }; }
    if (r.ok) { show(r.photos, r.of); if (r.photos.length === r.of) { say(''); return; } }
    if (r.error === 'closed') { say('หมดเวลาดาวน์โหลดแล้ว รูปถูกลบตามที่แจ้งไว้'); return; }
    if (r.ok || r.error === 'not_found') {
      if (++tries < 8) { say('รูปกำลังส่งมาจาก Photo Booth รอสักครู่'); timer = setTimeout(load, 5000); return; }
      say(r.ok ? 'รูปบางส่วนยังมาไม่ถึง กรุณาลองใหม่ภายหลัง' : 'ยังไม่พบรูป อาจกำลังส่งอยู่หรือถูกลบไปแล้ว กรุณาลองใหม่ภายหลัง');
    } else say('โหลดรูปไม่สำเร็จ กรุณาตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง');
    $('again').hidden = false;
  }
  $('again').onclick = () => { tries = 0; say('กำลังโหลดรูป'); load(); };
  $('del').onclick = () => { $('sure').hidden = false; }; $('no').onclick = () => { $('sure').hidden = true; };
  $('yes').onclick = async () => {
    clearTimeout(timer); let r; try { r = await call({ action: 'remove', id: id() }); } catch (e) { r = {}; }
    if (r.ok) { $('photos').hidden = true; $('shots').textContent = ''; say('ลบรูปแล้ว'); } else say('ลบรูปไม่สำเร็จ กรุณาลองอีกครั้ง');
  };
  addEventListener('hashchange', () => { tries = 0; $('photos').hidden = true; say('กำลังโหลดรูป'); load(); });
  load();
})();
