/**
 * Panelul de review, în trei etape, fiecare cu agenți separați:
 *
 *  1. REVIEW DE DATE — trei validatori reiau, fiecare singur, datele din TOATE
 *     sursele (REQUIRED_SOURCES) și raportează ce diferă de raportul nostru.
 *     Un meci trece mai departe doar cu acoperire completă la toți și fără
 *     dispute blocante nerezolvate (validateDossier).
 *  2. VOT ORB — trei votanți primesc dosarul validat și votează fiecare
 *     separat, fără să vadă pick-urile noastre sau voturile celorlalți.
 *  3. DECIZIA NOASTRĂ — reconcile: mediana dintre noi și votanți, majoritate
 *     față de pragul cotei, plus sugestiile lor care nu erau la noi.
 *
 * Lecția din 9 dec 2026: am raportat Betis–Como cornere Peste 8.5 ca pierdut,
 * dintr-un bloc parțial de statistici citit de pe FotMob (4–2). Oficial erau
 * 6–5. O singură sursă, citită o singură dată, a trecut fără control.
 *
 * Fișiere: data/external/review-<data>-v<N>.json (validatori),
 * vote-<data>-a<N>.json (votanți), review-<data>-resolutions.json.
 * Probabilitățile sunt fracții (0–1); procentele (0–100) se convertesc o dată.
 */
import { marketOf } from './marketValidation.js';

const round3 = (x) => Math.round(x * 1000) / 1000;

/**
 * Un număr din JSON scris de agent: numerele trec, textul zecimal („1.81",
 * „1,81", „ 11 ") se citește ca număr. Orice altceva (true, [1.8], „0x1", „")
 * e NaN: `Number()` ar face din `true` un 1, adică o certitudine.
 */
export function parseNum(x) {
  if (typeof x === 'number') return x;
  if (typeof x !== 'string') return NaN;
  const s = x.trim();
  return /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(s) ? Number(s.replace(',', '.')) : NaN;
}

/**
 * Doar fracții (0–1), ca în tot codul intern: conversia din procente se face
 * o singură dată, la sursă (CLAUDE.md). Un „64" sau „1.2" scris din greșeală
 * nu se ghicește — e invalid, iar pick-ul primește invalid_pick.
 * Textul numeric („0,64") se citește ca număr.
 */
export function asFraction(p) {
  const x = parseNum(p);
  return Number.isFinite(x) && x >= 0 && x <= 1 ? x : null;
}

/**
 * În voturi acceptăm DOAR fracții (0–1). O grilă scrisă în procente ar face
 * din „1%" certitudine; o valoare în afara intervalului e ignorată, iar votul
 * acela nu se numără.
 */
// Ca la pick-uri, textul numeric („0.78", „0,78") se citește ca număr: altfel
// votul ar dispărea tacit.
const frac = (p) => asFraction(p);

/**
 * Probabilitatea unei selecții din grila unui reviewer. Completează din
 * complement când reviewerul a dat doar partea opusă (Sub = 1 − Peste pe
 * aceeași linie, BTTS Nu = 1 − BTTS Da, 1X = 1 + X).
 */
export function probFor(probs, selection) {
  if (!probs || typeof probs !== 'object' || !selection) return null;
  // O grilă cu măcar o valoare peste 1 e scrisă în procente: atunci și un „1"
  // din ea înseamnă 1%, nu certitudine. Toată grila e inutilizabilă, nu doar cheia.
  if (Object.values(probs).some((v) => parseNum(v) > 1)) return null;
  const direct = frac(probs[selection]);
  if (direct !== null) return direct;

  const ou = /^(.*?)(Over|Under) (\d+(?:\.\d+)?)$/.exec(selection);
  if (ou) {
    const [, prefix, side, line] = ou;
    // Complementul e exact doar pe linii .5: pe o linie întreagă rămâne și
    // masa de push (exact `line`), deci Sub ≠ 1 − Peste.
    if (!Number.isInteger(Number(line) - 0.5)) return null;
    const other = frac(probs[`${prefix}${side === 'Over' ? 'Under' : 'Over'} ${line}`]);
    return other === null ? null : round3(1 - other);
  }
  if (selection === 'BTTS Yes' || selection === 'BTTS No') {
    const other = frac(probs[selection === 'BTTS Yes' ? 'BTTS No' : 'BTTS Yes']);
    return other === null ? null : round3(1 - other);
  }
  // Handicap pe .5: AH 1 −1.5 e complementul exact al lui AH 2 +1.5. Echivalențele
  // ±0.5 (AH 1 −0.5 = „1", AH 1 +0.5 = „1X") se citesc din grila 1/X/2.
  const ah = /^AH ([12]) ([+-]?\d+(?:\.\d+)?)$/.exec(selection);
  if (ah) {
    const L = Number(ah[2]);
    const same = { '1|-0.5': '1', '2|-0.5': '2', '1|0.5': '1X', '2|0.5': 'X2' }[`${ah[1]}|${L}`];
    if (same) return probFor(probs, same);
    if (!Number.isInteger(L - 0.5)) return null; // linii întregi / sferturi: au push, nu se deduc
    const opp = `AH ${ah[1] === '1' ? '2' : '1'} ${-L > 0 ? '+' : ''}${-L}`;
    const other = frac(probs[opp]);
    return other === null ? null : round3(1 - other);
  }
  // DNB = P(victorie | fără egal), din grila 1/X/2.
  const dnb = /^DNB ([12])$/.exec(selection);
  if (dnb) {
    const p1 = frac(probs['1']), p2 = frac(probs['2']);
    if (p1 === null || p2 === null || !(p1 + p2 > 0)) return null;
    return round3((dnb[1] === '1' ? p1 : p2) / (p1 + p2));
  }
  // Object.hasOwn: o selecție ca „constructor" ar găsi altfel o funcție din prototip.
  const DC = { '1X': ['1', 'X'], X2: ['X', '2'], 12: ['1', '2'] };
  const dc = Object.hasOwn(DC, selection) ? DC[selection] : null;
  if (dc) {
    const parts = dc.map((k) => frac(probs[k]));
    if (!parts.every((x) => x !== null)) return null;
    // O grilă 1/X/2 care nu se închide (1 + X > 1) nu dă o probabilitate.
    const sum = parts[0] + parts[1];
    return sum <= 1 + 1e-9 ? round3(Math.min(1, sum)) : null;
  }
  return null;
}

export function median(xs) {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * ETAPA 1 — review de date. Sursele pe care fiecare validator trebuie să le
 * fi reluat EL ÎNSUȘI, pe fiecare meci. Un validator care doar recitește
 * raportul nostru nu verifică nimic. Pentru 5DollarFootballAPI și PlayerElo
 * (cote orare/lunare mici) se verifică răspunsul brut din cache, nu se cere
 * din nou: de aceea nu sunt obligatorii, dar se raportează când sunt citite.
 */
export const REQUIRED_SOURCES = [
  'predictcamp_match',              // GET /matches/{slug}: ora, statusul, market_odds
  'predictcamp_models',             // /models: Poisson, DC, MC, Elo, ensemble, single_source
  'predictcamp_context',            // /context: H2H, formă, absențe
  'predictcamp_granular',           // /granular-stats: Peste/Sub, BTTS, goluri pe minut
  'predictcamp_corner_card_trends', // /corner-card-trends (și „eligible: false" contează ca verificat)
  'predictcamp_team_stats',         // MCP get_team_stats + get_team_standings, ambele echipe
  'scores24',                       // predicția, cotele #odds, absențele
  'fotmob',                         // ultimul XI / echipa oficială, accidentări
  'news',                           // presă: MCP search_news + scores24/FotMob
];

/** Ce surse lipsesc din ce a declarat validatorul că a verificat. */
export function coverageGaps(sourcesChecked) {
  // Scris de agent: un obiect sau un număr ar arunca TypeError în `new Set`, iar
  // un șir ar fi iterat literă cu literă. Orice altceva decât listă = nimic verificat.
  const have = new Set(Array.isArray(sourcesChecked) ? sourcesChecked : []);
  return REQUIRED_SOURCES.filter((s) => !have.has(s));
}

/**
 * Un agent reluat (validator sau votant) scrie un fișier nou cu același nume
 * doar pentru meciurile refăcute. Îl comasăm după nume: pe fiecare slug câștigă
 * ultima intrare. Altfel reluarea ar număra ca agent în plus, iar intrarea veche
 * incompletă ar bloca meciul pentru totdeauna; două fișiere cu același nume nu
 * pot face din doi agenți trei.
 */
export function mergeByName(entries, nameKey, listKey) {
  const byName = new Map();
  // Fișierele sunt scrise de agenți: o listă care nu e array (sau intrări null)
  // nu trebuie să arunce TypeError, ci să fie ignorată.
  const listOf = (e) => (Array.isArray(e?.[listKey]) ? e[listKey] : []).filter((m) => m && typeof m === 'object');
  for (const e of entries ?? []) {
    const name = e?.[nameKey];
    const prev = byName.get(name) ?? { ...e, [listKey]: [] };
    const bySlug = new Map(prev[listKey].map((m) => [m.slug, m]));
    for (const m of listOf(e)) bySlug.set(m.slug, m);
    byName.set(name, { ...prev, [nameKey]: name, [listKey]: [...bySlug.values()] });
  }
  return [...byName.values()];
}

/**
 * Dosarul validat: un meci trece la vot doar dacă TOȚI validatorii au acoperit
 * toate sursele și nu rămâne nicio dispută blocantă nerezolvată.
 *
 * validator: { validator: "v1", matches: [{ slug, sources_checked: [...],
 *              data_checks: [{ field, ours, found, source, severity: "blocking"|"minor" }] }] }
 * resolutions: [{ slug, field, found, resolved_value, source, note, picks_updated? }] —
 *   orchestratorul recitește sursa primară (statistica oficială PredictCamp
 *   întâi) și notează aici. O rezolvare acoperă o dispută anume: `found` e
 *   valoarea contestată (ca în data_check); o dispută nouă pe același câmp, cu
 *   altă valoare, rămâne deschisă.
 *   Dacă `resolved_value` diferă de ce aveam noi (`ours`), datele noastre erau
 *   greșite și pick-ul trebuie recalculat: meciul e `stale_pick` până când
 *   rezolvarea primește `picks_updated: true` (după rescrierea picks-<data>.json).
 *
 * O reluare înlocuiește acoperirea surselor, dar nu șterge o dispută blocantă
 * raportată mai devreme de același validator pe același meci: dacă reluarea nu
 * mai menționează câmpul, disputa veche rămâne și se lămurește din sursa primară.
 */
/**
 * Doar „minor" (în orice scriere) nu blochează. O severitate lipsă, scrisă cu
 * majuscule („Blocking") sau necunoscută blochează: fișierele sunt scrise de
 * agenți, iar o greșeală de scriere nu trebuie să valideze tacit meciul.
 */
const isBlocking = (c) => String(c?.severity ?? '').trim().toLowerCase() !== 'minor';

export function validateDossier(slugs, rawValidators, { resolutions: rawResolutions = [], minValidators = 3 } = {}) {
  // O rezolvare fără `resolved_value` nu spune ce e corect: nu închide nimic,
  // disputa rămâne deschisă (nu o ghicim nici ca „datele noastre erau bune").
  const resolutions = (rawResolutions ?? []).filter((r) => r && typeof r === 'object'
    && r.resolved_value !== undefined && r.resolved_value !== null && r.resolved_value !== '');
  const earlierBlocking = new Map();
  for (const v of rawValidators ?? []) {
    for (const m of Array.isArray(v?.matches) ? v.matches : []) {
      for (const c of Array.isArray(m?.data_checks) ? m.data_checks : []) {
        if (!c || typeof c !== 'object' || !isBlocking(c)) continue;
        const key = `${v.validator}|${m.slug}`;
        earlierBlocking.set(key, [...(earlierBlocking.get(key) ?? []), c]);
      }
    }
  }
  const validators = mergeByName(rawValidators, 'validator', 'matches').map((v) => ({
    ...v,
    matches: (v.matches ?? []).map((m) => {
      const own = (Array.isArray(m.data_checks) ? m.data_checks : []).filter((c) => c && typeof c === 'object');
      const fields = new Set(own.map((c) => c.field));
      const carried = [];
      // De la cea mai nouă la cea mai veche: pe un câmp raportat de mai multe ori
      // rămâne ultima citire, nu prima (valoarea veche ar fi depășită).
      for (const c of [...(earlierBlocking.get(`${v.validator}|${m.slug}`) ?? [])].reverse()) {
        // O dispută fără câmp nu se poate rezolva dintr-o notă: singura ieșire e
        // reluarea validatorului, deci reluarea o înlocuiește, nu o moștenește.
        if (!c.field) continue;
        if (fields.has(c.field)) continue;
        fields.add(c.field);
        carried.push(c);
      }
      return { ...m, data_checks: [...own, ...carried] };
    }),
  }));
  // Valorile sunt scrise de agenți diferiți: 4 și „4" (sau „ OUT ") sunt aceeași
  // citire, altfel disputa n-ar mai fi găsită de rezolvare și ar rămâne deschisă.
  const norm = (x) => {
    const n = parseNum(x);
    if (Number.isFinite(n)) return n;
    return typeof x === 'string' ? x.trim() : x ?? null;
  };
  const key = (slug, field, found) => `${slug}|${field ?? '(fără câmp)'}|${JSON.stringify(norm(found))}`;
  const resolved = new Set(resolutions.filter((r) => r && typeof r === 'object').map((r) => key(r.slug, r.field, r.found)));
  const out = {};
  for (const slug of slugs) {
    const per = validators.map((v) => {
      const m = (v.matches ?? []).find((x) => x.slug === slug);
      return {
        validator: v.validator,
        missing_sources: m ? coverageGaps(m.sources_checked) : [...REQUIRED_SOURCES],
        checks: (m?.data_checks ?? []).map((c) => ({ validator: v.validator, ...c })),
      };
    });
    const incomplete = per.filter((p) => p.missing_sources.length);
    const checks = per.flatMap((p) => p.checks);
    const same = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
    // Un check pe care validatorul a găsit exact valoarea noastră nu e o dispută,
    // oricare ar fi severitatea (ex. câmpul listat ca „blocking" fiindcă e lot/scor).
    const agrees = (c) => c.ours !== undefined && c.ours !== null && same(c.ours, c.found);
    // O dispută fără câmp nu se rezolvă dintr-o notă: se reia validatorul, cu câmpul numit.
    const openDisputes = checks.filter((c) => isBlocking(c) && !agrees(c) && (!c.field || !resolved.has(key(slug, c.field, c.found))));
    // Rezolvări care dau dreptate validatorului: pick-ul nostru e calculat pe date greșite.
    // Pe aceeași dispută câștigă ultima rezolvare (ca la fișierele reluate): o
    // intrare veche fără picks_updated nu ține meciul în stale_pick pentru totdeauna.
    const stale = checks.filter((c) => isBlocking(c) && !agrees(c) && c.field).flatMap((c) => resolutions
      .filter((r) => r && typeof r === 'object' && key(r.slug, r.field, r.found) === key(slug, c.field, c.found))
      .slice(-1)
      .filter((r) => !same(r.resolved_value, c.ours) && r.picks_updated !== true)
      .map((r) => ({ ...r, ours: c.ours })));

    let status;
    let reason;
    if (!validators.length) {
      status = 'incomplete'; reason = 'niciun validator';
    } else if (validators.length < minValidators) {
      status = 'incomplete';
      reason = `doar ${validators.length}/${minValidators} validatori — o singură citire nu validează`;
    } else if (incomplete.length) {
      status = 'incomplete';
      reason = incomplete.map((p) => `${p.validator} fără ${p.missing_sources.join(', ')}`).join('; ') + ' — se reia validarea';
    } else if (openDisputes.length) {
      status = 'disputed';
      reason = openDisputes.map((d) => (d.field
        ? `${d.field}: noi ${d.ours}, ${d.validator} ${d.found} (${d.source})`
        : `${d.validator}: dispută fără câmp („${d.found}") — se reia validatorul, cu câmpul numit`)).join('; ') + ' — se lămurește din sursa primară';
    } else if (stale.length) {
      status = 'stale_pick';
      // Aceeași dispută raportată de mai mulți validatori dă aceeași rezolvare: o listăm o dată.
      reason = [...new Set(stale.map((r) => `${r.field}: noi aveam ${r.ours}, corect e ${r.resolved_value} (${r.source})`))].join('; ') +
        ' — recalculează pick-ul, rescrie picks-<data>.json și marchează rezolvarea cu picks_updated: true';
    } else {
      status = 'validated';
      reason = `${validators.length}/${validators.length} validatori, toate sursele` +
        (checks.length ? `; ${checks.length} diferențe minore/rezolvate` : '');
    }
    out[slug] = { status, reason, checks, resolutions: resolutions.filter((r) => r?.slug === slug) };
  }
  return out;
}

/**
 * Un votant susține pick-ul dacă îi dă o șansă peste pragul de rentabilitate
 * al cotei (sau peste 50% când nu avem cotă).
 */
function supports(prob, odds) {
  const bar = Number.isFinite(odds) && odds > 1 ? 1 / odds : 0.5;
  return prob >= bar;
}

/**
 * ETAPA 2 + 3 — votul orb și decizia. Votanții primesc doar dosarul validat
 * (fără pick-urile noastre și fără voturile celorlalți) și dau probabilități
 * pe grila de piețe plus propriile alegeri. Aici se împacă determinist cu
 * pick-urile motorului.
 *
 * vote: { voter: "a1", predictions: [{ slug, probs: {...}, picks: [...], note }] }
 *
 * @param {{ slug, selection, prob, odds?, label? }[]} picks  prob = fracție
 * @param {object[]} votes
 * @param {{ dossier?: object, minVotes?: number }} opts
 */
export function reconcile(picks, rawVotes, { dossier = null, minVotes = 3 } = {}) {
  const votes = mergeByName(rawVotes, 'voter', 'predictions');
  // picks-<data>.json e scris de agent: o cotă sau o șansă scrisă ca text
  // ("1.81") ar trece altfel tacit pe pragul de 50% și ar ieși din biletul sigur.
  // Virgula zecimală („1,81") se citește ca punct, nu cade tacit pe 50%.
  const num = parseNum;
  // picks-<data>.json e scris de agent: o intrare null nu trebuie să arunce.
  const pickList = (Array.isArray(picks) ? picks : []).filter((p) => p && typeof p === 'object');
  const rows = pickList.map((raw) => {
    // O cotă ≤ 1 nu e cotă: pragul ar cădea pe 50%, iar EV-ul ar ieși −100% pe un
    // pick „confirmed". 0 (pus în loc de „lipsește") = fără cotă; restul e invalid_pick.
    const odds = num(raw.odds);
    const pick = { ...raw, odds: Number.isFinite(odds) && odds > 1 ? odds : undefined, prob: num(raw.prob) };
    const d = dossier?.[pick.slug];
    const ballots = votes.map((v) => {
      const pred = (v.predictions ?? []).find((p) => p.slug === pick.slug);
      const prob = pred ? probFor(pred.probs, pick.selection) : null;
      return { voter: v.voter, prob, supports: prob === null ? null : supports(prob, pick.odds) };
    });
    const voted = ballots.filter((b) => b.prob !== null);
    const yes = voted.filter((b) => b.supports).length;

    const ours = asFraction(pick.prob);
    const finalProb = median([ours, ...voted.map((b) => b.prob)]);
    const ev = Number.isFinite(pick.odds) && finalProb !== null ? round3(pick.odds * finalProb - 1) : null;

    let verdict;
    let reason;
    // „Susține" = probabilitatea votantului peste pragul cotei (1/cotă; 50% fără cotă), nu „votează pick-ul".
    const thrTxt = Number.isFinite(pick.odds) && pick.odds > 1 ? `${Math.round(100 / pick.odds)}%` : '50%, fără cotă';
    if (dossier && d?.status !== 'validated') {
      verdict = 'not_validated';
      reason = `datele nu sunt validate (${d?.status ?? 'lipsă din dosar'}${d?.reason ? `: ${d.reason}` : ''}) — nu se votează`;
    } else if (typeof pick.selection !== 'string' || !pick.selection.trim()) {
      // Fără selecție nu există linie în grilă: ar ieși insufficient_votes, adică
      // „refă votul", când de fapt trebuie corectat picks-<data>.json.
      verdict = 'invalid_pick';
      reason = `selecția lipsește (selection=${JSON.stringify(raw.selection ?? null)}) — corectează picks-<data>.json`;
    } else if (ours === null) {
      // Fără șansa noastră, „mediana dintre noi și ei" ar fi doar a lor: pick-ul
      // ar trece confirmat pe voturi singure. Se corectează picks-<data>.json.
      verdict = 'invalid_pick';
      reason = `șansa noastră lipsește sau nu e număr (prob=${JSON.stringify(raw.prob ?? null)}) — corectează picks-<data>.json`;
    } else if (raw.odds !== undefined && raw.odds !== null && raw.odds !== '' && !(odds === 0 || (Number.isFinite(odds) && odds > 1))) {
      // O cotă scrisă greșit („@1.33", true, 0.81, 1) nu e „fără cotă": pick-ul ar
      // trece confirmat pe pragul de 50% și ar ieși tacit din biletul sigur.
      // Doar 0 (pus explicit în loc de „lipsește") înseamnă fără cotă.
      verdict = 'invalid_pick';
      reason = `cota nu e număr > 1 (odds=${JSON.stringify(raw.odds)}) — corectează picks-<data>.json`;
    } else if (voted.length < minVotes) {
      verdict = 'insufficient_votes';
      reason = `doar ${voted.length} voturi din ${votes.length} — nu poate fi SAFE`;
    } else if (yes * 2 > voted.length && finalProb !== null && supports(finalProb, pick.odds)) {
      verdict = 'confirmed';
      reason = `${yes}/${voted.length} votanți peste pragul cotei (${thrTxt})`;
    } else if (yes * 2 > voted.length) {
      // Majoritatea votanților e peste prag, dar mediana finală (cu noi) nu:
      // EV-ul recalculat e negativ, deci nu poate fi confirmat.
      verdict = 'half_stake';
      reason = `${yes}/${voted.length} votanți peste pragul cotei (${thrTxt}), dar mediana finală e sub prag — miză pe jumătate sau rezervă`;
    } else if (yes >= 1) {
      verdict = 'half_stake';
      reason = `doar ${yes}/${voted.length} votanți peste pragul cotei (${thrTxt}) — miză pe jumătate sau rezervă`;
    } else {
      verdict = 'dropped';
      reason = `0/${voted.length} votanți peste pragul cotei (${thrTxt})`;
    }

    // Pe un meci nevalidat sau fără șansa noastră nu există decizie: nici șansă
    // finală, nici EV (altfel tabelul ar arăta o „finală" doar din voturi).
    const decided = verdict !== 'not_validated' && verdict !== 'invalid_pick';
    return {
      slug: pick.slug, selection: pick.selection, label: pick.label ?? pick.selection, odds: pick.odds ?? null,
      our_prob: ours, votes: ballots, final_prob: !decided || finalProb === null ? null : round3(finalProb),
      ev: decided ? ev : null, verdict, reason,
    };
  });

  // Ce au ales votanții independent și nu era la noi: ≥2 votanți pe aceeași
  // selecție, pe meciuri validate. Nu se adaugă automat — trece întâi prin
  // motor și prin pragul de cotă.
  const ourKeys = new Set(pickList.map((p) => `${p.slug}|${p.selection}`));
  const tally = new Map();
  for (const v of votes) {
    for (const p of v.predictions ?? []) {
      if (dossier && dossier[p.slug]?.status !== 'validated') continue;
      // `picks` e scris de agent: un șir singur ar fi iterat literă cu literă.
      const own = [].concat(p.picks ?? []).filter((x) => typeof x === 'string' && x);
      for (const sel of new Set(own)) {
        const key = `${p.slug}|${sel}`;
        if (ourKeys.has(key)) continue;
        const t = tally.get(key) ?? { slug: p.slug, selection: sel, voters: [], probs: [] };
        if (t.voters.includes(v.voter)) continue; // același votant, același meci listat de două ori
        t.voters.push(v.voter);
        const pr = probFor(p.probs, sel);
        if (pr !== null) t.probs.push(pr);
        tally.set(key, t);
      }
    }
  }
  const panelSuggestions = [...tally.values()]
    .filter((t) => t.voters.length >= 2)
    .map((t) => ({ ...t, median_prob: t.probs.length ? round3(median(t.probs)) : null }))
    .sort((a, b) => b.voters.length - a.voters.length || (b.median_prob ?? 0) - (a.median_prob ?? 0));

  return { rows, panel_suggestions: panelSuggestions };
}

/**
 * Cheile grilei de vot, aceleași pentru toți votanții și toate meciurile:
 * liniile standard plus orice linie din pick-uri (și complementul ei), sortate,
 * ca grila să nu trădeze ce am ales noi pe un meci anume.
 */
export const STANDARD_GRID = [
  '1', 'X', '2', 'Over 0.5', 'Over 1.5', 'Over 2.5', 'Over 3.5', 'Over 4.5', 'BTTS Yes',
  'AH 1 -1.5', 'AH 2 -1.5', 'Home Over 0.5', 'Home Over 1.5', 'Away Over 0.5', 'Away Over 1.5',
  'Corners Over 8.5', 'Corners Over 9.5', 'Corners Over 10.5', 'Cards Over 3.5', 'Cards Over 4.5',
];

export function voteGrid(picks) {
  const keys = new Set(STANDARD_GRID);
  for (const p of Array.isArray(picks) ? picks : []) {
    const sel = typeof p?.selection === 'string' ? p.selection.trim() : '';
    if (!sel) continue;
    // Pe linii .5 e destul una din părți (cealaltă se deduce); pe restul, cheia exactă.
    const ou = /^(.*?)(Over|Under) (\d+(?:\.\d+)?)$/.exec(sel);
    const ah = /^AH ([12]) \+(\d+\.5)$/.exec(sel);
    if (ou && Number.isInteger(Number(ou[3]) - 0.5)) keys.add(`${ou[1]}Over ${ou[3]}`);
    else if (ah) keys.add(`AH ${ah[1] === '1' ? '2' : '1'} -${ah[2]}`); // AH 2 +1.5 = 1 − AH 1 −1.5
    else keys.add(sel);
  }
  // Sortate: ordinea nu trebuie să arate care linii au venit din pick-uri.
  return [...keys].sort();
}

/** Selecție pe goluri (linii, BTTS, totaluri pe echipă) — are nevoie de granular-ul de goluri. */
// Colțurile și cartonașele au sursele lor (corner-card-trends), nu fișa de goluri.
export const isGoalsSelection = (sel) => !/corner|card|colț|colt|cartona/i.test(String(sel ?? ''))
  && /\b(over|under|btts|peste|sub|gg|ng)\b|\b(over|under|[ou])\s?\d+\.5\b|ambele (echipe )?marc|both teams/i.test(String(sel ?? ''));

/**
 * Un leg pe goluri intră în builderele sigure doar dacă meciul are granular
 * utilizabil în matchDetail (`granular_source` predictcamp sau scores24).
 * Fără fișierul de detaliu, legurile trec, dar `unchecked` o spune.
 */
export function granularGate(legs, detail) {
  const list = Array.isArray(legs) ? legs : [];
  if (!detail?.matches) return { kept: list, dropped: [], unchecked: true };
  const kept = [], dropped = [];
  for (const l of list) {
    if (!isGoalsSelection(l.selection)) { kept.push(l); continue; }
    const src = detail.matches[l.slug]?.granular_source;
    if (src === 'predictcamp' || src === 'scores24') kept.push(l);
    else dropped.push({ slug: l.slug, selection: l.selection, label: l.label, reason: src ? `granular ${src} — neutilizabil` : 'meciul lipsește din matchDetail' });
  }
  return { kept, dropped, unchecked: false };
}

/**
 * Pârghia „sigur": buildere de 2–3 leguri cu șansă mare (≥ 80% implicit),
 * validate de panel. Cerința utilizatorului (10 dec 2026): un pariu sigur se
 * propune chiar la cota 1.20 și chiar dacă marja casei îl duce sub zero.
 * Biletul din 9 dec (Kolos Sub 3.5 @1.33, Slovan Sub 4.5 @1.21, LASK Peste 1.5
 * @1.15, PSV Peste 1.5 @1.15, toate peste 80%) a intrat.
 *
 * Deci: nu se exclude nimic pentru marjă sau cotă mică. EV-ul se calculează și
 * se arată onest (`margin_note`), ca informație, nu ca filtru. Valoarea are
 * prioritate în prezentare; sigurele au secțiunea lor.
 *
 * Compunere: câte un leg per meci (cel mai sigur), legurile ordonate după
 * șansă, împărțite în buildere de `legsPerBuilder`. Un rest de un singur leg
 * nu face builder: e raportat în `leftover`.
 *
 * Legurile `confirmed` (votanții peste pragul cotei) intră primele; cele
 * `half_stake` / `dropped` doar completează. Pe 12 dec 2026 builderele au pus
 * Brest (half_stake), Utrecht și Corvinul (dropped) lângă legurile confirmate,
 * deși restul legurilor confirmate ar fi ajuns. Nu se exclud (cerința din
 * 10 dec): doar coboară în ordine.
 *
 * @param {{ slug, selection, prob, odds, label? }[]} legs  prob = fracție, deja împăcată cu panelul
 */
/** Ordinea legurilor sigure: confirmate întâi, apoi șansa, apoi cota. Fără verdict = confirmat (apel direct). */
const isConfirmed = (l) => l.verdict === undefined || l.verdict === null || l.verdict === 'confirmed';
const confirmedFirst = (a, b) => Number(isConfirmed(b)) - Number(isConfirmed(a)) || b.prob - a.prob || b.odds - a.odds;

const legNote = (l) => {
  if (l.odds_estimated) return { ...l, ev_pct: null, margin_note: null };
  const legEv = Math.round((l.odds * l.prob - 1) * 1000) / 10;
  return { ...l, ev_pct: legEv, margin_note: legEv < 0 ? `marja casei: EV ${legEv}% pe leg — sigur (${Math.round(l.prob * 100)}%), nu valoare` : null };
};
const builderOf = (id, chosen, extra = {}) => {
  const odds = chosen.reduce((o, l) => o * l.odds, 1);
  const prob = chosen.reduce((p, l) => p * l.prob, 1);
  const est = chosen.some((l) => l.odds_estimated);
  const ev = est ? null : Math.round((odds * prob - 1) * 1000) / 10;
  return {
    id,
    legs: chosen.map(legNote),
    odds: Math.round(odds * 100) / 100,
    prob: round3(prob),
    ev_pct: ev,
    odds_estimated: est,
    margin_note: ev !== null && ev < 0
      ? `marja casei: EV ${ev}% — pus pentru siguranță (șansă ${Math.round(prob * 100)}%), nu pentru valoare`
      : null,
    ...extra,
  };
};

/**
 * Builderele cu țintă de cotă (cerința din 12 dec 2026: „a × b × c pe la 1.5–1.7",
 * nu „Sub 4.5 peste tot"). Caută combinațiile de 2–3 leguri pe meciuri diferite,
 * cu cota totală în țintă, și o alege pe cea mai probabilă (confirmate întâi).
 * Aceeași selecție (ex. „Under 4.5") apare cel mult `maxSameSelection` ori pe
 * builder. Un meci intră într-un singur builder. Dacă nicio combinație nu atinge
 * ținta, se dă cea mai apropiată, cu `target_note`.
 */
const CONFIRMED_BONUS = 0.03;
const RESULT_SEL = /^([1X2]|1X|X2|12|DNB [12]|AH [12] [+-][\d.]+)$/;
function targetBuilders(legs, { per, minLegsPerBuilder, maxBuilders, targetOdds: [lo, hi], maxSameSelection, poolSize, distinctMarkets = false }) {
  // Pool pe meciuri, nu pe leguri: cel mult 3 leguri pe meci, apoi primele `poolSize` meciuri
  // (după cel mai bun leg al lor), ca un meci cu multe linii să nu le împingă pe celelalte afară.
  const bySlug = new Map();
  for (const l of legs.slice().sort(confirmedFirst)) {
    const list = bySlug.get(l.slug) ?? [];
    if (list.length < 3) list.push(l);
    bySlug.set(l.slug, list);
  }
  const pool = [...bySlug.values()].slice(0, poolSize).flat();
  const usedSlugs = new Set();
  const builders = [];
  const okSel = (combo) => {
    const n = new Map();
    // 1 / 1X / AH pe echipe diferite sunt pariuri diferite; doar liniile (goluri, cornere) se repetă identic.
    for (const l of combo) if (!RESULT_SEL.test(String(l.selection))) n.set(l.selection, (n.get(l.selection) ?? 0) + 1);
    if (distinctMarkets) {
      // Cerința din 13 dec 2026: piețe diferite pe același bilet (ex. 1X + Peste 1.5 + BTTS).
      const fams = combo.map((l) => marketOf(l.selection) ?? `?${l.selection}`);
      if (new Set(fams).size !== fams.length) return false;
    }
    return [...n.values()].every((c) => c <= maxSameSelection);
  };
  // Șansa combinată decide; un leg neconfirmat (half_stake / dropped) costă 3pp la comparație,
  // deci confirmatele câștigă doar la șanse apropiate (cerința: „să se câștige").
  const score = (c) => c.prob + CONFIRMED_BONUS * c.conf;
  const better = (a, b) => (b === null ? true
    : Math.abs(score(a) - score(b)) > 1e-9 ? score(a) > score(b)
      : a.odds > b.odds);
  const search = (inRange) => {
    const avail = pool.filter((l) => !usedSlugs.has(l.slug));
    let best = null;
    const rec = (start, combo, slugs) => {
      if (combo.length >= minLegsPerBuilder) {
        const odds = combo.reduce((o, l) => o * l.odds, 1);
        const within = odds >= lo - 1e-9 && odds <= hi + 1e-9;
        if (within === inRange && okSel(combo)) {
          const cand = { combo: combo.slice(), odds, prob: combo.reduce((p, l) => p * l.prob, 1),
            conf: combo.filter(isConfirmed).length - combo.length,
            dist: within ? 0 : (odds < lo ? lo - odds : odds - hi) };
          if (!inRange) {
            if (best === null || cand.dist < best.dist - 1e-9 || (Math.abs(cand.dist - best.dist) <= 1e-9 && better(cand, best))) best = cand;
          } else if (better(cand, best)) best = cand;
        }
      }
      if (combo.length >= per) return;
      for (let k = start; k < avail.length; k += 1) {
        const l = avail[k];
        if (slugs.has(l.slug)) continue;
        combo.push(l); slugs.add(l.slug);
        rec(k + 1, combo, slugs);
        combo.pop(); slugs.delete(l.slug);
      }
    };
    rec(0, [], new Set());
    return best;
  };
  while (builders.length < maxBuilders) {
    const b = search(true);
    if (!b) break;
    for (const l of b.combo) usedSlugs.add(l.slug);
    builders.push(builderOf(builders.length + 1, b.combo.sort(confirmedFirst), { target: [lo, hi], target_note: null }));
  }
  if (!builders.length) {
    const b = search(false);
    if (b) {
      for (const l of b.combo) usedSlugs.add(l.slug);
      const odds = Math.round(b.odds * 100) / 100;
      builders.push(builderOf(1, b.combo.sort(confirmedFirst), {
        target: [lo, hi],
        target_note: `nicio combinație în ținta ${lo}–${hi}: cea mai apropiată are cota ${odds}`,
      }));
    }
  }
  // Rămase: câte un leg pe meci, doar meciurile care n-au intrat în niciun builder.
  const leftBySlug = new Map();
  for (const l of legs.slice().sort(confirmedFirst)) if (!usedSlugs.has(l.slug) && !leftBySlug.has(l.slug)) leftBySlug.set(l.slug, l);
  const leftover = [...leftBySlug.values()];
  const slugCount = new Set(legs.map((l) => l.slug)).size;
  return {
    builders,
    leftover,
    reason: builders.length ? null
      : `${slugCount} meci(uri) cu leguri ≥ 80% validate — un builder cere cel puțin ${minLegsPerBuilder}, pe meciuri diferite.`,
  };
}

export function buildSafeBuilders(legs, {
  minLegProb = 0.8, legsPerBuilder = 3, minLegsPerBuilder = 2, maxBuilders = 3,
  targetOdds = null, maxSameSelection = 1, poolSize = 16, distinctMarkets = false,
} = {}) {
  const per = Math.max(minLegsPerBuilder, Math.floor(legsPerBuilder));
  if (Array.isArray(targetOdds) && targetOdds.length === 2 && targetOdds[0] > 1 && targetOdds[1] >= targetOdds[0]) {
    const all = [];
    for (const raw of Array.isArray(legs) ? legs : []) {
      if (!raw || typeof raw !== 'object') continue;
      const l = { ...raw, prob: asFraction(raw.prob), odds: parseNum(raw.odds) };
      if (l.prob === null || !(l.odds > 1) || l.prob < minLegProb) continue;
      all.push(l);
    }
    return targetBuilders(all, { per, minLegsPerBuilder, maxBuilders, targetOdds, maxSameSelection, poolSize, distinctMarkets });
  }
  const bySlug = new Map();
  for (const raw of Array.isArray(legs) ? legs : []) {
    if (!raw || typeof raw !== 'object') continue;
    const l = { ...raw, prob: asFraction(raw.prob), odds: parseNum(raw.odds) };
    if (l.prob === null || !(l.odds > 1) || l.prob < minLegProb) continue;
    const prev = bySlug.get(l.slug);
    if (!prev || confirmedFirst(l, prev) < 0) bySlug.set(l.slug, l);
  }
  const pool = [...bySlug.values()].sort(confirmedFirst);

  const builders = [];
  let i = 0;
  while (builders.length < maxBuilders && pool.length - i >= minLegsPerBuilder) {
    // Dacă după acest builder ar rămâne un singur leg, îl ia și pe el (3 → 2+2 nu, 4 → 2+2).
    const left = pool.length - i;
    const size = left > per && left - per < minLegsPerBuilder && left <= per + 1 && per > minLegsPerBuilder
      ? Math.ceil(left / 2)
      : Math.min(per, left);
    // Fiecare leg cu EV < 0 își poartă propria notă de marjă: suma builderului poate ieși pozitivă
    // și ar ascunde-o, iar SKILL.md promite „cu margin_note" pe legurile sub preț.
    const chosen = pool.slice(i, i + size);
    i += size;
    builders.push(builderOf(builders.length + 1, chosen));
  }
  const leftover = pool.slice(i);
  return {
    builders,
    leftover,
    reason: builders.length ? null
      : `${pool.length} leg(uri) ≥ ${Math.round(minLegProb * 100)}% validate — un builder cere cel puțin ${minLegsPerBuilder}.`,
  };
}

/**
 * Reglarea unui pariu pe cifre (cornere, cartonașe, goluri). Sursa de verdict
 * e statistica oficială PredictCamp (/matches/{slug}/stats). Celelalte surse
 * doar se compară: o diferență se raportează, nu se alege „cifra care pare bună".
 *
 * @param {{ official: number|null, others?: { source: string, value: number }[], line: number, side: 'Over'|'Under' }} a
 */
export function settleCount({ official: rawOfficial, others: rawOthers = [], line: rawLine, side }) {
  // Cifrele vin din JSON scris de agent: „11" sau „8.5" ca text se citesc ca numere,
  // nu ca „lipsește statistica oficială".
  const toNum = parseNum;
  const official = toNum(rawOfficial);
  const line = toNum(rawLine);
  const others = (Array.isArray(rawOthers) ? rawOthers : [])
    .filter((o) => o && typeof o === 'object')
    .map((o) => ({ ...o, value: toNum(o.value) }));
  const mismatches = others.filter((o) => Number.isFinite(o.value) && o.value !== official);
  if (!Number.isFinite(official)) {
    return { verdict: 'unresolved', reason: 'lipsește statistica oficială — nu dau verdict din surse secundare', mismatches };
  }
  // Cornerele, cartonașele și golurile sunt numărători: 8.5 sau −1 e o citire
  // greșită (ex. o medie copiată în loc de total), nu un verdict.
  if (!Number.isInteger(official) || official < 0) {
    return { verdict: 'unresolved', reason: `statistica oficială nu e o numărătoare (official=${official}) — recitește /matches/{slug}/stats`, mismatches };
  }
  // Doar linii întregi sau .5: o linie asiatică (8.25, 8.75) se reglează pe
  // jumătăți de miză, iar won/lost simplu ar da verdictul greșit.
  if (!Number.isFinite(line) || !Number.isInteger(line * 2) || (side !== 'Over' && side !== 'Under')) {
    return { verdict: 'unresolved', reason: `linie sau parte invalidă (line=${line}, side=${side})`, mismatches };
  }
  const won = side === 'Over' ? official > line : official < line;
  const push = official === line; // linie întreagă atinsă exact → miza se returnează
  return {
    verdict: push ? 'void' : won ? 'won' : 'lost',
    value: official,
    reason: mismatches.length
      ? `oficial ${official}; diferă: ${mismatches.map((m) => `${m.source} ${m.value}`).join(', ')} (de verificat sursa)`
      : `oficial ${official}`,
    mismatches,
  };
}

export default { voteGrid, STANDARD_GRID, validateDossier, reconcile, mergeByName, buildSafeBuilders, probFor, median, asFraction, parseNum, coverageGaps, settleCount, REQUIRED_SOURCES };
