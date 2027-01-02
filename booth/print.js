/* Sends one finished slip, a pure black and white canvas, to a printer.
   BoothPrint.send(canvas, settings, post) resolves when the printer accepted it and throws an Error with a plain message when not.
   settings: {kind, host, device, cut, copies}. post(body) talks to the event's storage script (only for kind "station"). */
window.BoothPrint = (() => {
  const KINDS = {
    none: 'No printer. The slip and the QR code show on screen only.',
    epson: 'Epson with Wi-Fi or LAN and ePOS-Print, such as TM-m30III. Needs its address.',
    star: 'Star with Wi-Fi or LAN and webPRNT, such as mC-Print3. Needs its address.',
    station: 'Any brand, through a computer. The computer has the printer’s own driver and opens the print station page. Needs internet.',
    window: 'This device’s own print window. For AirPrint printers, or when the booth itself runs on a computer.'
  };
  function raster(c) {                                 // one bit per dot, left dot first, 1 = black, whole bytes per row
    const w = c.width, h = c.height, d = c.getContext('2d').getImageData(0, 0, w, h).data, row = Math.ceil(w / 8), o = new Uint8Array(row * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4] < 128) o[y * row + (x >> 3)] |= 128 >> (x & 7);
    let s = ''; for (let i = 0; i < o.length; i += 8192) s += String.fromCharCode.apply(null, o.subarray(i, i + 8192));
    return btoa(s);
  }
  const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  /* "192.168.8.50" becomes https:// because a secure page may only talk to a secure address. */
  function origin(host) {
    const h = String(host || '').trim().replace(/\/+$/, ''); if (!h) throw new Error('Type the printer’s address in the settings.');
    let u; try { u = new URL(/^https?:\/\//i.test(h) ? h : 'https://' + h); } catch (e) { throw new Error('The printer’s address is not valid.'); }
    return u.origin;
  }
  async function ask(url, body, headers) {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), 30000);
    let r; try { r = await fetch(url, { method: 'POST', body, headers, signal: stop.signal }); }
    catch (e) { throw new Error(e.name === 'AbortError' ? 'The printer did not answer in 30 seconds.' : `The printer could not be reached. Check that it is on and on the same Wi-Fi. If this is the first time, open ${new URL(url).origin} on this device and accept or install its certificate.`); }
    finally { clearTimeout(t); }
    if (!r.ok) throw new Error(`The printer answered with error ${r.status}.`);
    return r.text();
  }

  const EPSON = { EPTR_REC_EMPTY: 'The paper has run out.', EPTR_COVER_OPEN: 'The printer cover is open.', EPTR_CUTTER: 'The cutter is jammed.', EPTR_MECHANICAL: 'The printer has a mechanical error.', DeviceNotFound: 'The printer does not know this device ID. It is usually local_printer.', EX_TIMEOUT: 'The printer took too long.', SchemaError: 'The printer did not understand the job.' };
  async function epson(c, s) {
    const url = `${origin(s.host)}/cgi-bin/epos/service.cgi?devid=${encodeURIComponent(s.device || 'local_printer')}&timeout=20000`;
    const xml = '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><epos-print xmlns="http://www.epson-pos.com/schemas/2011/03/epos-print">' +
      `<image width="${c.width}" height="${c.height}" color="color_1" mode="mono" align="center">${raster(c)}</image>` + (s.cut === false ? '<feed line="4"/>' : '<cut type="feed"/>') + '</epos-print></s:Body></s:Envelope>';
    const t = await ask(url, xml, { 'Content-Type': 'text/xml; charset=utf-8', 'If-Modified-Since': 'Thu, 01 Jan 1970 00:00:00 GMT', SOAPAction: '""' });
    const r = new DOMParser().parseFromString(t, 'application/xml').getElementsByTagName('response')[0];
    if (!r) throw new Error('That address answered, but not like an Epson printer with ePOS-Print turned on.');
    if (!/^(true|1)$/.test(r.getAttribute('success'))) { const k = r.getAttribute('code') || ''; throw new Error(EPSON[k] || `The printer refused the job (${k || 'no code'}).`); }
  }

  async function star(c, s) {
    const root = `<root><initialization/><alignment position="center"/><bitimage width="${c.width}" height="${c.height}">${raster(c)}</bitimage>` + (s.cut === false ? '<feed line="4"/>' : '<cutpaper feed="true" type="partial"/>') + '</root>';
    const t = await ask(origin(s.host) + '/StarWebPRNT/SendMessage', `<StarWebPrint xmlns="http://www.star-m.jp" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><Request>${esc(root)}</Request></StarWebPrint>`, { 'Content-Type': 'text/xml; charset=UTF-8' });
    const e = new DOMParser().parseFromString(t, 'application/xml').getElementsByTagName('Response')[0], a = e ? e.textContent : '', get = k => (a.match(new RegExp(`<${k}>(.*?)</${k}>`)) || [])[1] || '';
    if (!e) throw new Error('That address answered, but not like a Star printer with webPRNT turned on.');
    if (get('success') === 'true') return;
    const st = get('status'), at = (i, m) => parseInt(st.substr(i, 2), 16) & m;
    throw new Error(at(10, 8) ? 'The paper has run out.' : at(4, 32) ? 'The printer cover is open.' : get('code') === '2001' ? 'The printer is busy.' : get('code') === '1100' || at(4, 8) ? 'The printer is offline.' : `The printer refused the job (${get('code') || 'no code'}).`);
  }

  /* Prints through the browser, at the printer's own size: 8 dots per mm. */
  async function page(c) {
    document.getElementById('bp-out')?.remove(); document.getElementById('bp-css')?.remove();
    const wide = c.width > 400, mm = c.width / 8, st = document.createElement('style'), im = new Image(); st.id = 'bp-css'; im.id = 'bp-out'; im.alt = '';
    st.textContent = `#bp-out{display:none}@media print{@page{size:${wide ? 80 : 58}mm ${Math.ceil(c.height / 8) + 8}mm;margin:0}html,body{background:#fff!important;height:auto!important;padding:0!important;margin:0!important;display:block!important}body>*{display:none!important}body>#bp-out{display:block!important;width:${mm}mm;height:auto;margin:2mm auto 0;image-rendering:pixelated}}`;
    im.src = c.toDataURL('image/png'); document.head.append(st); document.body.append(im); await im.decode(); window.print();
  }

  async function station(c, s, post) {
    let r; try { r = await post({ action: 'job', paper: c.width, data: c.toDataURL('image/png').split(',')[1] }); } catch (e) { throw new Error('No internet, so the slip could not go to the print station.'); }
    if (!r.ok) throw new Error(r.error === 'no_access' ? 'The booth key is wrong.' : 'The print station could not take the slip.');
  }

  async function send(c, s, post) {
    const f = { epson, star, window: page, station }[s.kind]; if (!f) return false;
    for (let i = 0; i < Math.min(5, Math.max(1, s.copies || 1)); i++) await f(c, s, post);
    return true;
  }
  return { KINDS, send, raster, page };
})();
