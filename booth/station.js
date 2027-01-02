/* Print station: takes waiting slips from the storage script and prints them with this computer's default printer. */
(async () => {
  const EV = await BoothEvent, $ = i => document.getElementById(i), HERE = location.pathname, wait = ms => new Promise(r => setTimeout(r, ms));
  $('t').textContent = EV.name + ': print station'; document.documentElement.style.setProperty('--button', EV.colours.button);
  const h = location.hash.slice(1); if (/^[0-9a-f]{64}$/.test(h)) { try { localStorage.setItem(HERE + 'key', h); } catch (e) {} } if (h) history.replaceState(null, '', HERE);
  let key = h; try { key = localStorage.getItem(HERE + 'key') || h; } catch (e) {}
  let done = []; try { done = JSON.parse(localStorage.getItem(HERE + 'done') || '[]'); } catch (e) {}
  const say = t => { $('now').textContent = t; }, post = async b => (await fetch(EV.api, { method: 'POST', body: JSON.stringify({ key, ...b }) })).json();
  let last = null, count = 0, on = false;
  async function picture(d) { const im = new Image(); im.src = 'data:image/png;base64,' + d; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0); return c; }
  $('again').onclick = () => last && BoothPrint.page(last);
  $('start').onclick = async () => {
    if (on) return; on = true; $('start').hidden = true; say('Waiting for slips');
    for (;;) {
      let pause = 4000;
      try {
        const r = await post({ action: 'next' });
        if (!r.ok) say(r.error === 'no_access' ? 'The key is wrong. Copy the station link from the booth settings again.' : 'The storage script has a problem. Trying again.');
        else if (r.job) {
          if (!done.includes(r.job)) {                 // never prints one slip twice, even if the reply below is lost
            last = await picture(r.data); $('last').src = last.toDataURL(); $('last').hidden = $('again').hidden = false; done = [...done, r.job].slice(-200); try { localStorage.setItem(HERE + 'done', JSON.stringify(done)); } catch (e) {}
            await BoothPrint.page(last); count++;
          }
          await post({ action: 'printed', job: r.job }); say(`${count} slips sent to the printer. Waiting for the next one`); pause = 500;
        } else say(count ? `${count} slips sent to the printer. Waiting for the next one` : 'Waiting for slips');
      } catch (e) { say('No internet. Trying again.'); }
      await wait(pause);
    }
  };
  if (!key) { $('start').hidden = true; say('Open the private station link from the booth settings on this computer.'); }
})();
