// Fonction Supabase « send-invitations » : envoie les invitations e-mail d'un sondage.
// La clé du prestataire d'envoi reste côté serveur (secrets Supabase), jamais dans le navigateur.
//
// Secrets à définir (Edge Functions → Secrets) :
//   MAIL_PROVIDER     brevo (par défaut) ou resend
//   MAIL_API_KEY      clé API du prestataire
//   MAIL_FROM_EMAIL   adresse d'expédition validée chez le prestataire
//   MAIL_FROM_NAME    nom d'expéditeur (facultatif, « Tous Présents » par défaut)
//   SITE_URL          adresse du site (facultatif)
//   ALLOWED_ORIGIN    origine autorisée pour les appels (facultatif, SITE_URL par défaut)
// SUPABASE_URL et SUPABASE_ANON_KEY sont fournis automatiquement par Supabase.

const env = (k, d = '') => (Deno.env.get(k) || d).trim();
const SITE_URL = env('SITE_URL', 'https://poulainsteph-ia-ne.github.io/tous-presents/').replace(/#.*$/, '').replace(/\/?$/, '/');
const ALLOWED_ORIGIN = env('ALLOWED_ORIGIN', new URL(SITE_URL).origin);
const SUPABASE_URL = env('SUPABASE_URL');
const SUPABASE_ANON_KEY = env('SUPABASE_ANON_KEY');

const cors = {
  'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  Vary: 'Origin',
};
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

/** Appel d'une fonction SQL au nom de l'utilisateur connecté (ses droits s'appliquent). */
async function rpc(authHeader, fn, args) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error((data && (data.message || data.hint)) || `Erreur ${res.status}`);
    err.status = res.status === 401 || data?.code === '42501' ? 403 : 400;
    throw err;
  }
  return data;
}

async function currentUserEmail(authHeader) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: authHeader } });
  if (!res.ok) return null;
  const u = await res.json().catch(() => null);
  return u && u.email ? String(u.email) : null;
}

/** Envoi d'un message via le prestataire configuré. */
async function sendMail({ to, subject, html, text, replyTo }) {
  const provider = env('MAIL_PROVIDER', 'brevo').toLowerCase();
  const key = env('MAIL_API_KEY');
  const fromEmail = env('MAIL_FROM_EMAIL');
  const fromName = env('MAIL_FROM_NAME', 'Tous Présents');
  if (!key || !fromEmail) throw new Error('Service d\'envoi non configuré (MAIL_API_KEY, MAIL_FROM_EMAIL)');
  let res;
  if (provider === 'resend') {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: `${fromName} <${fromEmail}>`, to: [to], subject, html, text, ...(replyTo ? { reply_to: replyTo } : {}) }),
    });
  } else {
    res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ sender: { name: fromName, email: fromEmail }, to: [{ email: to }], subject, htmlContent: html, textContent: text, ...(replyTo ? { replyTo: { email: replyTo } } : {}) }),
    });
  }
  if (!res.ok) throw new Error(`Prestataire d'envoi : erreur ${res.status} ${(await res.text()).slice(0, 200)}`);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Méthode non autorisée' });
  const authHeader = req.headers.get('Authorization') || '';
  if (!/^Bearer\s+\S+/.test(authHeader)) return reply(401, { error: 'Connectez-vous pour envoyer des invitations' });

  let body;
  try { body = await req.json(); } catch { return reply(400, { error: 'Requête invalide' }); }
  const pollId = String(body?.pollId || '');
  const emails = Array.isArray(body?.emails) ? body.emails.map((e) => String(e)).slice(0, 51) : [];
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(pollId)) return reply(400, { error: 'Sondage invalide' });

  try {
    const poll = await rpc(authHeader, 'get_poll', { p_id: pollId });
    if (!poll) return reply(404, { error: 'Sondage introuvable' });
    // Contrôle des droits et des limites anti-abus, création des jetons individuels
    const invites = await rpc(authHeader, 'create_invitations', { p_id: pollId, p_emails: emails });
    const replyTo = await currentUserEmail(authHeader);
    const pollUrl = `${SITE_URL}#/s/${encodeURIComponent(pollId)}`;

    const sent = []; const failed = []; const errors = [];
    for (const inv of invites) {
      const data = invitationData(poll, {
        pollUrl: `${pollUrl}?i=${encodeURIComponent(inv.token)}`,
        siteUrl: SITE_URL,
        logoUrl: `${SITE_URL}img/logo.png`,
      });
      try {
        await sendMail({ to: inv.email, subject: data.subject, html: renderInvitationHtml(data), text: renderInvitationText(data), replyTo });
        sent.push(inv.token);
      } catch (err) {
        failed.push(inv.token);
        errors.push(err.message);
      }
    }
    if (sent.length) await rpc(authHeader, 'mark_invitations', { p_tokens: sent, p_status: 'sent' });
    if (failed.length) await rpc(authHeader, 'mark_invitations', { p_tokens: failed, p_status: 'failed' });
    const unique = new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean)).size;
    return reply(failed.length && !sent.length ? 502 : 200, {
      sent: sent.length,
      failed: failed.length,
      skipped: Math.max(0, unique - invites.length),
      error: failed.length ? errors[0] : undefined,
    });
  } catch (err) {
    return reply(err.status || 500, { error: err.message || 'Erreur inattendue' });
  }
});
