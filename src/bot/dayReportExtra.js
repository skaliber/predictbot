/**
 * Secțiunile 7–9 ale raportului zilei (spec 005, Faza 8): combinații, acoperirea piețelor, rute.
 * Funcții pure: primesc date deja citite, nu cheamă rețeaua și nu citesc fișiere (cu excepția `allowlistStatus` dat de apelant).
 */
import { optionsParts } from './slipOptions.js';
import { coverageMatrix, coverageMarkdown } from './coverageMatrix.js';
import { validateRegistry } from '../lib/routeRegistry.js';

export const combosSection = (opts, index, shown) => {
  const p = optionsParts(opts, index, shown);
  return { n: 7, md: [p.same_match, p.multi].join('\n\n') };
};

/** FR-018: lipsa `config/market-allowlist.json` se spune; matricea e „informativ, fără confirmare”, nu confirmare. */
export const coverageSection = (rows, allowlist = null) => {
  const note = allowlist?.missing
    ? `_Fișierul \`${allowlist.path}\` lipsește: nicio piață nu e promovată la valoare; toate piețele nevalidate rămân în umbră._`
    : allowlist ? `_\`config/market-allowlist.json\`: ${allowlist.entries.length} intrări promovate._` : '';
  const body = rows?.length ? coverageMarkdown(coverageMatrix(rows)) : '_fără rânduri de piață (nicio fișă de meci în rulare)_';
  return { n: 8, md: [body, note, '_Familiile „informativ, fără confirmare” se arată, dar nu confirmă singure un pariu._'].filter(Boolean).join('\n\n') };
};

const LABEL = { used: 'folosite', client_unused: 'client fără consumator', no_client: 'fără client', bets_server: 'serverul /bets' };

/**
 * @param registry  `config/route-registry.json`
 * @param snapshot  `config/api-tools.snapshot.json`; unealtă fără rând în registru = rută neclasificată (FR-013)
 * @param {string[]} [leagues] ligile zilei (doar afișate: registrul păstrează disponibilitatea agregată pe ligile probei, nu pe fiecare ligă)
 * @param {object} [routesDay] `data/routes/<data>/routes-day.json` (`collectDayRoutes`): starea API-ului și lista ligilor FootyStats în ziua rulării
 */
export function routesSection(registry, snapshot = null, { leagues = [], routesDay = null } = {}) {
  const routes = (registry?.routes ?? []).filter((r) => r.group !== 'bets_server');
  const L = [`| Grup | Rute | Integrate | Ignorate | De probat |`, '|---|---|---|---|---|'];
  for (const g of ['used', 'client_unused', 'no_client']) {
    const r = routes.filter((x) => x.group === g);
    const c = (d) => r.filter((x) => x.decision === d).length;
    L.push(`| ${LABEL[g]} | ${r.length} | ${c('integrate')} | ${c('ignore')} | ${c('probe')} |`);
  }
  const unavailable = routes.filter((r) => r.availability && r.availability.unavailable > 0).map((r) => `\`${r.id}\`: ${r.availability.unavailable}/${r.availability.leagues_tested} ligi indisponibile (${Object.entries(r.availability.reasons ?? {}).map(([k, v]) => `${k} ${v}`).join(', ')})`);
  const notIntegrated = routes.filter((r) => r.decision === 'ignore').map((r) => `\`${r.id}\` — ${r.reason}`);
  const out = [L.join('\n')];
  if (leagues.length) out.push(`_Ligile zilei: ${leagues.join(', ')}._`);
  if (routesDay?.routes) {
    const st = (id) => { const r = routesDay.routes[id]; return r ? `${r.status}${r.reason ? ` (${r.reason})` : ''}` : 'necitit'; };
    out.push(`**Rutele zilei (${routesDay.date ?? '—'}):** health_check ${st('health_check')} · list_fs_leagues ${st('list_fs_leagues')}`);
  } else out.push('_Rutele zilei (`routes-day.json`) nu au fost colectate._');
  out.push(unavailable.length ? `**Indisponibile pe unele ligi (măsurat pe ligile probei din registru, nu pe fiecare ligă a zilei):**\n${unavailable.map((u) => `- ${u}`).join('\n')}` : '_nicio rută cu indisponibilitate măsurată_');
  out.push(notIntegrated.length ? `**Neintegrate (decizie „ignore”, cu motiv):**\n${notIntegrated.map((u) => `- ${u}`).join('\n')}` : '_toate rutele sunt integrate sau folosite_');
  if (snapshot) {
    const v = validateRegistry(registry, snapshot);
    out.push(v.unclassified.length ? `**⚠ Rute neclasificate (în API, fără rând în registru):** ${v.unclassified.map((t) => `\`${t}\``).join(', ')}` : '_nicio rută neclasificată_');
  }
  return { n: 9, md: out.join('\n\n') };
}

export default { combosSection, coverageSection, routesSection };
