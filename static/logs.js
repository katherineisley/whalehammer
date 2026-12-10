/* Whalehammer dungeon logs page. Load AFTER inventory.js and BEFORE the main <script>;
   it reuses the main script's globals ($, esc, num, win, bar, pretty, IC, CC, clsIcon, fail...) at call time. */
(function () {
  const s = document.createElement('style');
  s.textContent = `
  .fchip{font:9px 'Press Start 2P',monospace;padding:9px 12px;background:var(--paper2);color:var(--muted);border:2px solid var(--line);cursor:pointer}
  .fchip:hover{color:var(--ink);border-color:var(--pu)}
  .fchip[aria-pressed=true]{background:var(--pu);border-color:var(--pu);color:#15122a}
  .flab{font:8px 'Press Start 2P';color:var(--muted);margin:0 0 8px}
  .lrow{display:grid;grid-template-columns:44px 1fr 130px 112px 84px;align-items:center;gap:14px;padding:9px 16px;margin-bottom:8px}
  .lrow:hover{filter:brightness(1.15)}
  .lrow .ib{width:40px;height:40px;font-size:22px;--c:var(--gold)}
  .lrow .ib img{width:26px;height:26px}
  .lmeta{font-size:12px;color:var(--muted);margin-top:2px}
  .rbadge{font:8px 'Press Start 2P';padding:7px 6px;border:2px solid var(--c);color:var(--c);text-align:center;line-height:1.4;white-space:nowrap}
  .more{display:block;margin:16px auto 0}
  .hl-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:14px}
  .hl-bar .grow{flex:1}
  .rhd{font:9px 'Press Start 2P';color:var(--gold);margin:22px 0 10px;display:flex;align-items:center;gap:10px}
  .rhd:after{content:"";flex:1;height:2px;background:repeating-linear-gradient(90deg,var(--gold) 0 4px,transparent 4px 8px);opacity:.4}
  .lent{border:2px solid var(--line);border-left:6px solid var(--c,var(--line));background:#120e1f99;padding:10px 12px;margin-bottom:8px}
  .lh{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .lh .grow{flex:1}
  .atag{font:9px 'Press Start 2P';color:var(--c)}
  .mini{font:7px 'Press Start 2P';padding:4px 6px;border:2px solid var(--c,var(--line));color:var(--c,var(--muted));line-height:1.3}
  .lnums{display:flex;gap:12px;font-weight:700;font-size:13px}
  .lhp{font-size:12px;color:var(--muted);margin-top:6px;display:flex;flex-wrap:wrap;gap:4px 18px}
  .lnar{font-size:13px;margin-top:8px;padding-top:8px;border-top:1px dashed var(--line);overflow-wrap:anywhere}
  .lnar .ci{font-size:15px}
  .lfx{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
  .chart{width:100%;height:150px;display:block;background:#0b0816;border:2px solid var(--line)}
  .legend{display:flex;gap:18px;font-size:12px;margin-top:8px;color:var(--muted)}
  .legend i{display:inline-block;width:12px;height:4px;margin-right:6px;vertical-align:middle;background:var(--c)}
  @media(max-width:700px){
    .lrow{grid-template-columns:40px 1fr 96px;gap:10px}
    .lrow .cls,.lrow .score{display:none}
  }`;
  document.head.appendChild(s);
})();

const LOG_KEY = 'wh_token'; /* same token as the inventory page */
let LOGS = null, LOG_RUN = null, LOG_DG = '', LOG_RS = '', LOG_N = 50, LOG_NARR = true;

const LOG_RESULT = {
  victory: ['Victory', '#5cc0b6'], dead: ['Defeat', '#d0687d'], timeout: ['Timed out', '#d8a845'],
  abandoned: ['Abandoned', '#9a90b8'], expired: ['Expired', '#9a90b8']
};
const logRes = s => LOG_RESULT[s] || [pretty(String(s || 'unknown')), '#9a90b8'];
const LOG_ACT = { attack: ['Attack', '#d8a845'], power: ['Power Attack', '#d0687d'], guard: ['Guard', '#9f8cf2'], skill: ['Skill', '#5cc0b6'] };
const logAct = a => LOG_ACT[a] || [pretty(String(a || '?')), '#9a90b8'];
const r1 = v => Math.round(Number(v || 0) * 10) / 10;
const logEmoji = e => { const m = /<a?:\w+:(\d+)>/.exec(e || ''); return m ? `<img class="ci" src="https://cdn.discordapp.com/emojis/${m[1]}.png?size=48" alt="">` : (esc(e || '') || IC.dungeon) };
const logWhen = t => t ? esc(String(t).replace('T', ' ').slice(0, 16)) : '—';
const logNarr = n => esc(String(n || '').replace(/^\*\*Round \d+\*\* - .*\n?/, ''))
  .replace(/&lt;a?:\w+:(\d+)&gt;/g, (m, id) => `<img class="ci" src="https://cdn.discordapp.com/emojis/${id}.png?size=48" alt="">`)
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');

async function logFetch(path) {
  const t = sessionStorage.getItem(LOG_KEY);
  const r = await fetch('/api/logs' + path, { headers: { 'Authorization': 'Bearer ' + t } });
  if (r.status === 401) { sessionStorage.removeItem(LOG_KEY); throw new Error('Token invalid or expired. Run /webtoken in Discord for a new one.') }
  if (r.status === 404) throw new Error('Run not found.');
  if (!r.ok) throw new Error('The server could not load your logs. Try again in a moment.');
  return r.json();
}

function logLogin(err, id) {
  $('#app').innerHTML = `<div class="intro"><h2>DUNGEON LOGS</h2><p>Review every round of your past expeditions</p></div>
  ${err ? `<div class="paper err">${esc(err)}</div>` : ''}
  ${win(IC.dungeon, 'Connect', `<p class="muted" style="margin:0">1. Run <b style="color:var(--gold)">/webtoken</b> in Discord.<br>2. Paste the token below. It is kept only for this browser tab.</p>
  <input id="logtok" class="inv-in" type="password" autocomplete="off" spellcheck="false" placeholder="Paste token here" style="width:100%;background:#0b0816;color:var(--ink);border:2px solid var(--line);padding:10px;font:13px 'IBM Plex Mono',monospace;margin:10px 0">
  <button class="btn" id="loggo">Load logs</button>`)}`;
  const go = () => {
    const v = $('#logtok').value.trim(); if (!v) return;
    sessionStorage.setItem(LOG_KEY, v); logs(id).catch(fail);
  };
  $('#loggo').onclick = go; $('#logtok').onkeydown = e => { if (e.key === 'Enter') go() };
}

async function logs(id) {
  if (!sessionStorage.getItem(LOG_KEY)) return logLogin('', id);
  try {
    if (id) { LOG_RUN = await logFetch('/' + id); logDetailRender() }
    else { LOGS = await logFetch(''); LOG_N = 50; logListRender() }
  } catch (e) {
    if (!sessionStorage.getItem(LOG_KEY)) return logLogin(e.message, id);
    throw e;
  }
}

/* ---------- list ---------- */
const logShown = () => LOGS.runs.filter(r => (!LOG_DG || String(r.dungeon_id) === LOG_DG) && (!LOG_RS || r.status === LOG_RS));

function logListRender() {
  const all = LOGS.runs, shown = logShown();
  const dg = new Map(); all.forEach(r => dg.set(String(r.dungeon_id), r.dungeon));
  const rs = [...new Set(all.map(r => r.status))];
  const chip = (attr, val, label, on) => `<button class="fchip" data-${attr}="${esc(val)}" aria-pressed="${on}">${esc(label)}</button>`;
  const dChips = [chip('lg-dg', '', 'All', !LOG_DG), ...[...dg].sort((a, b) => a[1].localeCompare(b[1])).map(([k, n]) => chip('lg-dg', k, n, LOG_DG === k))].join('');
  const rChips = [chip('lg-rs', '', 'All', !LOG_RS), ...rs.map(s => chip('lg-rs', s, logRes(s)[0], LOG_RS === s))].join('');
  const wins = shown.filter(r => r.status === 'victory').length;
  const best = shown.reduce((m, r) => Math.max(m, r.score), 0);
  const tile = (i, v, l, c) => `<div class="tile" style="--c:${c}"><span class="ib">${i}</span><div><b>${v}</b><span>${l}</span></div></div>`;
  const rows = shown.slice(0, LOG_N).map(r => {
    const [rl, rc] = logRes(r.status), bossLeft = r.boss_max_hp ? Math.max(0, Math.round(r.boss_current_hp / r.boss_max_hp * 100)) : 0;
    return `<a class="paper lrow" style="${r.status === 'victory' ? '--rb:var(--teal)' : ''}" href="#/logs/${r.id}">
      <span class="ib">${logEmoji(r.emoji)}</span>
      <span class="who"><span class="name" style="font-size:15px">${esc(r.dungeon)}</span><span class="lmeta">${logWhen(r.ended_at || r.created_at)} · Round ${r.round ?? '-'}/${r.max_rounds ?? '-'} · Boss ${bossLeft}% left</span></span>
      <span class="cls" style="color:${CC[r.class] || '#9a90b8'}">${clsIcon(r.class)}<span>${esc(r.class)}</span></span>
      <span class="rbadge" style="--c:${rc}">${esc(rl)}</span>
      <span class="score">${num(r1(r.score))}</span></a>`;
  }).join('');
  $('#app').innerHTML = `<div class="intro"><h2>DUNGEON LOGS</h2><p>${shown.length} run${shown.length === 1 ? '' : 's'} shown${shown.length !== all.length ? ' of ' + all.length : ''} · click a run to read its full log</p></div>
  <div class="tiles" style="margin-bottom:20px">${tile(IC.clears, num(shown.length), 'Runs', '#9f8cf2')}${tile(IC.kills, num(wins), 'Victories', '#5cc0b6')}${tile(IC.rank, shown.length ? Math.round(wins / shown.length * 100) + '%' : '—', 'Win rate', '#d0687d')}${tile(IC.score, num(r1(best)), 'Best score', '#d8a845')}</div>
  <div class="flab">DUNGEON</div><div class="chips" role="group" aria-label="Filter by dungeon">${dChips}</div>
  <div class="flab">RESULT</div><div class="chips" role="group" aria-label="Filter by result">${rChips}</div>
  ${rows || '<div class="paper err muted">No runs match these filters.</div>'}
  ${shown.length > LOG_N ? `<button class="btn more" id="logmore">Show more (${shown.length - LOG_N} left)</button>` : ''}
  <div style="margin-top:20px"><button class="btn" id="logout">Forget token</button></div>`;
}

/* ---------- detail ---------- */
function logChart(log, pmax, bmax) {
  if (!log.length) return '';
  const W = 600, H = 120, n = log.length;
  const x = i => n === 1 ? 0 : i / n * W;
  const y = (v, m) => 8 + (H - 16) * (1 - Math.max(0, Math.min(1, m ? v / m : 0)));
  const line = (key, start, m, col) => {
    const pts = [[0, y(start, m)], ...log.map((e, i) => [x(i + 1), y(e[key], m)])];
    return `<polyline fill="none" stroke="${col}" stroke-width="2" vector-effect="non-scaling-stroke" points="${pts.map(p => p.join(',')).join(' ')}"/>`;
  };
  const grid = [0, .5, 1].map(f => `<line x1="0" x2="${W}" y1="${8 + (H - 16) * f}" y2="${8 + (H - 16) * f}" stroke="#43396b" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="HP over the run">${grid}${line('boss_hp_after', log[0].boss_hp_before, bmax, '#9f8cf2')}${line('player_hp_after', log[0].player_hp_before, pmax, '#d0687d')}</svg>
  <div class="legend"><span style="--c:#d0687d"><i></i>Your HP</span><span style="--c:#9f8cf2"><i></i>Boss HP</span></div>`;
}

function logEntry(e) {
  const [al, ac] = logAct(e.action);
  const mini = (t, c) => `<span class="mini" style="--c:${c}">${t}</span>`;
  const badges = (e.is_auto ? mini('AUTO', '#9a90b8') : '') + (e.hit === 1 ? mini('HIT', '#5cc0b6') : e.hit === 0 ? mini('MISS', '#d0687d') : '')
    + (e.slam ? mini('SLAM', '#d0687d') : '') + (e.window_open ? mini('WINDOW', '#d8a845') : '') + (e.phase > 1 ? mini('PHASE ' + e.phase, '#9f8cf2') : '');
  const nums = (e.dmg_dealt > 0 ? `<span style="color:var(--gold)">Dealt ${r1(e.dmg_dealt)}</span>` : '')
    + (e.dmg_taken > 0 ? `<span style="color:var(--rose)">Taken ${r1(e.dmg_taken)}</span>` : '')
    + (e.healed > 0 ? `<span style="color:var(--teal)">Healed ${r1(e.healed)}</span>` : '');
  const roll = e.roll != null && e.hit_chance != null ? `<span>Rolled ${Math.round(e.roll * 100)} vs ${r1(e.hit_chance)}%</span>` : '';
  const fx = (e.effects || []).length ? `<div class="lfx">${e.effects.map(f => mini(esc(f), '#9f8cf2')).join('')}</div>` : '';
  return `<div class="lent" style="--c:${ac}"><div class="lh"><span class="atag">${esc(al)}</span>${badges}<span class="grow"></span><span class="lnums">${nums || '<span class="muted">No damage</span>'}</span></div>
  <div class="lhp"><span>You ${r1(e.player_hp_before)} → ${r1(e.player_hp_after)}</span><span>Boss ${r1(e.boss_hp_before)} → ${r1(e.boss_hp_after)}</span>${roll}</div>
  ${LOG_NARR && e.narrative ? `<div class="lnar">${logNarr(e.narrative)}</div>` : ''}${fx}</div>`;
}

function logDetailRender() {
  const { run: r, log } = LOG_RUN, [rl, rc] = logRes(r.status);
  const rounds = new Map(); log.forEach(e => { if (!rounds.has(e.round)) rounds.set(e.round, []); rounds.get(e.round).push(e) });
  const sum = k => log.reduce((a, e) => a + (e[k] || 0), 0);
  const hits = log.filter(e => e.hit === 1).length, misses = log.filter(e => e.hit === 0).length;
  const tile = (i, v, l, c) => `<div class="tile" style="--c:${c}"><span class="ib">${i}</span><div><b>${v}</b><span>${l}</span></div></div>`;
  const skip = /^(class_key|opening)$/i;
  const snap = Object.entries(r.player_stats || {}).filter(([k, v]) => !skip.test(k) && v !== null && typeof v !== 'object')
    .map(([k, v]) => `<div class="line"><span class="muted">${esc(pretty(k))}</span><b>${typeof v === 'number' ? num(r1(v)) : esc(pretty(String(v)))}</b></div>`).join('');
  $('#app').innerHTML = `<a class="btn back" href="#/logs">◀ All runs</a>
  <div class="intro"><h2>${esc(r.dungeon)}</h2><p>${r.boss_name ? 'Boss: ' + esc(r.boss_name) + ' · ' : ''}Run #${r.id} · ${logWhen(r.created_at)}</p></div>
  <div class="tags"><span class="tag" style="border-color:${rc};color:${rc}">${esc(rl)}</span><span class="tag" style="color:${CC[r.class] || '#9a90b8'}">${clsIcon(r.class)} ${esc(r.class)}</span><span class="tag lv">Score ${num(r1(r.score))}</span><span class="tag">Round ${r.round ?? '-'}/${r.max_rounds ?? '-'}</span></div>
  <div class="vitals" style="margin-bottom:20px">${bar('Your HP', IC.hp, r.player_current_hp, r.player_max_hp, '#d0687d', `${num(r1(r.player_current_hp))} / ${num(r1(r.player_max_hp))}`)}${bar('Boss HP', IC.boss, r.boss_current_hp, r.boss_max_hp, '#9f8cf2', `${num(r1(r.boss_current_hp))} / ${num(r1(r.boss_max_hp))}`)}</div>
  <div class="tiles">${tile(IC.damage, num(r1(sum('dmg_dealt'))), 'Damage dealt', '#d8a845')}${tile(IC.kills, num(r1(sum('dmg_taken'))), 'Damage taken', '#d0687d')}${tile(IC.hp, num(r1(sum('healed'))), 'Healed', '#5cc0b6')}${tile(IC.attrs, `${hits} / ${hits + misses}`, 'Attacks hit', '#9f8cf2')}</div>
  <div style="height:20px"></div>
  ${log.length ? win(IC.world, 'HP Timeline', logChart(log, r.player_max_hp, r.boss_max_hp)) : ''}
  ${snap ? win(IC.attrs, 'Build Snapshot', snap) : ''}
  ${win(IC.exped, 'Combat Log', `<div class="hl-bar"><span class="grow muted">${log.length} action${log.length === 1 ? '' : 's'} across ${rounds.size} round${rounds.size === 1 ? '' : 's'}</span><button class="btn" id="lognarr">${LOG_NARR ? 'Hide' : 'Show'} narrative</button></div>`
    + ([...rounds].map(([n, es]) => `<div class="rhd">ROUND ${n}</div>${es.map(logEntry).join('')}`).join('') || '<span class="muted">No log entries were recorded for this run.</span>'))}`;
  document.title = r.dungeon + ' log · Whalehammer'; scrollTo(0, 0);
}

/* ---------- events ---------- */
document.addEventListener('click', e => {
  if (!/^#\/?logs/.test(location.hash)) return;
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.lgDg !== undefined && LOGS) { LOG_DG = t.dataset.lgDg; LOG_N = 50; logListRender() }
  else if (t.dataset.lgRs !== undefined && LOGS) { LOG_RS = t.dataset.lgRs; LOG_N = 50; logListRender() }
  else if (t.id === 'logmore') { LOG_N += 50; logListRender() }
  else if (t.id === 'lognarr' && LOG_RUN) { LOG_NARR = !LOG_NARR; const y = scrollY; logDetailRender(); scrollTo(0, y) }
  else if (t.id === 'logout') { sessionStorage.removeItem(LOG_KEY); LOGS = null; LOG_RUN = null; logLogin() }
});