/* Reads event.json, the only file to change for another event (plus template.json, the slip design). */
window.BoothEvent = (async () => {
  const base = new URL('.', document.currentScript.src), ev = await (await fetch(new URL('event.json', base), { cache: 'no-cache' })).json();
  for (const k of ['photoPage', 'privacyPage']) ev[k] = ev[k] ? new URL(ev[k], base).href : '';
  ev.template = new URL('template.json', base).href;
  ev.lastDayText = new Date(ev.lastDay + 'T12:00:00+07:00').toLocaleDateString('th-TH-u-ca-buddhist', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' }).replace('พ.ศ. ', '');
  return ev;
})();
