// Accès aux données : Supabase (partagé) si configuré, sinon mode démo local (navigateur).

const cfg = window.TP_CONFIG || {};
const BASE = (cfg.supabaseUrl || '').replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
const KEY = cfg.supabaseAnonKey || '';

export const isDemo = !(BASE && KEY);

/* ---------- Session (compte connecté) ---------- */

const SESSION_KEY = 'tp_session';
let session = null;
try { session = JSON.parse(localStorage.getItem(SESSION_KEY)); } catch { session = null; }

function setSession(s) {
  session = s && s.access_token ? {
    access_token: s.access_token,
    refresh_token: s.refresh_token,
    expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (Number(s.expires_in) || 3600),
    user: s.user ? { id: s.user.id, email: s.user.email } : (session && session.user) || null,
  } : null;
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(SESSION_KEY);
}
export function currentUser() { return session && session.user ? session.user : null; }

/* ---------- Appels HTTP Supabase ---------- */

function translateAuthError(msg) {
  const m = String(msg || '').toLowerCase();
  if (m.includes('invalid login')) return 'E-mail ou mot de passe incorrect.';
  if (m.includes('email not confirmed')) return 'Adresse e-mail non confirmée : cliquez sur le lien reçu par e-mail.';
  if (m.includes('already registered') || m.includes('already been registered')) return 'Un compte existe déjà avec cette adresse.';
  if (m.includes('password should be') || m.includes('weak')) return 'Mot de passe trop faible (6 caractères minimum).';
  if (m.includes('rate limit') || m.includes('too many')) return 'Trop de tentatives. Réessayez dans quelques minutes.';
  if (m.includes('signups not allowed') || m.includes('signup is disabled')) return 'Les inscriptions sont fermées.';
  if (m.includes('unable to validate email') || m.includes('invalid format')) return 'Adresse e-mail invalide.';
  if (m.includes('different from the old')) return 'Choisissez un mot de passe différent de l\'ancien.';
  return msg || 'Erreur inconnue';
}

async function request(path, { method = 'POST', body, auth = true } = {}) {
  const headers = { 'Content-Type': 'application/json', apikey: KEY };
  if (auth && session) {
    await ensureFresh();
    if (session) headers.Authorization = `Bearer ${session.access_token}`;
  }
  if (!headers.Authorization && KEY.startsWith('eyJ')) headers.Authorization = `Bearer ${KEY}`;
  let res;
  try {
    res = await fetch(`${BASE}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error('Impossible de joindre le serveur. Vérifiez votre connexion.');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    if (res.status === 401 && auth && session && path.startsWith('/rest/')) {
      setSession(null);
      throw new Error('Votre session a expiré. Reconnectez-vous.');
    }
    const msg = data && (data.message || data.msg || data.error_description || data.error);
    if (data && data.code === '42501') throw new Error('Connectez-vous pour effectuer cette action.');
    if (path.startsWith('/functions/') && res.status === 404) throw new Error('L\'envoi direct n\'est pas encore activé : la fonction « send-invitations » doit être déployée dans Supabase (voir README).');
    if (data && data.code === 'PGRST202') throw new Error('La base de données doit être mise à jour : exécutez les derniers scripts SQL (dossier supabase) dans Supabase.');
    throw new Error(path.startsWith('/auth/') ? translateAuthError(msg) : (msg || `Erreur serveur (${res.status})`));
  }
  return data;
}

let refreshing = null;
async function ensureFresh() {
  if (!session || session.expires_at - 60 > Date.now() / 1000) return;
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const data = await request('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: session.refresh_token }, auth: false });
        setSession(data);
      } catch {
        setSession(null);
      } finally {
        refreshing = null;
      }
    })();
  }
  await refreshing;
}

const rpc = (fn, args) => request(`/rest/v1/rpc/${fn}`, { body: args || {} });
const redirectUrl = () => location.href.split('#')[0];

const remoteAuth = {
  async signIn(email, password) {
    const data = await request('/auth/v1/token?grant_type=password', { body: { email, password }, auth: false });
    setSession(data);
    return currentUser();
  },
  async signUp(email, password) {
    const data = await request(`/auth/v1/signup?redirect_to=${encodeURIComponent(redirectUrl())}`, { body: { email, password }, auth: false });
    if (data && data.access_token) { setSession(data); return { confirmed: true }; }
    if (data && Array.isArray(data.identities) && data.identities.length === 0) throw new Error('Un compte existe déjà avec cette adresse.');
    return { confirmed: false };
  },
  async resetPassword(email) {
    await request(`/auth/v1/recover?redirect_to=${encodeURIComponent(redirectUrl())}`, { body: { email }, auth: false });
  },
  async updatePassword(password) {
    await request('/auth/v1/user', { method: 'PUT', body: { password } });
  },
  async signOut() {
    try { if (session) await request('/auth/v1/logout', {}); } catch { /* ignore */ }
    setSession(null);
  },
  /** Ouvre la session à partir des jetons renvoyés dans l'URL par un lien reçu par e-mail. */
  async fromUrlHash(params) {
    setSession({ access_token: params.get('access_token'), refresh_token: params.get('refresh_token'), expires_in: params.get('expires_in') });
    const user = await request('/auth/v1/user', { method: 'GET' });
    setSession({ ...session, user });
    return currentUser();
  },
};

const remote = {
  createPoll: (p) => rpc('create_poll', {
    p_title: p.title, p_description: p.description, p_author: p.author, p_options: p.options, p_settings: p.settings,
  }),
  getPoll: (id) => rpc('get_poll', { p_id: id }),
  myPolls: () => rpc('list_my_polls'),
  isSuper: () => rpc('am_i_super').catch(() => false),
  addVote: (pollId, v) => rpc('add_vote', { p_poll_id: pollId, p_name: v.name, p_choices: v.choices, p_comment: v.comment || '' }),
  updateVote: (voteId, token, v) => rpc('update_vote', { p_vote_id: voteId, p_token: token || '', p_name: v.name, p_choices: v.choices, p_comment: v.comment || '' }),
  deleteVote: (voteId, token) => rpc('delete_vote', { p_vote_id: voteId, p_token: token || '' }),
  adminCheck: (pollId, token) => rpc('admin_check', { p_id: pollId, p_token: token || '' }),
  adminUpdatePoll: (pollId, token, p) => rpc('admin_update_poll', {
    p_id: pollId, p_token: token || '', p_title: p.title, p_description: p.description, p_settings: p.settings, p_closed: p.closed,
  }),
  adminDeletePoll: (pollId, token) => rpc('admin_delete_poll', { p_id: pollId, p_token: token || '' }),
  adminSetOptions: (pollId, token, options, settings) => rpc('admin_set_options', { p_id: pollId, p_token: token || '', p_options: options, p_settings: settings }),
  // Invitations e-mail : l'envoi passe par la fonction serveur (la clé du prestataire n'est jamais dans le navigateur)
  async sendInvitations(pollId, emails) {
    try {
      return await request('/functions/v1/send-invitations', { body: { pollId, emails } });
    } catch (err) {
      if (/joindre le serveur/.test(err.message)) throw new Error('L\'envoi direct n\'est pas disponible : la fonction « send-invitations » n\'est pas encore déployée dans Supabase, ou la connexion a échoué.');
      throw err;
    }
  },
  openInvitation: (pollId, token) => rpc('open_invitation', { p_id: pollId, p_token: token }).catch(() => false),
  invitationStats: (pollId) => rpc('invitation_stats', { p_id: pollId }).catch(() => null),
};

/* ---------- Mode démo : même interface, stockage dans localStorage ---------- */

const DB_KEY = 'tp_demo_db';
const load = () => {
  try { return { polls: {}, votes: [], users: {}, ...JSON.parse(localStorage.getItem(DB_KEY)) }; } catch { return { polls: {}, votes: [], users: {} }; }
};
const save = (db) => localStorage.setItem(DB_KEY, JSON.stringify(db));
export function randomToken(bytes = 16) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}
function isClosed(p) {
  return p.closed || (p.settings && p.settings.deadline && p.settings.deadline < new Date().toISOString().slice(0, 10));
}
function canAdmin(p, token) {
  if (!p) return false;
  const u = currentUser();
  if (p.owner_id) return !!u && u.id === p.owner_id;
  return !!token && p.admin_token === token;
}
function canEdit(db, vote, token) {
  const poll = db.polls[vote.poll_id];
  if (canAdmin(poll, token)) return 'admin';
  const u = currentUser();
  if (u && vote.user_id === u.id && poll && !isClosed(poll)) return 'owner';
  if (token && vote.edit_token === token && poll && !isClosed(poll)) return 'owner';
  return null;
}
const later = (fn) => new Promise((resolve, reject) => setTimeout(() => { try { resolve(fn()); } catch (e) { reject(e); } }, 60));
const demoSession = (u) => setSession({ access_token: 'demo', refresh_token: 'demo', expires_in: 10 ** 9, user: { id: u.id, email: u.email } });

const localAuth = {
  signIn: (email, password) => later(() => {
    const u = load().users[email.toLowerCase()];
    if (!u || u.password !== password) throw new Error('E-mail ou mot de passe incorrect.');
    demoSession(u);
    return currentUser();
  }),
  signUp: (email, password) => later(() => {
    const db = load();
    const k = email.toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Adresse e-mail invalide.');
    if (db.users[k]) throw new Error('Un compte existe déjà avec cette adresse.');
    if (password.length < 6) throw new Error('Mot de passe trop faible (6 caractères minimum).');
    db.users[k] = { id: randomToken(8), email, password };
    save(db);
    demoSession(db.users[k]);
    return { confirmed: true };
  }),
  resetPassword: () => later(() => { throw new Error('Indisponible en mode démonstration.'); }),
  updatePassword: () => later(() => { throw new Error('Indisponible en mode démonstration.'); }),
  signOut: () => later(() => setSession(null)),
  fromUrlHash: () => later(() => currentUser()),
};

const local = {
  createPoll: (p) => later(() => {
    const u = currentUser();
    if (!u) throw new Error('Connectez-vous pour créer un sondage');
    const db = load();
    const id = randomToken(5);
    db.polls[id] = { id, owner_id: u.id, admin_token: randomToken(16), title: p.title, description: p.description, author: p.author, options: p.options, settings: p.settings, closed: false, created_at: new Date().toISOString() };
    save(db);
    return { id };
  }),
  getPoll: (id) => later(() => {
    const db = load();
    const p = db.polls[id];
    if (!p) return null;
    const { admin_token, owner_id, ...pub } = p;
    const u = currentUser();
    pub.votes = db.votes.filter((v) => v.poll_id === id).map(({ edit_token, poll_id, user_id, ...v }) => ({ ...v, mine: !!u && user_id === u.id }));
    return pub;
  }),
  myPolls: () => later(() => {
    const u = currentUser();
    if (!u) return [];
    const db = load();
    return Object.values(db.polls).filter((p) => p.owner_id === u.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((p) => ({ id: p.id, title: p.title, created_at: p.created_at, closed: isClosed(p), votes: db.votes.filter((v) => v.poll_id === p.id).length }));
  }),
  isSuper: () => later(() => false),
  addVote: (pollId, v) => later(() => {
    const db = load();
    const p = db.polls[pollId];
    if (!p) throw new Error('Sondage introuvable');
    if (isClosed(p)) throw new Error('Ce sondage est clos');
    const norm = (n) => String(n || '').trim().replace(/\s+/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (db.votes.some((x) => x.poll_id === pollId && norm(x.name) === norm(v.name))) throw new Error('Ce nom a déjà répondu à ce sondage');
    const u = currentUser();
    if (u && db.votes.some((x) => x.poll_id === pollId && x.user_id === u.id)) throw new Error('Vous avez déjà répondu à ce sondage : modifiez votre réponse existante');
    const vote = { id: randomToken(8), poll_id: pollId, user_id: u ? u.id : null, name: v.name.trim(), choices: v.choices, comment: v.comment || '', edit_token: randomToken(16), created_at: new Date().toISOString() };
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
  adminCheck: (pollId, token) => later(() => canAdmin(load().polls[pollId], token)),
  adminUpdatePoll: (pollId, token, u) => later(() => {
    const db = load();
    const p = db.polls[pollId];
    if (!canAdmin(p, token)) throw new Error('Seul le créateur du sondage peut l\'administrer');
    Object.assign(p, { title: u.title, description: u.description, settings: u.settings, closed: !!u.closed });
    save(db);
    return true;
  }),
  adminSetOptions: (pollId, token, options, settings) => later(() => {
    const db = load();
    const p = db.polls[pollId];
    if (!canAdmin(p, token)) throw new Error('Seul le créateur du sondage peut l\'administrer');
    const hasVotes = db.votes.some((v) => v.poll_id === pollId);
    const same = (a, b) => JSON.stringify(a, Object.keys(a).sort()) === JSON.stringify(b, Object.keys(b).sort());
    if (hasVotes && !p.options.every((o) => options.some((n) => n.id === o.id && same(n, o)))) {
      throw new Error('Des participants ont déjà répondu : les créneaux existants ne peuvent plus être modifiés.');
    }
    p.options = options;
    p.settings = settings;
    save(db);
    return true;
  }),
  adminDeletePoll: (pollId, token) => later(() => {
    const db = load();
    const p = db.polls[pollId];
    if (!canAdmin(p, token)) throw new Error('Seul le créateur du sondage peut le supprimer');
    delete db.polls[pollId];
    db.votes = db.votes.filter((v) => v.poll_id !== pollId);
    save(db);
    return true;
  }),
  sendInvitations: () => later(() => { throw new Error('Envoi d\'e-mails indisponible en mode démonstration.'); }),
  openInvitation: () => Promise.resolve(false),
  invitationStats: () => Promise.resolve(null),
};

export const api = isDemo ? local : remote;
export const auth = isDemo ? localAuth : remoteAuth;
