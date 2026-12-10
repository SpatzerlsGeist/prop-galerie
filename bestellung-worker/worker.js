// YouTool Katalog: Bestellungen an Discord weiterreichen.
// Läuft als Cloudflare Worker. Die Webhook-Adresse liegt als geheime Variable
// DISCORD_WEBHOOK in Cloudflare, NICHT in diesem Code und nicht in der Galerie.
//
// Variablen (Cloudflare → Worker → Settings → Variables):
//   DISCORD_WEBHOOK  (Secret)  Webhook-URL des Bestell-Kanals
//   PROP_SCHLUESSEL  (Secret)  Inhalt von prop_fotobox/daten/prop_schluessel.txt
//                              (die Galerie enthält keine Spawnnamen, nur verschlüsselte Tokens)
//   GALERIE          (Text)    https://spatzerlsgeist.github.io/prop-galerie
//   ERLAUBT          (Text)    https://spatzerlsgeist.github.io   (Herkunft, die bestellen darf)

const PRO_STUNDE = 5;          // Bestellungen je Absender und Stunde
const MAX_TEXT = 700;          // wie in YouTool
const zaehler = new Map();     // einfache Sperre gegen Spam (je Worker-Instanz)

let propCache = { zeit: 0, tokens: null, gesperrt: null };
async function bekannteProps(galerie) {
  if (propCache.tokens && Date.now() - propCache.zeit < 10 * 60 * 1000) return propCache;
  const tokens = new Map();   // token -> id
  const gesperrt = new Set(); // ids, die nur gezeigt werden (nicht über YouTool bestellbar)
  const liste = async (datei) => {
    const r = await fetch(`${galerie}/${datei}`, { cf: { cacheTtl: 600 } });
    const t = await r.text();
    return JSON.parse(t.slice(t.indexOf('['), t.lastIndexOf(']') + 1));
  };
  try { for (const f of await liste('fotoliste.js')) if (f && f.token) tokens.set(f.token, f.id); } catch {}
  const imShop = new Set();  // ids, die es schon im Laden gibt (kaufbar)
  try { for (const p of await liste('props.js')) { if (p && p.nichtBestellbar) gesperrt.add(p.id); else if (p && p.kaufbar) imShop.add(p.id); } } catch {}
  propCache = { zeit: Date.now(), tokens, gesperrt, imShop };
  return propCache;
}

// Token -> Spawnname (AES-256-GCM, Schlüssel = SHA-256("aes:" + PROP_SCHLUESSEL))
const b64 = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((t.length + 3) % 4)), (c) => c.charCodeAt(0));
async function spawnAus(token, geheim) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('aes:' + geheim));
  const k = await crypto.subtle.importKey('raw', h, 'AES-GCM', false, ['decrypt']);
  const roh = b64(token);
  const klar = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: roh.slice(0, 12) }, k, roh.slice(12));
  return new TextDecoder().decode(klar);
}

// ---------------------------------------------------------------- Interner Zugang (Google-Login)
// Wer in der Fotobox unter "Zugang" mit seiner E-Mail eingetragen ist, bekommt nach dem
// Google-Login die Spawnnamen. Die Liste liegt nur als Prüfsummen in zugang.js (keine E-Mails im Git).
let googleKeys = { zeit: 0, keys: null };
async function googleSchluessel() {
  if (googleKeys.keys && Date.now() - googleKeys.zeit < 3600e3) return googleKeys.keys;
  const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  googleKeys = { zeit: Date.now(), keys: (await r.json()).keys || [] };
  return googleKeys.keys;
}
const b64json = (t) => JSON.parse(new TextDecoder().decode(b64(t)));
async function pruefeGoogle(jwt, clientId) {
  const teile = String(jwt || '').split('.');
  if (teile.length !== 3) throw new Error('kein Token');
  const kopf = b64json(teile[0]), daten = b64json(teile[1]);
  if (kopf.alg !== 'RS256') throw new Error('alg');
  const jwk = (await googleSchluessel()).find((k) => k.kid === kopf.kid);
  if (!jwk) throw new Error('kid');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64(teile[2]), new TextEncoder().encode(teile[0] + '.' + teile[1]));
  if (!ok) throw new Error('Signatur');
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(daten.iss)) throw new Error('iss');
  if (daten.aud !== clientId) throw new Error('aud');
  if (!daten.exp || daten.exp * 1000 < Date.now()) throw new Error('abgelaufen');
  if (!daten.email || daten.email_verified !== true) throw new Error('E-Mail nicht bestätigt');
  return String(daten.email).toLowerCase();
}
async function mailPruefsumme(mail, geheim) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(geheim), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('mail:' + mail));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function intern(d, env, galerie, antwort) {
  let zugang;
  try {
    const t = await (await fetch(`${galerie}/zugang.js`, { cf: { cacheTtl: 60 } })).text();
    zugang = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
  } catch { return antwort(500, { fehler: 'Zugangsliste nicht lesbar' }); }
  if (!zugang || !zugang.client) return antwort(400, { fehler: 'Login ist nicht eingerichtet' });
  let mail;
  try { mail = await pruefeGoogle(d.credential, zugang.client); } catch (e) { return antwort(401, { fehler: 'Anmeldung ungültig (' + e.message + ')' }); }
  if (!(zugang.h || []).includes(await mailPruefsumme(mail, env.PROP_SCHLUESSEL))) return antwort(403, { fehler: `${mail} ist nicht freigeschaltet` });
  const props = await bekannteProps(galerie);
  const spawns = {};
  for (const [token, id] of props.tokens) { try { spawns[id] = await spawnAus(token, env.PROP_SCHLUESSEL); } catch {} }
  return antwort(200, { ok: true, mail, spawns });
}

const kurz = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const ohneMention = (s) => s.replace(/@(everyone|here)/gi, '@​$1').replace(/<@[!&]?\d+>/g, '[Erwähnung]');

export default {
  async fetch(req, env) {
    const herkunft = req.headers.get('Origin') || '';
    const erlaubt = (env.ERLAUBT || '').split(',').map((s) => s.trim()).filter(Boolean);
    const ok = erlaubt.includes(herkunft);
    const kopf = {
      'Access-Control-Allow-Origin': ok ? herkunft : (erlaubt[0] || ''),
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Content-Type': 'application/json; charset=utf-8',
    };
    const antwort = (code, obj) => new Response(JSON.stringify(obj), { status: code, headers: kopf });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: kopf });
    if (req.method !== 'POST') return antwort(405, { fehler: 'Nur POST' });
    if (!ok) return antwort(403, { fehler: 'Nicht erlaubt' });
    if (!env.PROP_SCHLUESSEL) return antwort(500, { fehler: 'Worker nicht fertig eingerichtet' });
    if (new URL(req.url).pathname.replace(/\/+$/, '').endsWith('/intern')) {
      let d; try { d = await req.json(); } catch { return antwort(400, { fehler: 'Ungültige Daten' }); }
      return intern(d, env, (env.GALERIE || '').replace(/\/+$/, ''), antwort);
    }
    if (!env.DISCORD_WEBHOOK) return antwort(500, { fehler: 'Worker nicht fertig eingerichtet' });

    let d;
    try { d = await req.json(); } catch { return antwort(400, { fehler: 'Ungültige Daten' }); }
    if (d.website) return antwort(200, { ok: true }); // Honigtopf-Feld: Bots füllen es aus

    const ip = req.headers.get('CF-Connecting-IP') || 'x';
    const jetzt = Date.now();
    const liste = (zaehler.get(ip) || []).filter((t) => jetzt - t < 3600e3);
    if (liste.length >= PRO_STUNDE) return antwort(429, { fehler: 'Zu viele Bestellungen. Bitte später nochmal.' });

    const name = kurz(d.name, 60);
    const kontakt = kurz(d.kontakt, 60);
    const wunsch = ohneMention(kurz(d.wunsch, MAX_TEXT));
    const token = kurz(d.token, 200);
    const menge = Math.max(1, Math.min(99, parseInt(d.menge, 10) || 1));
    if (!name) return antwort(400, { fehler: 'Bitte deinen IC-Namen angeben.' });
    if (!/^[A-Za-z0-9_-]{20,200}$/.test(token)) return antwort(400, { fehler: 'Unbekanntes Prop.' });

    const galerie = (env.GALERIE || '').replace(/\/+$/, '');
    const props = await bekannteProps(galerie);
    if (props.tokens.size && !props.tokens.has(token)) return antwort(400, { fehler: 'Dieses Prop gibt es in der Galerie nicht.' });
    if (props.gesperrt.has(props.tokens.get(token))) return antwort(400, { fehler: 'Dieses Prop kann nicht über YouTool bestellt werden.' });
    if (props.imShop && props.imShop.has(props.tokens.get(token))) return antwort(400, { fehler: 'Das gibt es schon fertig bei YouTool. Schau dich in unserem Shop um!' });
    let spawn;
    try { spawn = (await spawnAus(token, env.PROP_SCHLUESSEL)).toLowerCase(); } catch { return antwort(400, { fehler: 'Unbekanntes Prop.' }); }
    if (!/^[a-z0-9_]+$/.test(spawn)) return antwort(400, { fehler: 'Unbekanntes Prop.' });

    const bez = ohneMention(kurz(d.bezeichnung, 80)) || spawn;
    const kategorie = ohneMention(kurz(d.kategorie, 40)) || 'Sonstiges';
    // gleicher Aufbau wie die Bestellungen aus dem Spiel (YouTool Bestellsystem)
    // Bild aus der eigenen Galerie (Plebmasters kennt die Kauf-Props nicht)
    const bildUrl = galerie && String(d.bild || '').startsWith(`${galerie}/bilder/`) ? kurz(d.bild, 300) : '';
    const embed = {
      title: '🛋️ Neue YouTool-Bestellung',
      color: 0xf0a020,
      fields: [
        { name: '🙋 Besteller', value: ohneMention(name) + (kontakt ? ` (Kontakt: ${ohneMention(kontakt)})` : '') },
        { name: '🗂️ Kategorie', value: kategorie },
        { name: '🛋️ Möbelstück', value: `${menge > 1 ? menge + '× ' : ''}${bez === spawn ? '' : bez + ' '}(\`${spawn}\`)` },
        { name: '📝 Beschreibung / Wünsche', value: wunsch || '–' },
        { name: '🔗 Bild', value: bildUrl ? `[Foto ansehen](${bildUrl})` : (galerie ? `[Zur Galerie](${galerie}/)` : '–') },
      ],
      thumbnail: bildUrl ? { url: bildUrl } : undefined,
      footer: { text: 'YouTool Bestellsystem • Online-Katalog' },
      timestamp: new Date().toISOString(),
    };
    // optional: Rolle anpingen (Variable DISCORD_ROLLE = Rollen-ID, z. B. vom YouTool-Team)
    const rolle = /^\d{5,25}$/.test(String(env.DISCORD_ROLLE || '').trim()) ? String(env.DISCORD_ROLLE).trim() : '';
    const r = await fetch(env.DISCORD_WEBHOOK, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'Youtool',
        content: (rolle ? `<@&${rolle}> ` : '') + 'Neue YouTool-Bestellung ist eingegangen!',
        embeds: [embed],
        allowed_mentions: rolle ? { parse: [], roles: [rolle] } : { parse: [] },
      }),
    });
    if (!r.ok) return antwort(502, { fehler: 'Discord hat die Bestellung nicht angenommen.' });
    liste.push(jetzt); zaehler.set(ip, liste);
    return antwort(200, { ok: true });
  },
};
