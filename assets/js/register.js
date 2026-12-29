// Signup form (register/form) and slip upload (register/pay). Both post to the Apps Script at REG.api.
{
  const $ = id => document.getElementById(id);
  const reg = $('reg'), pay = $('pay'), form = reg || pay, msg = $('msg'), done = $('done');
  const button = form.querySelector('button[type=submit]');
  const contact = `${REG.contact.name} ${REG.contact.email} โทร ${REG.contact.phone}`;
  const MESSAGES = {
    closed: 'ปิดรับลงทะเบียนแล้ว',
    full: 'ที่นั่งประเภทนี้เต็มแล้ว หากโอนเงินแล้ว กรุณาติดต่อ ' + contact,
    duplicate: 'อีเมลนี้ลงทะเบียนไว้แล้ว กรุณาตรวจสอบอีเมลยืนยัน (รวมถึงโฟลเดอร์ Spam) หากไม่พบ ติดต่อ ' + contact,
    not_found: 'ไม่พบการลงทะเบียน กรุณาตรวจสอบรหัสลงทะเบียนและอีเมล',
    already_paid: 'ยืนยันการชำระเงินแล้ว ไม่ต้องแนบสลิปอีก',
    busy: 'มีผู้ใช้งานจำนวนมาก กรุณาลองอีกครั้ง',
    missing: 'กรุณากรอกช่องที่มีเครื่องหมาย * ให้ครบ',
    invalid: 'กรุณาตรวจสอบช่องที่มีกรอบสีแดง',
    slip: 'ใช้ไฟล์นี้ไม่ได้ กรุณาใช้ไฟล์ JPG, PNG หรือ PDF ขนาดไม่เกิน 5 MB',
    other: 'ส่งข้อมูลไม่สำเร็จ กรุณาลองอีกครั้ง หากยังไม่ได้ ติดต่อ ' + contact
  };
  const say = key => { msg.textContent = MESSAGES[key] || MESSAGES.other; msg.hidden = false; };

  // The page and the script are on different sites, so the body goes as plain text.
  async function send(body) {
    const r = await fetch(REG.api, body ? {method: 'POST', body: JSON.stringify(body)} : {});
    return r.json();
  }

  function mark(name) {
    form.querySelectorAll(`[name="${name}"]`).forEach(el =>
      (/radio|checkbox/.test(el.type) ? el.closest('fieldset') : el).classList.add('bad'));
  }
  const clear = () => { msg.hidden = true; form.querySelectorAll('.bad').forEach(el => el.classList.remove('bad')); };

  // Large photos are made smaller so they upload quickly on a phone.
  async function readSlip(file) {
    if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(file.type)) throw 'slip';
    let blob = file;
    if (file.type !== 'application/pdf' && file.size > 1.5e6) {
      try {
        const img = await createImageBitmap(file), k = Math.min(1, 2400 / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.9)) || file;
      } catch (e) { throw 'slip'; }
    }
    if (!blob.size || blob.size > 5e6) throw 'slip';
    return new Promise((ok, no) => {
      const r = new FileReader();
      r.onload = () => ok({data: r.result.split(',')[1]});
      r.onerror = () => no('slip');
      r.readAsDataURL(blob);
    });
  }

  function finish(title, lines, link) {
    form.hidden = true;
    done.replaceChildren(Object.assign(document.createElement('h2'), {textContent: title}));
    lines.forEach(t => done.append(Object.assign(document.createElement('p'), {textContent: t})));
    if (link) done.append(Object.assign(document.createElement('a'), {className: 'btn', href: link, textContent: 'แนบสลิปการโอนเงิน'}));
    done.hidden = false;
    done.focus();
    done.scrollIntoView({block: 'center'});
  }

  let sending = false;
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (sending) return;
    clear();
    const data = new FormData(form), get = k => String(data.get(k) || '').trim();
    const empty = [...form.elements].filter(el => el.required && !el.closest('[hidden]') &&
      (el.type === 'file' ? !el.files.length : !el.value.trim())).map(el => el.name);
    if (reg) ['ticket', 'photo', 'pdpa'].forEach(k => { if (!get(k)) empty.push(k); });
    if (empty.length) {
      empty.forEach(mark);
      say('missing');
      form.querySelector('.bad').scrollIntoView({block: 'center'});
      return;
    }
    sending = true;
    const label = button.textContent;
    button.disabled = true;
    button.textContent = 'กำลังส่ง';
    try {
      const body = {action: reg ? 'register' : 'slip'};
      data.forEach((v, k) => { if (typeof v === 'string' && !form.querySelector(`[hidden] [name="${k}"]`)) body[k] = v.trim(); });
      if (reg) body.pdpa = !!get('pdpa');
      const file = data.get('slip');
      if (file && file.size && !form.elements.slip.closest('[hidden]')) body.slip = await readSlip(file);
      const r = await send(body);
      if (!r.ok) {
        if (r.field) mark(r.field);
        say(r.field === 'slip' ? 'slip' : r.error);
      } else if (r.state === 'confirmed') {
        finish('ลงทะเบียนเรียบร้อยแล้ว', ['รหัสลงทะเบียน ' + r.id, 'การบรรยายจัดออนไลน์ผ่าน Zoom ลิงก์จะส่งให้ทางอีเมล 3-5 วันก่อนงาน', 'อีเมลยืนยันส่งไปที่ ' + body.email + ' หากไม่พบ กรุณาดูในโฟลเดอร์ Spam']);
      } else if (r.state === 'pending') {
        finish('ได้รับการลงทะเบียนแล้ว', ['รหัสลงทะเบียน ' + r.id, 'กรุณาโอนค่าลงทะเบียนและแนบสลิปภายใน ' + r.holdUntil, 'รายละเอียดส่งไปที่ ' + body.email + ' แล้ว'], REG.pay + '?id=' + encodeURIComponent(r.id));
      } else if (r.state === 'kku') {
        finish('ลงทะเบียนเรียบร้อยแล้ว', ['รหัสลงทะเบียน ' + r.id, 'ไม่ต้องโอนเงินหรือแนบสลิป ค่าลงทะเบียนชำระโดยการตัดโอนระหว่างคณะ ซึ่งคณะทำงานจะดำเนินการแยกต่างหาก', 'อีเมลยืนยันพร้อม QR code ส่งไปที่ ' + body.email + ' หากไม่พบ กรุณาดูในโฟลเดอร์ Spam']);
      } else if (r.state === 'kku_check') {
        finish('ได้รับการลงทะเบียนแล้ว', ['รหัสลงทะเบียน ' + r.id, 'สำรองที่นั่ง Workshop ให้แล้ว ตอนนี้ยังไม่ต้องโอนเงิน', 'การตัดโอนระหว่างคณะใช้ไม่ได้หากใบเสร็จออกในนามคณะแพทยศาสตร์หรือโรงพยาบาลศรีนครินทร์ คณะทำงานจะตรวจสอบชื่อในใบเสร็จและติดต่อกลับทาง ' + body.email]);
      } else {
        finish('ได้รับสลิปแล้ว', [...(r.id ? ['รหัสลงทะเบียน ' + r.id] : []), 'การตรวจสอบสลิปอาจใช้เวลาประมาณ 1 สัปดาห์ เมื่อตรวจแล้ว อีเมลยืนยันพร้อม QR code จะส่งไปที่ ' + body.email]);
      }
    } catch (err) {
      if (err === 'slip') { mark('slip'); say('slip'); } else say('other');
    }
    sending = false;
    button.disabled = false;
    button.textContent = label;
  });

  if (pay) form.elements.id.value = new URLSearchParams(location.search).get('id') || '';

  if (reg) {
    const update = () => {
      const p = form.querySelector('[name=ticket]:checked');
      const job = form.elements.profession.value;
      form.querySelectorAll('.wks, [data-for]').forEach(el => {
        el.hidden = (el.matches('.wks') && (!p || p.value !== 'WKS')) || (!!el.dataset.for && !el.dataset.for.split('|').includes(job));
      });
      const by = form.querySelector('[name=pay_by]:checked').value;
      form.querySelectorAll('[data-pay]').forEach(el => { el.hidden = el.dataset.pay !== by; });
    };
    form.addEventListener('change', update);
    update();
    const stop = text => { $('loading').hidden = true; $('closed').textContent = text; $('closed').hidden = false; };
    send().then(s => {
      if (!s.ok) throw s;
      if (!s.open) return stop(MESSAGES.closed);
      if (!s.left.LEC && !s.left.WKS) return stop('ที่นั่งเต็มแล้ว');
      Object.entries(s.left).forEach(([k, n]) => {
        form.querySelector(`[data-left=${k}]`).textContent = n ? `เหลือ ${n} ที่` : 'เต็มแล้ว';
        form.querySelector(`[name=ticket][value=${k}]`).disabled = !n;
      });
      $('loading').hidden = true;
      form.hidden = false;
    }).catch(() => stop('เปิดแบบฟอร์มไม่สำเร็จ กรุณาโหลดหน้านี้ใหม่ หากยังไม่ได้ ติดต่อ ' + contact));
  }
}
