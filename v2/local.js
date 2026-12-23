// A private, device-only overlay. Public snapshots are never edited in place.
const key = 'monaco.local.v1';
const read = () => JSON.parse(localStorage.getItem(key) || 'null') ?? { spots: [], saved: [] };
const write = state => localStorage.setItem(key, JSON.stringify(state));
export const profile = () => read().user;
const stamp = (back = 0) => new Date(Date.now() - back * 86400000).toLocaleString('sv-SE', {timeZone:'Europe/Monaco'});
const urls = new Map();

// Store large files as blobs, not base64 strings in localStorage.
function media(run) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('monaco.local.media', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files', { keyPath:'id', autoIncrement:true });
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result, tx = db.transaction('files', 'readwrite');
      const result = run(tx.objectStore('files'));
      tx.oncomplete = () => resolve(result?.result);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}
export async function addMedia(spot, file, {date, place, video}) {
  const s = read();
  if (!s.active) throw new Error('Open your local profile first.');
  const row = {spot, file, visto_il:date, luogo:place, tipo:video ? 'video' : 'image', autore:s.user.name, creato_il:stamp()};
  await media(store => store.add(row));
}
async function spots() {
  const res = await fetch('/data/spots.json');
  if (!res.ok) throw new Error('Map data unavailable');
  const base = await res.json(), s = read();
  const list = [...s.spots.map(a => ({...a, modificabile:!!s.active, media:[]})), ...base];
  if (!s.user) return list;
  const files = await media(store => store.getAll());
  const cutoff = stamp(89).slice(0,10), keep = new Set();
  for (const {id,spot,file,...m} of files) {
    const a = list.find(x => x.id === spot);
    if (!a || (!m.luogo && m.visto_il < cutoff)) {
      await media(store => store.delete(id));
      continue;
    }
    keep.add(id);
    if (!urls.has(id)) urls.set(id, URL.createObjectURL(file));
    const url = urls.get(id);
    const anteprima = m.tipo === 'video' ? '/v2/video.svg' : url;
    a.media.unshift({...m, id:1000000 + id, url, anteprima, modificabile:!!s.active});
    if (!m.luogo && m.visto_il > a.ultimo_avvistamento) a.ultimo_avvistamento = m.visto_il;
  }
  for (const [id,url] of urls) if (!keep.has(id)) { URL.revokeObjectURL(url); urls.delete(id); }
  return list;
}

// Match the data shapes the public frontend expects; never send changes to production.
export async function localRequest(path, method='GET', body={}) {
  const s = read();
  if (path === '/api/auth/get-session') return {user:s.active ? s.user : null};
  if (path === '/api/gara' && method === 'GET') return (await fetch('/data/contest.json')).json();
  if (path === '/api/avvistamenti' && method === 'GET') return spots();
  if (path === '/profile') {
    const name = body.name.trim();
    if (name.length < 2 || name.length > 40) throw new Error('Choose a name of 2–40 characters.');
    s.user ??= {id:'local', name};
    s.active = true;
    return write(s);
  }
  if (!s.active) throw new Error('Open your local profile first.');
  if (path === '/api/auth/sign-out') { s.active = false; return write(s); }
  if (path === '/api/auth/delete-user') {
    await media(store => store.clear());
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
    return localStorage.removeItem(key);
  }
  if (path === '/api/io') return {admin:false};
  if (path === '/api/proposte' && method === 'GET') return [];
  if (path === '/api/salvati') {
    if (method === 'GET') return s.saved;
    const old = s.saved.find(x => x.id === body.id);
    s.saved = s.saved.filter(x => x.id !== body.id);
    if (method === 'POST') s.saved.push({id:body.id, salvato:old?.salvato ?? stamp(), visto:stamp()});
    return write(s);
  }
  if (path === '/api/avvistamenti' && method === 'POST') {
    const a = {...body, id:Date.now(), autore:s.user.name, utente_id:s.user.id, creato_il:stamp(), ultimo_avvistamento:body.visto_il};
    s.spots.unshift(a);
    write(s);
    return a;
  }
  const id = Number(path.split('/').pop());
  if (path.startsWith('/api/avvistamenti/') && s.spots.some(x => x.id === id)) {
    if (method === 'DELETE') {
      s.spots = s.spots.filter(x => x.id !== id);
      s.saved = s.saved.filter(x => x.id !== id);
    } else if (method === 'PUT') {
      Object.assign(s.spots.find(x => x.id === id), body, {ultimo_avvistamento:body.visto_il});
    }
    return write(s);
  }
  if (path.startsWith('/api/media/') && method === 'DELETE' && id > 1000000) return media(store => store.delete(id - 1000000));
  throw new Error('This action is only available on the live community map.');
}
