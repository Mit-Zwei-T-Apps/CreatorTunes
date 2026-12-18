const $ = (s) => document.querySelector(s);
const audio = $('#audio');
let db = null;
let view = 'library';
let queue = [];       // track IDs currently being played
let qIndex = -1;
let shuffle = false, repeat = false;
let lastCatalogMsg = '';

// ---------- i18n ----------
const lang = () => (db && db.settings && db.settings.language === 'de' ? 'de' : 'en');
const t = (key, vars) => {
  let s = (I18N[lang()][key] ?? I18N.en[key] ?? key);
  if (vars) for (const k in vars) s = s.replace('{' + k + '}', vars[k]);
  return s;
};
function applyStaticText() {
  document.documentElement.lang = lang();
  document.querySelectorAll('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n)));
  document.querySelectorAll('[data-i18n-title]').forEach((el) => (el.title = t(el.dataset.i18nTitle)));
  $('#search').placeholder = t('search');
  if (!audio.src) $('#nowTitle').textContent = t('nothingSelected');
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (sec) => { sec = Math.round(sec || 0); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); };
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9äöüß]+/g, ' ').trim();
const toast = (msg) => { const el = $('#toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 3000); };
const trackById = (id) => db.tracks.find((x) => x.id === id);
const q = () => norm($('#search').value);
const hay = new WeakMap();
const matches = (o, query) => {
  if (!query) return true;
  let h = hay.get(o);
  if (h === undefined) { h = norm([o.title, o.artist, o.genre, o.mood].join(' ')); hay.set(o, h); }
  return query.split(' ').every((w) => h.includes(w)); // every word must match, e.g. "angry rock"
};

// Custom input dialog (prompt() does not exist in Electron)
function ask(text, options) {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;background:#000a;display:grid;place-items:center;z-index:9';
    const box = document.createElement('div');
    box.style.cssText = 'background:#1f1f1f;padding:20px;border-radius:12px;min-width:320px;display:grid;gap:12px';
    const p = document.createElement('div'); p.textContent = text; box.append(p);
    const input = options ? document.createElement('select') : document.createElement('input');
    if (options) options.forEach((o, i) => { const op = document.createElement('option'); op.value = i; op.textContent = o; input.append(op); });
    box.append(input);
    const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const cancel = document.createElement('button'); cancel.textContent = t('cancel');
    const ok = document.createElement('button'); ok.textContent = t('ok'); ok.className = 'primary';
    row.append(cancel, ok); box.append(row); ov.append(box); document.body.append(ov); input.focus();
    const done = (v) => { ov.remove(); resolve(v); };
    cancel.onclick = () => done(null);
    ok.onclick = () => done(input.value);
    input.onkeydown = (e) => { if (e.key === 'Enter') ok.click(); if (e.key === 'Escape') cancel.click(); };
  });
}

// ---------- Rendering ----------
function renderSide() {
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $('#playlists').innerHTML = db.playlists.map((p) =>
    `<button data-view="pl:${esc(p.id)}" class="${view === 'pl:' + p.id ? 'active' : ''}">♫ ${esc(p.name)}</button>`).join('')
    || `<div class="muted" style="padding:4px 12px">${esc(t('noPlaylists'))}</div>`;
  $('#playlists').querySelectorAll('button').forEach((b) => (b.onclick = () => go(b.dataset.view)));
}

function trackTable(list, ctx) {
  if (!list.length) return `<div class="empty">${t('emptyLibrary')}</div>`;
  const cur = queue[qIndex];
  return `<table><thead><tr><th>#</th><th>${esc(t('colTitle'))}</th><th>${esc(t('colArtist'))}</th><th>${esc(t('colGenre'))}</th><th>${esc(t('colLength'))}</th><th></th></tr></thead><tbody>` +
    list.map((tr, i) => `<tr class="row ${cur === tr.id ? 'playing' : ''}" data-id="${esc(tr.id)}" data-i="${i}">
      <td class="muted">${i + 1}</td>
      <td>${esc(tr.title)}${tr.attribution ? ' <span class="badge" title="' + esc(tr.attribution) + '">' + esc(t('attribution')) + '</span>' : ''}</td>
      <td>${esc(tr.artist)}</td><td class="muted">${esc(tr.genre)}</td><td class="muted">${fmt(tr.duration)}</td>
      <td class="act">
        <button data-act="fav" class="fav ${tr.favorite ? 'on' : ''}" title="${esc(t('favorite'))}">${tr.favorite ? '♥' : '♡'}</button>
        <button data-act="addpl" title="${esc(t('addToPlaylist'))}">＋</button>
        <button data-act="folder" title="${esc(t('showInFolder'))}">📁</button>
        ${ctx.playlist ? `<button data-act="rmpl" title="${esc(t('removeFromPlaylist'))}">✕</button>` : `<button data-act="remove" title="${esc(t('removeFromLibrary'))}">🗑</button>`}
      </td></tr>`).join('') + '</tbody></table>';
}

function render() {
  applyStaticText();
  renderSide();
  const query = q();
  const c = $('#content'), tools = $('#tools');
  tools.innerHTML = '';
  let title = '';

  if (view === 'library' || view === 'favorites' || view.startsWith('pl:')) {
    let list = db.tracks, ctx = {};
    if (view === 'library') title = t('library');
    if (view === 'favorites') { title = t('favorites'); list = list.filter((x) => x.favorite); }
    if (view.startsWith('pl:')) {
      const p = db.playlists.find((x) => x.id === view.slice(3));
      if (!p) return go('library');
      title = p.name; ctx.playlist = p;
      list = p.trackIds.map(trackById).filter(Boolean);
      tools.innerHTML = `<button id="plPlay">${esc(t('playBtn'))}</button><button id="plRename">${esc(t('rename'))}</button><button id="plDelete">${esc(t('del'))}</button>`;
    } else if (view === 'library') {
      tools.innerHTML = `<span>${db.tracks.length} ${esc(t('songs'))}</span><button id="rescan">${esc(t('rescan'))}</button>`;
    }
    list = list.filter((x) => matches(x, query));
    c.innerHTML = trackTable(list, ctx);
    c.dataset.list = JSON.stringify(list.map((x) => x.id));
    c.dataset.pl = ctx.playlist ? ctx.playlist.id : '';
  }

  if (view === 'catalog') {
    title = t('catalog');
    tools.innerHTML = `<span>${esc(lastCatalogMsg)}</span><button id="refreshCat" class="primary">${esc(t('refresh'))}</button>`;
    const have = new Set(db.tracks.map((x) => norm(x.artist + ' ' + x.title)));
    const haveTitle = new Set(db.tracks.map((x) => norm(x.title)));
    const found = db.catalogCache.filter((s) => matches(s, query));
    const MAX_ROWS = 200; // keep the UI fast with thousands of songs
    const list = found.slice(0, MAX_ROWS);
    const notice = found.length > MAX_ROWS ? `<p class="muted">${esc(t('showingFirst', { n: MAX_ROWS, total: found.length }))}</p>` : '';
    c.innerHTML = `
      <details style="margin-bottom:16px"><summary class="muted" style="cursor:pointer">${esc(t('suggestSummary'))}</summary>
        <div class="form" style="margin-top:12px">
          <label>${esc(t('colTitle'))}<input type="text" id="sgTitle"></label>
          <label>${esc(t('colArtist'))}<input type="text" id="sgArtist"></label>
          <div class="line"><input type="text" id="sgGenre" placeholder="${esc(t('genrePh'))}"><input type="text" id="sgMood" placeholder="${esc(t('moodPh'))}"><input type="text" id="sgLength" placeholder="${esc(t('lengthPh'))}"></div>
          <div><button id="sgSend" class="primary">${esc(t('suggestSend'))}</button> <span class="muted">${esc(t('suggestHint'))}</span></div>
        </div></details>` + notice +
      (list.length ? `<table><thead><tr><th>${esc(t('colTitle'))}</th><th>${esc(t('colArtist'))}</th><th>${esc(t('colGenre'))}</th><th>${esc(t('colMood'))}</th><th>${esc(t('colLength'))}</th><th></th></tr></thead><tbody>` +
        list.map((s) => {
          const owned = have.has(norm((s.artist || '') + ' ' + (s.title || ''))) || haveTitle.has(norm(s.title));
          return `<tr class="row" data-ci="${db.catalogCache.indexOf(s)}"><td>${esc(s.title)}${s.attribution ? ' <span class="badge" title="' + esc(s.license || '') + '">' + esc(t('attribution')) + '</span>' : ''}</td><td>${esc(s.artist)}</td><td class="muted">${esc(s.genre)}</td><td class="muted">${esc(s.mood)}</td><td class="muted">${esc(s.length || s.duration)}</td>
          <td class="act">${owned ? `<span class="badge have">${esc(t('downloaded'))}</span>` : `<button data-act="wish">${esc(t('remember'))}</button>`}</td></tr>`;
        }).join('') + '</tbody></table>'
        : `<div class="empty">${db.catalogCache.length ? t('noResults') : t('catalogEmpty')}</div>`);
  }

  if (view === 'wishlist') {
    title = t('wishlist');
    const list = db.wishlist.filter((w) => matches(w, query));
    c.innerHTML = `
      <div class="form" style="margin-bottom:20px"><div class="line"><input type="text" id="wTitle" placeholder="${esc(t('colTitle'))}"><input type="text" id="wArtist" placeholder="${esc(t('colArtist'))}"><input type="text" id="wNote" placeholder="${esc(t('colNote'))}"><button id="wAdd" class="primary">${esc(t('wishAdd'))}</button></div></div>` +
      (list.length ? `<table><thead><tr><th>${esc(t('colTitle'))}</th><th>${esc(t('colArtist'))}</th><th>${esc(t('colNote'))}</th><th></th></tr></thead><tbody>` +
        list.map((w) => `<tr class="row" data-wid="${esc(w.id)}"><td>${esc(w.title)}</td><td>${esc(w.artist)}</td><td class="muted">${esc(w.note)}</td><td class="act"><button data-act="wdel">${esc(t('remove'))}</button></td></tr>`).join('') + '</tbody></table>'
        : `<div class="empty">${t('wishEmpty')}</div>`);
  }

  if (view === 'settings') {
    title = t('settings');
    const s = db.settings;
    c.innerHTML = `<div class="form">
      <label>${esc(t('language'))}
        <select id="sLang"><option value="en" ${lang() === 'en' ? 'selected' : ''}>English</option><option value="de" ${lang() === 'de' ? 'selected' : ''}>Deutsch</option></select></label>
      <label>${esc(t('downloadFolder'))}
        <div class="line"><input type="text" id="sFolder" value="${esc(s.downloadFolder)}" readonly><button id="sPick">${esc(t('change'))}</button></div></label>
      <label>${esc(t('owner'))}<input type="text" id="sOwner" value="${esc(s.owner)}"></label>
      <label>${esc(t('repo'))}<input type="text" id="sRepo" value="${esc(s.catalogRepo)}"></label>
      <label>${esc(t('branch'))}<input type="text" id="sBranch" value="${esc(s.branch)}"></label>
      <div><button id="sSave" class="primary">${esc(t('save'))}</button></div>
      <p class="muted">${esc(t('disclaimer'))}</p>
    </div>`;
  }

  $('#viewTitle').textContent = title;
}

function go(v) { view = v; $('#search').value = ''; render(); }
function reload(newDb) { if (newDb) db = newDb; render(); }

// ---------- Events ----------
document.querySelectorAll('nav button').forEach((b) => (b.onclick = () => go(b.dataset.view)));
$('#search').addEventListener('input', render);
$('#openLib').onclick = () => api.openAudioLibrary();
$('#newPlaylist').onclick = async () => {
  const name = await ask(t('namePlaylist'));
  if (name && name.trim()) reload(await api.playlist('create', { name: name.trim() }));
};

async function onClick(e) {
  const c = $('#content');
  const btn = e.target.closest('button');
  const row = e.target.closest('tr.row');

  if (btn && btn.dataset.act && row && row.dataset.id) {
    const id = row.dataset.id, tr = trackById(id);
    if (btn.dataset.act === 'fav') reload(await api.updateTrack(id, { favorite: !tr.favorite }));
    if (btn.dataset.act === 'folder') api.showInFolder(tr.path);
    if (btn.dataset.act === 'remove' && confirm(t('confirmRemove'))) reload(await api.removeTrack(id));
    if (btn.dataset.act === 'rmpl') reload(await api.playlist('removeTrack', { id: c.dataset.pl, trackId: id }));
    if (btn.dataset.act === 'addpl') {
      if (!db.playlists.length) return toast(t('createPlaylistFirst'));
      const n = await ask(t('whichPlaylist'), db.playlists.map((p) => p.name));
      if (n !== null) { reload(await api.playlist('add', { id: db.playlists[+n].id, trackId: id })); toast(t('added')); }
    }
    return;
  }
  if (btn && btn.dataset.act === 'wish') {
    const s = db.catalogCache[+row.dataset.ci];
    reload(await api.wishlist('add', { title: s.title, artist: s.artist, note: [s.genre, s.mood].filter(Boolean).join(', ') }));
    return toast(t('addedWishlist'));
  }
  if (btn && btn.dataset.act === 'wdel') return reload(await api.wishlist('delete', { id: row.dataset.wid }));

  if (row && row.dataset.id) { queue = JSON.parse(c.dataset.list); playAt(queue.indexOf(row.dataset.id)); }
  if (!btn) return;

  if (btn.id === 'rescan') { const r = await api.rescan(); reload(r.db); toast(r.added ? (r.added === 1 ? t('newSong') : t('newSongs', { n: r.added })) : t('noNewSongs')); }
  if (btn.id === 'refreshCat') {
    btn.disabled = true; btn.textContent = t('loading');
    const r = await api.refreshCatalog();
    db = r.db;
    lastCatalogMsg = r.ok ? t('catalogStatus', { count: r.count, fresh: r.fresh }) : t('offline') + ' (' + r.error + ')';
    if (!r.ok) toast(t('catalogFail') + r.error);
    render();
  }
  if (btn.id === 'sgSend') {
    const v = (id) => $(id).value.trim();
    if (!v('#sgTitle')) return toast(t('needTitle'));
    api.suggestSong({ title: v('#sgTitle'), artist: v('#sgArtist'), genre: v('#sgGenre'), mood: v('#sgMood'), length: v('#sgLength') });
  }
  if (btn.id === 'wAdd') {
    const title = $('#wTitle').value.trim();
    if (!title) return toast(t('needTitle'));
    reload(await api.wishlist('add', { title, artist: $('#wArtist').value.trim(), note: $('#wNote').value.trim() }));
  }
  if (btn.id === 'sPick') { const f = await api.pickFolder(); if (f) $('#sFolder').value = f; }
  if (btn.id === 'sSave') {
    reload(await api.saveSettings({ language: $('#sLang').value, downloadFolder: $('#sFolder').value, owner: $('#sOwner').value.trim(), catalogRepo: $('#sRepo').value.trim(), branch: $('#sBranch').value.trim() || 'main' }));
    toast(t('saved'));
  }
  if (btn.id === 'plPlay') { queue = JSON.parse(c.dataset.list); if (queue.length) playAt(0); }
  if (btn.id === 'plRename') { const n = await ask(t('newName')); if (n && n.trim()) reload(await api.playlist('rename', { id: view.slice(3), name: n.trim() })); }
  if (btn.id === 'plDelete' && confirm(t('confirmDeletePl'))) { reload(await api.playlist('delete', { id: view.slice(3) })); go('library'); }
}
// Buttons live both in the content area and in the header toolbar
$('#content').addEventListener('click', onClick);
$('#tools').addEventListener('click', onClick);

api.onLibraryChanged(async (n) => { db = await api.state(); render(); if (n) toast(n === 1 ? t('newSong') : t('newSongs', { n })); });

// ---------- Player ----------
function playAt(i) {
  if (i < 0 || i >= queue.length) return;
  qIndex = i;
  const tr = trackById(queue[i]);
  if (!tr) return;
  audio.src = 'yt-media://track/?id=' + encodeURIComponent(tr.id);
  audio.play();
  $('#nowTitle').textContent = tr.title;
  $('#nowArtist').textContent = tr.artist;
  $('#nowAttr').textContent = tr.attribution ? t('attributionPrefix') + tr.attribution.slice(0, 160) : '';
  render();
}
function next(auto) {
  if (!queue.length) return;
  if (shuffle) return playAt(Math.floor(Math.random() * queue.length));
  if (qIndex + 1 < queue.length) playAt(qIndex + 1);
  else if (repeat || !auto) playAt(0);
}
$('#play').onclick = () => { if (audio.src) (audio.paused ? audio.play() : audio.pause()); };
$('#next').onclick = () => next(false);
$('#prev').onclick = () => { if (audio.currentTime > 3) audio.currentTime = 0; else playAt(Math.max(0, qIndex - 1)); };
$('#shuffle').onclick = (e) => { shuffle = !shuffle; e.currentTarget.classList.toggle('on', shuffle); };
$('#repeat').onclick = (e) => { repeat = !repeat; e.currentTarget.classList.toggle('on', repeat); };
audio.onplay = () => ($('#play').textContent = '⏸');
audio.onpause = () => ($('#play').textContent = '▶');
audio.onended = () => next(true);
audio.ontimeupdate = () => {
  $('#cur').textContent = fmt(audio.currentTime);
  $('#dur').textContent = fmt(audio.duration);
  if (audio.duration) $('#seek').value = (audio.currentTime / audio.duration) * 1000;
};
$('#seek').oninput = (e) => { if (audio.duration) audio.currentTime = (e.target.value / 1000) * audio.duration; };
$('#volume').oninput = (e) => (audio.volume = e.target.value / 100);
audio.volume = 0.8;
document.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
  if (e.code === 'Space') { e.preventDefault(); $('#play').click(); }
});

(async () => {
  db = await api.state();
  render();
  // Load the catalog in the background on startup; keep the cached one if offline
  try {
    const r = await api.refreshCatalog();
    db = r.db;
    if (r.ok) lastCatalogMsg = t('catalogStatus', { count: r.count, fresh: r.fresh });
    render();
  } catch { /* offline: keep cache */ }
})();
