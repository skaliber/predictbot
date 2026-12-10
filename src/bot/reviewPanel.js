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
      reason = `${yes}/${voted.length} votanți îl susțin`;
    } else if (yes * 2 > voted.length) {
      // Majoritatea votanților e peste prag, dar mediana finală (cu noi) nu:
      // EV-ul recalculat e negativ, deci nu poate fi confirmat.
      verdict = 'half_stake';
      reason = `${yes}/${voted.length} votanți îl susțin, dar mediana finală e sub pragul cotei — miză pe jumătate sau rezervă`;
    } else if (yes >= 1) {
      verdict = 'half_stake';
      reason = `doar ${yes}/${voted.length} votanți îl susțin — miză pe jumătate sau rezervă`;
    } else {
      verdict = 'dropped';
      reason = `niciun votant nu îl susține (0/${voted.length})`;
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
 * Pârghia „sigur": un bilet din leguri cu șansă mare (≥ 80% implicit), fiecare
 * la cotă cel puțin corectă, cu cota totală în țintă (1.6–2.3) și cea mai mare
 * șansă combinată posibilă. Exemplul de pe
 * 9 dec 2026: Kolos Sub 3.5 @1.33, Slovan Sub 4.5 @1.21, LASK Peste 1.5 @1.15,
 * PSV Peste 1.5 @1.15 → 2.13, toate peste 80%, a intrat.
 *
 * Marja casei se înmulțește pe fiecare leg, deci legul trebuie să fie cel puțin
 * pe zero (prob × cotă ≥ 1 − toleranță). Un leg sub prag nu intră, oricât de
 * „sigur" ar părea.
 *
 * @param {{ slug, selection, prob, odds, label? }[]} legs  prob = fracție, deja împăcată cu panelul
 */
export function buildSafeSlip(legs, {
  minLegProb = 0.8, minLegOdds = 1.1, targetOdds = [1.6, 2.3], maxLegs = 5, evTolerance = 0.02,
} = {}) {
  const seen = new Set();
  const eligible = legs
    .map((l) => ({ ...l, prob: asFraction(l.prob), odds: parseNum(l.odds) }))
    .filter((l) => l.prob !== null && Number.isFinite(l.odds))
    .filter((l) => l.prob >= minLegProb && l.odds >= minLegOdds && l.prob * l.odds >= 1 - evTolerance)
    .sort((a, b) => b.prob * b.odds - a.prob * a.odds || b.prob - a.prob);
  const pool = eligible.filter((l) => (seen.has(l.slug) ? false : seen.add(l.slug)));

  // Căutare completă (câte un leg per meci, max. maxLegs, cota în țintă):
  // cea mai mare șansă combinată, la egalitate cele mai puține leguri. Pârghia
  // „sigur" urmărește șansa; valoarea are pârghia ei. Bazinul e plafonat la 30.
  // Plafonul taie după șansă, nu după EV: altfel, cu peste 30 de leguri
  // eligibile, cele mai sigure ar ieși din căutare înainte de a fi încercate.
  // Plafonul se umple pe rânduri (cel mai sigur leg al fiecărui meci, apoi al
  // doilea...): altfel câteva meciuri cu multe linii ar ocupa toate cele 30 de
  // locuri, iar biletul n-ar mai avea destule meciuri distincte.
  const byProb = (a, b) => b.prob - a.prob || b.prob * b.odds - a.prob * a.odds;
  const groups = new Map();
  for (const l of [...eligible].sort(byProb)) groups.set(l.slug, [...(groups.get(l.slug) ?? []), l]);
  const cand = [];
  for (let r = 0; cand.length < 30; r++) {
    const row = [...groups.values()].map((g) => g[r]).filter(Boolean);
    if (!row.length) break;
    cand.push(...row.slice(0, 30 - cand.length));
  }
  cand.sort(byProb);
  let best = null;
  let reach = 1; // cea mai mare cotă atinsă sub țintă, pentru motivul refuzului
  const dfs = (i, cur, o, p, slugs) => {
    if (o >= targetOdds[0]) {
      if (!best || p > best.p + 1e-12 || (Math.abs(p - best.p) <= 1e-12 && cur.length < best.legs.length)) {
        best = { legs: [...cur], o, p };
      }
      return;
    }
    if (o > reach) reach = o;
    if (cur.length >= maxLegs) return;
    for (let j = i; j < cand.length; j++) {
      const l = cand[j];
      if (slugs.has(l.slug) || o * l.odds > targetOdds[1]) continue;
      // Șansa doar scade cu fiecare leg: o ramură sub cel mai bun găsit nu mai poate câștiga.
      if (best && p * l.prob < best.p - 1e-12) continue;
      cur.push(l); slugs.add(l.slug);
      dfs(j + 1, cur, o * l.odds, p * l.prob, slugs);
      cur.pop(); slugs.delete(l.slug);
    }
  };
  dfs(0, [], 1, 1, new Set());
  const chosen = best?.legs ?? [];
  const odds = best?.o ?? reach;
  if (odds < targetOdds[0]) {
    return {
      slip: null,
      reason: `${pool.length} leguri ≥ ${Math.round(minLegProb * 100)}% la cotă corectă; combinate (max. ${maxLegs}, ` +
        `fără a trece de ${targetOdds[1]}) ajung doar la ${Math.round(odds * 100) / 100}, sub ${targetOdds[0]}. Nu forțez.`,
    };
  }
  const prob = chosen.reduce((p, l) => p * l.prob, 1);
  return {
    slip: {
      legs: chosen,
      odds: Math.round(odds * 100) / 100,
      prob: round3(prob),
      ev_pct: Math.round((odds * prob - 1) * 1000) / 10,
    },
    reason: null,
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

export default { validateDossier, reconcile, mergeByName, buildSafeSlip, probFor, median, asFraction, parseNum, coverageGaps, settleCount, REQUIRED_SOURCES };
