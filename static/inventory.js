/* Whalehammer inventory page. Load this BEFORE the main <script>; it reuses its globals
   ($, esc, num, win, IC, fail...) at call time. */
(function () {
  const s = document.createElement('style');
  s.textContent = `
  .inv-in{width:100%;background:#0b0816;color:var(--ink);border:2px solid var(--line);padding:10px;font:13px 'IBM Plex Mono',monospace;margin:10px 0}
  .inv-in:focus{outline:2px solid var(--gold)}
  .btn.danger{border-color:var(--rose);color:var(--rose)}
  .btn.danger:hover{background:var(--rose);color:#15122a}
  .btn:disabled{opacity:.4;cursor:not-allowed}
  .invbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 14px}
  .invbar .grow{flex:1}
  .star{font-size:14px;padding:8px 10px}.star.on{color:var(--gold);border-color:var(--gold)}
  .trow{display:grid;grid-template-columns:24px 44px 1fr auto;gap:14px;align-items:center;padding:10px 14px;margin-bottom:8px;cursor:pointer}
  .trow.sel{--rb:var(--rose)}
  .trow.eq{--rb:var(--gold);cursor:default}
  .trow input{accent-color:var(--pu);width:18px;height:18px}
  .trow .ib{width:44px;height:44px;font-size:26px}
  .trow .ib img{width:28px;height:28px}
  .tst{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:13px}
  .tst .hl{color:var(--gold);font-weight:700}
  .tid{font:9px 'Press Start 2P';color:var(--muted);margin-right:8px}
  .eqtag{font:8px 'Press Start 2P';color:var(--gold);margin-left:8px}
  .msg{padding:10px 14px;margin-bottom:14px;border:2px solid var(--teal);color:var(--teal)}
  `;
  document.head.appendChild(s);
})();

const INV_KEY = 'wh_token';
let INV = null, INV_F = new Set(), INV_SEL = new Set(), INV_CONFIRM = false, INV_MSG = '';

const invEmoji = e => { const m = /<a?:\w+:(\d+)>/.exec(e || ''); return m ? `<img class="ci" src="https://cdn.discordapp.com/emojis/${m[1]}.png?size=48" alt="">` : (esc(e || '') || IC.trinket) };
const invVal = x => (x.unit === '%' ? '+' + Math.round(x.value * 100) / 100 + '%' : '+' + Math.round(x.value * 100) / 100 + (x.unit ? ' ' + esc(x.unit) : ''));

async function invFetch(path, opts = {}) {
  const t = sessionStorage.getItem(INV_KEY);
  const r = await fetch('/api/inventory' + path, { ...opts, headers: { 'Authorization': 'Bearer ' + t, 'Content-Type': 'application/json' } });
  if (r.status === 401) { sessionStorage.removeItem(INV_KEY); throw new Error('Token invalid or expired. Run /webtoken in Discord for a new one.') }
  if (!r.ok) throw new Error('The server could not complete that request. Try again in a moment.');
  return r.json();
}

function invLogin(err) {
  $('#app').innerHTML = `<div class="intro"><h2>INVENTORY</h2><p>Manage your trinkets from the web</p></div>
  ${err ? `<div class="paper err">${esc(err)}</div>` : ''}
  ${win(IC.trinket, 'Connect', `<p class="muted" style="margin:0">1. Run <b style="color:var(--gold)">/webtoken</b> in Discord.<br>2. Paste the token below. It is kept only for this browser tab.</p>
  <input id="invtok" class="inv-in" type="password" autocomplete="off" spellcheck="false" placeholder="Paste token here">
  <button class="btn" id="invgo">Load inventory</button>`)}`;
  const go = async () => {
    const v = $('#invtok').value.trim(); if (!v) return;
    sessionStorage.setItem(INV_KEY, v); inventory().catch(fail);
  };
  $('#invgo').onclick = go; $('#invtok').onkeydown = e => { if (e.key === 'Enter') go() };
}

async function inventory() {
  if (!sessionStorage.getItem(INV_KEY)) return invLogin();
  try { INV = await invFetch('') } catch (e) { return invLogin(e.message) }
  INV_SEL.clear(); INV_CONFIRM = false;
  invRender();
}

const invShown = () => {
  const f = [...INV_F];
  let l = INV.trinkets.filter(t => f.every(k => t.stats.some(x => x.key === k)));
  if (f.length) { const v = t => t.stats.filter(x => INV_F.has(x.key)).reduce((a, x) => a + x.value, 0); l = l.slice().sort((a, b) => (b.favourite - a.favourite) || (v(b) - v(a))) }
  return l;
};

function invRender() {
  const stats = new Map(); INV.trinkets.forEach(t => t.stats.forEach(x => stats.set(x.key, x.name)));
  const shown = invShown();
  const chips = [['', 'All'], ...[...stats].sort((a, b) => a[1].localeCompare(b[1]))]
    .map(([k, n]) => `<button class="btn" data-sf="${esc(k)}" ${(k === '' ? !INV_F.size : INV_F.has(k)) ? 'style="background:var(--pu);border-color:var(--pu);color:#15122a"' : ''}>${esc(n)}</button>`).join('');
  const rows = shown.map(t => `<label class="paper trow ${(t.equipped || t.favourite) ? 'eq' : INV_SEL.has(t.id) ? 'sel' : ''}">
    <input type="checkbox" data-id="${t.id}" ${(t.equipped || t.favourite) ? 'disabled' : ''} ${INV_SEL.has(t.id) ? 'checked' : ''}>
    <span class="ib" style="--c:var(--gold)">${invEmoji(t.emoji)}</span>
    <span><span class="tid">#${t.id}</span>${t.equipped ? '<span class="eqtag">EQUIPPED</span>' : ''}
    <div class="tst">${t.stats.map(x => `<span class="${INV_F.has(x.key) ? 'hl' : ''}">${esc(x.name)} ${invVal(x)}</span>`).join('') || '<span class="muted">No stats</span>'}</div></span><button class="btn star ${t.favourite ? 'on' : ''}" data-fav="${t.id}" aria-pressed="${t.favourite}" title="${t.favourite ? 'Unfavourite' : 'Favourite (protects from recycling)'}">${t.favourite ? '★' : '☆'}</button></label>`).join('');
  $('#app').innerHTML = `<div class="intro"><h2>INVENTORY</h2><p>${INV.trinkets.length} trinkets · ${num(INV.dust)} dust · ${num(INV.recycle_dust)} dust per recycle</p></div>
  ${INV_MSG ? `<div class="msg" role="status">${esc(INV_MSG)}</div>` : ''}
  <div class="sub" style="margin-top:0">FILTER BY STAT</div><div class="chips" id="invchips">${chips}</div>
  <div class="invbar" id="invbar"></div>
  ${rows || '<div class="paper err muted">No trinkets match this filter.</div>'}
  <div style="margin-top:20px"><button class="btn" id="invout">Forget token</button></div>`;
  INV_MSG = '';
  invBar();
}

function invBar() {
  const n = INV_SEL.size, gain = n * INV.recycle_dust, b = $('#invbar'); if (!b) return;
  b.innerHTML = INV_CONFIRM
    ? `<span class="grow">Recycle <b>${n}</b> trinket${n === 1 ? '' : 's'} for <b style="color:var(--gold)">${num(gain)}</b> dust? This cannot be undone.</span>
       <button class="btn danger" id="invyes">Confirm</button><button class="btn" id="invno">Cancel</button>`
    : `<button class="btn" id="invall">Select all shown</button><button class="btn" id="invnone" ${n ? '' : 'disabled'}>Clear</button>
       <button class="btn" id="invfav" ${n ? '' : 'disabled'}>★ Favourite selected</button><span class="grow muted">${n} selected</span>
       <button class="btn danger" id="invrec" ${n ? '' : 'disabled'}>Recycle selected${n ? ' (+' + num(gain) + ' dust)' : ''}</button>`;
}

async function invFav(ids, fav) {
  await invFetch('/favourite', { method: 'POST', body: JSON.stringify({ ids, favourite: fav }) });
  INV.trinkets.forEach(x => { if (ids.includes(x.id)) { x.favourite = fav; INV_SEL.delete(x.id) } });
  INV.trinkets.sort((a, b) => b.favourite - a.favourite); // stable: newest-first kept inside each group
  INV_CONFIRM = false; invRender();
}

document.addEventListener('click', async e => {
  if (location.hash.replace(/^#\/?/, '') !== 'inventory' || !INV) return;
  const t = e.target.closest('button'); if (!t) return;
  try {
    if (t.dataset.sf !== undefined) { const k = t.dataset.sf; if (!k) INV_F.clear(); else INV_F.has(k) ? INV_F.delete(k) : INV_F.add(k); INV_CONFIRM = false; invRender() }
    else if (t.id === 'invall') { invShown().filter(x => !x.equipped && !x.favourite).forEach(x => INV_SEL.add(x.id)); invRender() }
    else if (t.id === 'invnone') { INV_SEL.clear(); invRender() }
    else if (t.id === 'invrec') { INV_CONFIRM = true; invBar() }
    else if (t.id === 'invno') { INV_CONFIRM = false; invBar() }
    else if (t.id === 'invout') { sessionStorage.removeItem(INV_KEY); INV = null; invLogin() }
    else if (t.dataset.fav) { const id = Number(t.dataset.fav); await invFav([id], !INV.trinkets.find(x => x.id === id).favourite) }
    else if (t.id === 'invfav') { await invFav([...INV_SEL], true) }
    else if (t.id === 'invyes') {
      t.disabled = true;
      const r = await invFetch('/recycle', { method: 'POST', body: JSON.stringify({ ids: [...INV_SEL] }) });
      const msg = `Recycled ${r.recycled} trinket${r.recycled === 1 ? '' : 's'} for ${num(r.dust_gained)} dust.` + (r.skipped ? ` ${r.skipped} skipped (equipped, favourited or already gone).` : '');
      await inventory(); INV_MSG = msg; invRender();
    }
  } catch (err) { if (!sessionStorage.getItem(INV_KEY)) invLogin(err.message); else fail(err) }
});

document.addEventListener('change', e => {
  const c = e.target.closest('input[data-id]'); if (!c || !INV) return;
  const id = Number(c.dataset.id);
  c.checked ? INV_SEL.add(id) : INV_SEL.delete(id);
  c.closest('.trow').classList.toggle('sel', c.checked);
  INV_CONFIRM = false; invBar();
});