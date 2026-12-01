// Accès aux données : Supabase (partagé) si configuré, sinon mode démo local (navigateur).

const cfg = window.TP_CONFIG || {};
const BASE = (cfg.supabaseUrl || '').replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
const KEY = cfg.supabaseAnonKey || '';

export const isDemo = !(BASE && KEY);

async function rpc(fn, args) {
  const headers = { 'Content-Type': 'application/json', apikey: KEY };
  if (KEY.startsWith('eyJ')) headers.Authorization = `Bearer ${KEY}`;
  let res;
  try {
    res = await fetch(`${BASE}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(args) });
  } catch {
    throw new Error('Impossible de joindre le serveur. Vérifiez votre connexion.');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error((data && data.message) || `Erreur serveur (${res.status})`);
  return data;
}

const remote = {
  createPoll: (p) => rpc('create_poll', {
    p_title: p.title, p_description: p.description, p_author: p.author, p_options: p.options, p_settings: p.settings,
  }),
  getPoll: (id) => rpc('get_poll', { p_id: id }),
  addVote: (pollId, v) => rpc('add_vote', { p_poll_id: pollId, p_name: v.name, p_choices: v.choices, p_comment: v.comment || '' }),
  updateVote: (voteId, token, v) => rpc('update_vote', { p_vote_id: voteId, p_token: token, p_name: v.name, p_choices: v.choices, p_comment: v.comment || '' }),
  deleteVote: (voteId, token) => rpc('delete_vote', { p_vote_id: voteId, p_token: token }),
  adminCheck: (pollId, token) => rpc('admin_check', { p_id: pollId, p_token: token }),
  adminUpdatePoll: (pollId, token, p) => rpc('admin_update_poll', {
    p_id: pollId, p_token: token, p_title: p.title, p_description: p.description, p_settings: p.settings, p_closed: p.closed,
  }),
  adminDeletePoll: (pollId, token) => rpc('admin_delete_poll', { p_id: pollId, p_token: token }),
};

/* ---------- Mode démo : même interface, stockage dans localStorage ---------- */

const DB_KEY = 'tp_demo_db';
const load = () => { try { return JSON.parse(localStorage.getItem(DB_KEY)) || { polls: {}, votes: [] }; } catch { return { polls: {}, votes: [] }; } };
const save = (db) => localStorage.setItem(DB_KEY, JSON.stringify(db));
export function randomToken(bytes = 16) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}
function isClosed(p) {
  return p.closed || (p.settings && p.settings.deadline && p.settings.deadline < new Date().toISOString().slice(0, 10));
}
function canEdit(db, vote, token) {
  const poll = db.polls[vote.poll_id];
  if (poll && poll.admin_token === token) return 'admin';
  if (vote.edit_token === token && poll && !isClosed(poll)) return 'owner';
  return null;
}
const later = (fn) => new Promise((resolve, reject) => setTimeout(() => { try { resolve(fn()); } catch (e) { reject(e); } }, 60));

const local = {
  createPoll: (p) => later(() => {
    const db = load();
    const id = randomToken(5);
    const admin_token = randomToken(16);
    db.polls[id] = { id, admin_token, title: p.title, description: p.description, author: p.author, options: p.options, settings: p.settings, closed: false, created_at: new Date().toISOString() };
    save(db);
    return { id, admin_token };
  }),
  getPoll: (id) => later(() => {
    const db = load();
    const p = db.polls[id];
    if (!p) return null;
    const { admin_token, ...pub } = p;
    pub.votes = db.votes.filter((v) => v.poll_id === id).map(({ edit_token, poll_id, ...v }) => v);
    return pub;
  }),
  addVote: (pollId, v) => later(() => {
    const db = load();
    const p = db.polls[pollId];
    if (!p) throw new Error('Sondage introuvable');
    if (isClosed(p)) throw new Error('Ce sondage est clos');
    const vote = { id: randomToken(8), poll_id: pollId, name: v.name.trim(), choices: v.choices, comment: v.comment || '', edit_token: randomToken(16), created_at: new Date().toISOString() };
    db.votes.push(vote);
    save(db);
    return { id: vote.id, edit_token: vote.edit_token };
  }),
  updateVote: (voteId, token, v) => later(() => {
    const db = load();
    const vote = db.votes.find((x) => x.id === voteId);
    if (!vote || !canEdit(db, vote, token)) throw new Error('Modification non autorisée');
    Object.assign(vote, { name: v.name.trim(), choices: v.choices, comment: v.comment || '' });
    save(db);
    return true;
  }),
  deleteVote: (voteId, token) => later(() => {
    const db = load();
    const vote = db.votes.find((x) => x.id === voteId);
    if (!vote || !canEdit(db, vote, token)) throw new Error('Suppression non autorisée');
    db.votes = db.votes.filter((x) => x.id !== voteId);
    save(db);
    return true;
  }),
  adminCheck: (pollId, token) => later(() => {
    const p = load().polls[pollId];
    return !!p && p.admin_token === token;
  }),
  adminUpdatePoll: (pollId, token, u) => later(() => {
    const db = load();
    const p = db.polls[pollId];
    if (!p || p.admin_token !== token) throw new Error('Accès administrateur refusé');
    Object.assign(p, { title: u.title, description: u.description, settings: u.settings, closed: !!u.closed });
    save(db);
    return true;
  }),
  adminDeletePoll: (pollId, token) => later(() => {
    const db = load();
    const p = db.polls[pollId];
    if (!p || p.admin_token !== token) throw new Error('Accès administrateur refusé');
    delete db.polls[pollId];
    db.votes = db.votes.filter((v) => v.poll_id !== pollId);
    save(db);
    return true;
  }),
};

export const api = isDemo ? local : remote;
