// scripts/actualizar-orquestador.mjs
// Actualiza SOLO las secciones públicas de orquestador-data.json.
// - GitHub: conteos PÚBLICOS de repos de the-VanCartier-Authority y
//   RGB-INTEGRALSOLUTIONS vía API de GitHub (GITHUB_TOKEN). La API con el
//   token del workflow NO ve los repos privados de la org: el conteo privado
//   del snapshot (vca_private_snapshot) se conserva tal cual y solo se
//   recalcula el total con los públicos actualizados.
// - Hugging Face: comprobación de disponibilidad de los 3 modelos (API
//   pública, sin token). Los tamaños en bytes del snapshot son de un
//   paquete concreto verificado, NO del árbol completo del repo (el árbol
//   suma más: variantes y muestras), así que NUNCA se reescriben los bytes:
//   solo se registra checked_at/available por modelo.
// - NUNCA toca la sección kaggle: esa solo la actualiza Muse con sesión.
// - Sin secretos en código ni en logs. Si una API falla, esa sección se
//   deja como está y el script sigue con las demás (sale 0).
// - meta.updated_at se estampa con la fecha de cada corrida exitosa
//   (último refresh); las fechas verified_* por instancia solo cambian
//   cuando cambia un dato de esa instancia.
import { readFileSync, writeFileSync } from 'node:fs';

const DATA_PATH = new URL('../orquestador-data.json', import.meta.url);
const GH_TOKEN = process.env.GITHUB_TOKEN || '';
// Fecha en America/Mexico_City (CST), no UTC: el workflow corre a las
// 15:30 CST y la fecha del panel debe ser la del usuario, no la de UTC.
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());

const ghHeaders = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'vvc-dev-space-orquestador',
};
if (GH_TOKEN) ghHeaders.Authorization = `Bearer ${GH_TOKEN}`;

const data = JSON.parse(readFileSync(DATA_PATH, 'utf8'));
const kaggleBefore = JSON.stringify(data.kaggle);
const log = [];
let verifiedSomething = false;

function esMes(n) {
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const [y, m, d] = n.split('-').map(Number);
  return `${String(d).padStart(2, '0')} ${meses[m - 1]} ${y}`;
}

async function ghPublicRepoCount(org) {
  let count = 0;
  let url = `https://api.github.com/orgs/${org}/repos?per_page=100&type=public`;
  for (let page = 0; page < 5 && url; page++) {
    const res = await fetch(url, { headers: ghHeaders });
    if (!res.ok) throw new Error(`GitHub API ${res.status} para ${org}`);
    const repos = await res.json();
    if (!Array.isArray(repos)) throw new Error(`Respuesta inesperada de GitHub para ${org}`);
    count += repos.length;
    const link = res.headers.get('link') || '';
    const next = link.match(/<([^>]+)>;\s*rel="next"/);
    url = next ? next[1] : null;
  }
  return count;
}

async function actualizarGitHub() {
  const inst = data.instances.find((i) => i.id === 'github');
  if (!inst || !inst.counts) {
    log.push('GitHub: instancia o counts no encontrados, se omite.');
    return;
  }
  const vcaPublic = await ghPublicRepoCount('the-VanCartier-Authority');
  const rgbPublic = await ghPublicRepoCount('RGB-INTEGRALSOLUTIONS');
  const c = inst.counts;
  if (vcaPublic === c.vca_public && rgbPublic === c.rgb_public) {
    log.push(`GitHub: conteos públicos sin cambio (VCA ${vcaPublic}, RGB ${rgbPublic}).`);
    verifiedSomething = true;
    return;
  }
  const vcaPrivate = c.vca_private_snapshot;
  const vcaTotal = vcaPrivate + vcaPublic;
  const total = vcaTotal + rgbPublic;
  c.vca_public = vcaPublic;
  c.rgb_public = rgbPublic;
  c.total = total;
  inst.data[0] = `${total} repos (${vcaTotal} en the-VanCartier-Authority: ${vcaPrivate} privados, ${vcaPublic} públicos + ${rgbPublic} públicos en RGB-INTEGRALSOLUTIONS)`;
  inst.verified = esMes(today);
  inst.verified_iso = today;
  if (data.meta && data.meta.kpis) data.meta.kpis.repos_github = total;
  log.push(`GitHub: conteos actualizados (VCA públicos ${vcaPublic}, RGB ${rgbPublic}, total ${total}).`);
  verifiedSomething = true;
}

async function actualizarHuggingFace() {
  const inst = data.instances.find((i) => i.id === 'huggingface');
  if (!inst || !Array.isArray(inst.models)) {
    log.push('Hugging Face: instancia o models no encontrados, se omite.');
    return;
  }
  inst.checked = inst.checked || {};
  for (const model of inst.models) {
    try {
      const res = await fetch(`https://huggingface.co/api/models/${model.id}`);
      if (!res.ok) throw new Error(`HF API ${res.status}`);
      inst.checked[model.id] = { available: true, checked_at: today };
      log.push(`Hugging Face: ${model.id} disponible.`);
    } catch (err) {
      inst.checked[model.id] = { available: false, checked_at: today };
      log.push(`Hugging Face: ${model.id} NO comprobado (${err.message}).`);
    }
  }
  verifiedSomething = true;
}

try {
  await actualizarGitHub();
} catch (err) {
  log.push(`GitHub: ERROR (${err.message}) — sección sin tocar.`);
}
try {
  await actualizarHuggingFace();
} catch (err) {
  log.push(`Hugging Face: ERROR (${err.message}) — sección sin tocar.`);
}

if (JSON.stringify(data.kaggle) !== kaggleBefore) {
  console.error('ABORTO: la sección kaggle cambió durante la corrida. No se escribe nada.');
  process.exit(1);
}

if (verifiedSomething) {
  data.meta.updated_at = today;
  data.meta.updated_by = 'workflow';
}
writeFileSync(DATA_PATH, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
console.log(log.join('\n'));
console.log(`updated_at: ${data.meta.updated_at}`);
