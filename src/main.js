const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const config = require('./config');

const AUDIO_EXT = ['.mp3', '.m4a', '.wav', '.ogg', '.flac', '.aac', '.opus'];
protocol.registerSchemesAsPrivileged([
  { scheme: 'yt-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, bypassCSP: true } }
]);

let win, audioWin, watcher;
let mm; // music-metadata (dynamisch geladen)

const dataFile = () => path.join(app.getPath('userData'), 'creatortunes.json');

const defaults = () => ({
  settings: {
    downloadFolder: app.getPath('downloads'),
    owner: config.owner,
    catalogRepo: config.catalogRepo,
    branch: config.branch,
    language: 'en'
  },
  tracks: [],      // heruntergeladene Songs
  playlists: [],   // {id, name, trackIds}
  wishlist: [],    // {id, title, artist, note}
  catalogCache: [] // letzter Stand des Katalogs
});

function load() {
  try {
    const d = JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
    const def = defaults();
    return { ...def, ...d, settings: { ...def.settings, ...(d.settings || {}) } };
  } catch { return defaults(); }
}
let db;
function save() {
  fs.mkdirSync(path.dirname(dataFile()), { recursive: true });
  fs.writeFileSync(dataFile(), JSON.stringify(db, null, 2));
}

const idFor = (p) => Buffer.from(p).toString('base64url');

async function readTrack(file) {
  const base = path.basename(file, path.extname(file));
  const t = { id: idFor(file), path: file, title: base, artist: '', genre: '', mood: '', duration: 0, favorite: false, attribution: '' };
  try {
    mm = mm || (await import('music-metadata'));
    const meta = await mm.parseFile(file, { duration: true });
    const c = meta.common;
    if (c.title) t.title = c.title;
    if (c.artist) t.artist = c.artist;
    if (c.genre && c.genre.length) t.genre = c.genre.join(', ');
    t.duration = meta.format.duration || 0;
    const comment = (c.comment || []).map((x) => (typeof x === 'string' ? x : x.text)).join(' ');
    // Pflicht-Angabe (Namensnennung) erkennen, falls im Kommentar/Copyright vorhanden
    const text = [comment, (c.copyright || '')].join(' ');
    if (/attribution|creative commons|cc by|namensnennung/i.test(text)) t.attribution = text.trim();
  } catch { /* Datei ohne lesbare Tags: Dateiname bleibt als Titel */ }
  return t;
}

function listAudio(dir) {
  try {
    return fs.readdirSync(dir).filter((f) => AUDIO_EXT.includes(path.extname(f).toLowerCase())).map((f) => path.join(dir, f));
  } catch { return []; }
}

async function scan() {
  const files = listAudio(db.settings.downloadFolder);
  let added = 0;
  const known = new Set(db.tracks.map((t) => t.path));
  for (const f of files) {
    if (known.has(f)) continue;
    // Nur Dateien aufnehmen, die zur Audio Library passen koennten: alle Audiodateien im Ordner
    db.tracks.push(await readTrack(f));
    added++;
  }
  const before = db.tracks.length;
  db.tracks = db.tracks.filter((t) => fs.existsSync(t.path));
  if (added || before !== db.tracks.length) save();
  return added;
}

function startWatch() {
  if (watcher) watcher.close();
  try {
    let timer;
    watcher = fs.watch(db.settings.downloadFolder, () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const n = await scan();
        if (n && win) win.webContents.send('library-changed', n);
      }, 1500);
    });
  } catch { /* Ordner nicht ueberwachbar */ }
}

function catalogUrl() {
  const s = db.settings;
  return `https://raw.githubusercontent.com/${s.owner}/${s.catalogRepo}/${s.branch}/${config.catalogFile}?t=${Date.now()}`;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200, height: 780, minWidth: 900, minHeight: 600,
    backgroundColor: '#121212', title: 'Creator Tunes',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(async () => {
  protocol.handle('yt-media', (req) => {
    const id = new URL(req.url).searchParams.get('id');
    const track = db.tracks.find((t) => t.id === id);
    if (!track) return new Response('not found', { status: 404 });
    return net.fetch(pathToFileURL(track.path).toString(), { headers: req.headers });
  });
  db = load();
  await scan();
  createWindow();
  startWatch();
});

app.on('window-all-closed', () => app.quit());

// ---------- IPC ----------
ipcMain.handle('state', () => db);

ipcMain.handle('rescan', async () => ({ added: await scan(), db }));

ipcMain.handle('update-track', (_e, id, patch) => {
  const t = db.tracks.find((x) => x.id === id);
  if (t) { Object.assign(t, patch); save(); }
  return db;
});

ipcMain.handle('remove-track', (_e, id) => {
  db.tracks = db.tracks.filter((t) => t.id !== id);
  db.playlists.forEach((p) => (p.trackIds = p.trackIds.filter((x) => x !== id)));
  save();
  return db;
});

ipcMain.handle('playlist', (_e, action, payload) => {
  if (action === 'create') db.playlists.push({ id: String(Date.now()), name: payload.name, trackIds: [] });
  if (action === 'rename') { const p = db.playlists.find((x) => x.id === payload.id); if (p) p.name = payload.name; }
  if (action === 'delete') db.playlists = db.playlists.filter((x) => x.id !== payload.id);
  if (action === 'add') { const p = db.playlists.find((x) => x.id === payload.id); if (p && !p.trackIds.includes(payload.trackId)) p.trackIds.push(payload.trackId); }
  if (action === 'removeTrack') { const p = db.playlists.find((x) => x.id === payload.id); if (p) p.trackIds = p.trackIds.filter((x) => x !== payload.trackId); }
  save();
  return db;
});

ipcMain.handle('wishlist', (_e, action, payload) => {
  if (action === 'add') db.wishlist.push({ id: String(Date.now()), title: payload.title, artist: payload.artist || '', note: payload.note || '' });
  if (action === 'delete') db.wishlist = db.wishlist.filter((w) => w.id !== payload.id);
  save();
  return db;
});

ipcMain.handle('save-settings', (_e, s) => {
  const folderChanged = s.downloadFolder && s.downloadFolder !== db.settings.downloadFolder;
  db.settings = { ...db.settings, ...s };
  save();
  if (folderChanged) { scan().then(() => { startWatch(); if (win) win.webContents.send('library-changed', 0); }); }
  return db;
});

ipcMain.handle('pick-folder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('refresh-catalog', async () => {
  try {
    const res = await net.fetch(catalogUrl());
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    const songs = Array.isArray(json) ? json : json.songs || [];
    const oldKeys = new Set(db.catalogCache.map((s) => s.id || `${s.artist}|${s.title}`));
    const fresh = songs.filter((s) => !oldKeys.has(s.id || `${s.artist}|${s.title}`)).length;
    db.catalogCache = songs;
    save();
    return { ok: true, count: songs.length, fresh, db };
  } catch (err) {
    return { ok: false, error: String(err.message || err), db };
  }
});

ipcMain.handle('suggest-song', (_e, s) => {
  const { owner, catalogRepo } = db.settings;
  const q = new URLSearchParams({
    template: 'song-suggestion.yml',
    title: `Suggest a song: ${s.title}`,
    'song-title': s.title || '',
    artist: s.artist || '',
    genre: s.genre || '',
    mood: s.mood || '',
    length: s.length || ''
  });
  shell.openExternal(`https://github.com/${owner}/${catalogRepo}/issues/new?${q}`);
});

ipcMain.handle('open-audio-library', () => {
  if (audioWin && !audioWin.isDestroyed()) { audioWin.focus(); return; }
  audioWin = new BrowserWindow({
    width: 1100, height: 800, title: 'YouTube Audio Library',
    webPreferences: { partition: 'persist:youtube', contextIsolation: true, nodeIntegration: false }
  });
  // Downloads aus diesem Fenster landen direkt im Download-Ordner der App
  audioWin.webContents.session.on('will-download', (_ev, item) => {
    item.setSavePath(path.join(db.settings.downloadFolder, item.getFilename()));
  });
  // Go straight to the Audio Library. If Studio still lands on the channel dashboard,
  // jump to the /music page of that channel once.
  let jumped = false;
  const jumpToMusic = (_e, url) => {
    if (jumped) return;
    const mt = /^https:\/\/studio\.youtube\.com\/channel\/([\w-]+)(?:\/(?:videos|dashboard|analytics)\b.*)?\/?$/.exec(url);
    if (mt && !url.includes('/music')) {
      jumped = true;
      audioWin.loadURL(`https://studio.youtube.com/channel/${mt[1]}/music`);
    }
  };
  audioWin.webContents.on('did-navigate', jumpToMusic);
  audioWin.webContents.on('did-navigate-in-page', jumpToMusic);
  audioWin.loadURL(config.audioLibraryUrl);
});

ipcMain.handle('open-external', (_e, url) => {
  if (/^https:\/\//.test(url)) shell.openExternal(url);
});

ipcMain.handle('show-in-folder', (_e, p) => shell.showItemInFolder(p));
