#!/usr/bin/env node
/**
 * openrouter-cheapest.mjs — ранжирование моделей OpenRouter по реальной цене.
 *
 * Что делает:
 *   0. Забирает Model Rankings OpenRouter (топ моделей по токенам за 7 дней):
 *      https://openrouter.ai/api/frontend/v1/public/stats/rankings/models
 *   1. Забирает каталог моделей и тарифы с https://openrouter.ai/api/v1/models.
 *   2. Для каждой chat-модели идёт в /api/v1/models/<id>/endpoints и берёт самую
 *      выгодную площадку с учётом скидок (pricing.discount) и ступенчатых
 *      тарифов (pricing.overrides — цена выше N токенов).
 *   3. Считает «смешанную» цену за 1M токенов под заданный профиль трафика
 *      (доля входа, доля попаданий в кэш) и сортирует от дешёвой к дорогой.
 *   4. Сохраняет результаты, чтобы они переживали новые запросы и сессии:
 *        tools/out/RANKING.md              — человекочитаемая таблица
 *        tools/out/openrouter-ranking.json — машинночитаемый ранкинг + метаданные
 *        tools/out/.endpoints-cache.json   — кэш тарифов площадок (TTL, в git не нужен)
 *   5. Сопоставляет модели с каталогом pi (models-store.json), чтобы расширение
 *      `/cheap` могло переключить pi на самую дешёвую модель.
 *
 * Все цены в выдаче — USD за 1M токенов (prompt/completion приходят в USD/токен).
 *
 * Примеры:
 *   node tools/openrouter-cheapest.mjs                        # топ-30 по рейтингу, дешёвые сверху
 *   node tools/openrouter-cheapest.mjs --popular-top 0        # весь каталог по цене
 *   node tools/openrouter-cheapest.mjs --limit 0              # весь список
 *   node tools/openrouter-cheapest.mjs --tools --min-context 200000
 *   node tools/openrouter-cheapest.mjs --input-share 0.8 --cache-hit 0.5
 *   node tools/openrouter-cheapest.mjs --offline              # только из сохранённого ранкинга
 *   node tools/openrouter-cheapest.mjs --refresh              # форс-перезапрос тарифов
 *
 * Переменная окружения OPENROUTER_API_KEY не обязательна, но повышает лимиты.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(HERE, '..');
const MODELS_URL = 'https://openrouter.ai/api/v1/models';
const RANKINGS_URL = 'https://openrouter.ai/api/frontend/v1/public/stats/rankings/models';
const endpointUrl = (id) => `https://openrouter.ai/api/v1/models/${id}/endpoints`;
const USER_AGENT = 'pi-openrouter-cheapest/1.0 (+https://pi.dev)';

const DEFAULTS = {
  limit: 25,
  inputShare: 0.75, // доля входных токенов в смешанной цене (3:1 в пользу входа)
  cacheHit: 0, // доля входа, приходящаяся на чтение из кэша
  minContext: 0,
  requireTools: false,
  requireVision: false,
  freeOnly: false,
  endpoints: true,
  endpointsTop: 0, // 0 = все кандидаты
  includeBatch: false, // :batch-модели недоступны в интерактивном режиме
  piOnly: false, // оставить только модели, известные каталогу pi
  emitPiOverlay: false, // записать overlay models.json с привязкой к дешёвой площадке
  piApply: false, // вмерджить overlay в .pi/agent/models.json (с бэкапом)
  popularTop: 30, // >0: только топ-N моделей из Model Rankings OpenRouter (0 — весь каталог)
  popularMetric: 'tokens', // tokens | requests — метрика популярности
  popularDays: 7, // глубина истории рейтингов
  rankings: true, // подмешивать Model Rankings
  rankingsUrl: RANKINGS_URL,
  concurrency: 12,
  maxAgeHours: 6,
  refresh: false,
  offline: false,
  timeoutMs: 20000,
  outDir: join(PROJECT_ROOT, 'tools', 'out'),
  piStore: join(PROJECT_ROOT, '.pi', 'agent', 'models-store.json'),
  json: false,
  quiet: false,
};

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const o = { ...DEFAULTS };
  const num = (v, name) => {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`--${name}: нужно число, получено "${v}"`);
    return n;
  };
  const fns = {
    '--limit': (v) => (o.limit = num(v, 'limit')),
    '--input-share': (v) => (o.inputShare = num(v, 'input-share')),
    '--cache-hit': (v) => (o.cacheHit = num(v, 'cache-hit')),
    '--min-context': (v) => (o.minContext = num(v, 'min-context')),
    '--endpoints-top': (v) => (o.endpointsTop = num(v, 'endpoints-top')),
    '--popular-top': (v) => (o.popularTop = Math.max(0, num(v, 'popular-top'))),
    '--popular-days': (v) => (o.popularDays = Math.max(1, num(v, 'popular-days'))),
    '--popular-metric': (v) => {
      if (v !== 'tokens' && v !== 'requests') throw new Error('--popular-metric: tokens | requests');
      o.popularMetric = v;
    },
    '--concurrency': (v) => (o.concurrency = Math.max(1, num(v, 'concurrency'))),
    '--max-age': (v) => (o.maxAgeHours = num(v, 'max-age')),
    '--timeout': (v) => (o.timeoutMs = num(v, 'timeout')),
    '--out-dir': (v) => (o.outDir = resolve(v)),
    '--pi-store': (v) => (o.piStore = resolve(v)),
  };
  const flags = {
    '--tools': () => (o.requireTools = true),
    '--vision': () => (o.requireVision = true),
    '--include-batch': () => (o.includeBatch = true),
    '--pi-only': () => (o.piOnly = true),
    '--free': () => (o.freeOnly = true),
    '--no-endpoints': () => (o.endpoints = false),
    '--no-rankings': () => (o.rankings = false),
    '--emit-pi-overlay': () => (o.emitPiOverlay = true),
    '--pi-apply': () => ((o.emitPiOverlay = true), (o.piApply = true)),
    '--refresh': () => (o.refresh = true),
    '--offline': () => (o.offline = true),
    '--json': () => (o.json = true),
    '--quiet': () => (o.quiet = true),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') {
      const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
      console.log(src.slice(src.indexOf('/**') + 3, src.indexOf('*/')).replace(/^ \* ?/gm, '').trim());
      process.exit(0);
    }
    if (flags[a]) {
      flags[a]();
      continue;
    }
    if (fns[a]) {
      if (i + 1 >= argv.length) throw new Error(`${a}: нужен аргумент`);
      fns[a](argv[++i]);
      continue;
    }
    throw new Error(`неизвестный аргумент: ${a} (--help для справки)`);
  }
  if (o.inputShare < 0 || o.inputShare > 1) throw new Error('--input-share должен быть в [0,1]');
  if (o.cacheHit < 0 || o.cacheHit > 1) throw new Error('--cache-hit должен быть в [0,1]');
  return o;
}

// ---------------------------------------------------------------------------
// Утилиты
// ---------------------------------------------------------------------------
const loadJson = (path, fallback = null) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return fallback;
  }
};
const saveJson = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
};
const hoursAgo = (ms) => (Date.now() - ms) / 36e5;
/** Убирает дату релиза из permaslug: `z-ai/glm-5.4-20261202` -> `z-ai/glm-5.4`. */
const stripDate = (s) => String(s).replace(/-\d{8}$/, '');
const per1M = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n * 1e6 : 0;
};

async function fetchJson(url, timeoutMs) {
  const key = process.env.OPENROUTER_API_KEY;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: key ? { 'User-Agent': USER_AGENT, Authorization: `Bearer ${key}` } : { 'User-Agent': USER_AGENT },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} для ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function mapPool(items, concurrency, worker) {
  const out = new Array(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      for (;;) {
        const idx = cursor++;
        if (idx >= items.length) return;
        out[idx] = await worker(items[idx]);
      }
    }),
  );
  return out;
}

// ---------------------------------------------------------------------------
// Скоринг
// ---------------------------------------------------------------------------
/** Смешанная цена за 1M токенов: доля входа/выхода + попадания в кэш-чтение. */
function blended(input, output, cacheRead, opts) {
  const inEff = opts.cacheHit > 0 && cacheRead > 0 ? input * (1 - opts.cacheHit) + cacheRead * opts.cacheHit : input;
  return opts.inputShare * inEff + (1 - opts.inputShare) * output;
}

function normalizeTiers(pricing) {
  if (!Array.isArray(pricing?.overrides)) return [];
  return pricing.overrides
    .map((t) => ({
      minPromptTokens: Number(t.min_prompt_tokens) || 0,
      input: per1M(t.prompt),
      output: per1M(t.completion),
      cacheRead: per1M(t.input_cache_read),
      cacheWrite: per1M(t.input_cache_write),
    }))
    .sort((a, b) => a.minPromptTokens - b.minPromptTokens);
}

/** Самая выгодная площадка: цена уже со скидкой, нерабочие эндпоинты отброшены. */
function bestEndpoint(endpoints, opts) {
  const live = (endpoints || []).filter((e) => e?.pricing && !(Number(e.status) < 0));
  let best = null;
  for (const e of live) {
    const p = e.pricing;
    const tag = e.tag || null;
    const cand = {
      provider: e.provider_name || e.name || 'unknown',
      // slug для provider.order/only/getProvider: базовый провайдер (`relace`, `wafer`)
      providerSlug: tag ? tag.split('/')[0] : null,
      providerTag: tag,
      discount: Number(p.discount) || 0,
      input: per1M(p.prompt),
      output: per1M(p.completion),
      cacheRead: per1M(p.input_cache_read),
      cacheWrite: per1M(p.input_cache_write),
      context: Number(e.context_length) || 0,
      maxOutput: Number(e.max_completion_tokens) || 0,
      tiers: normalizeTiers(p),
    };
    cand.blended = blended(cand.input, cand.output, cand.cacheRead, opts);
    if (!best || cand.blended < best.blended || (cand.blended === best.blended && cand.output < best.output)) {
      best = cand;
    }
  }
  return best;
}

/** Только модели с чисто текстовым выходом: отсекаем генераторы картинок/аудио. */
const isChatText = (m) => {
  const out = m.architecture?.output_modalities || [];
  return (m.type ?? 'chat') === 'chat' && out.length === 1 && out[0] === 'text';
};

const modelFlags = (id) => ({
  batch: id.endsWith(':batch'),
  alias: id.startsWith('~'),
  router: id.startsWith('openrouter/'),
  freeVariant: id.endsWith(':free'),
});

function makeRecord(m, endpoints, opts) {
  const p = m.pricing || {};
  const list = {
    input: per1M(p.prompt),
    output: per1M(p.completion),
    cacheRead: per1M(p.input_cache_read),
    cacheWrite: per1M(p.input_cache_write),
    tiers: normalizeTiers(p),
  };
  list.blended = blended(list.input, list.output, list.cacheRead, opts);

  const best = opts.endpoints ? bestEndpoint(endpoints, opts) : null;
  const eff = best ?? {
    provider: m.top_provider?.name || 'OpenRouter',
    providerSlug: null,
    providerTag: null,
    discount: 0,
    input: list.input,
    output: list.output,
    cacheRead: list.cacheRead,
    cacheWrite: list.cacheWrite,
    context: 0,
    maxOutput: m.top_provider?.max_completion_tokens || 0,
    tiers: list.tiers,
    blended: list.blended,
  };
  const savingsPct = list.blended > 0 && eff.blended < list.blended ? 1 - eff.blended / list.blended : 0;

  return {
    id: m.id,
    name: m.name,
    canonicalSlug: m.canonical_slug || null,
    ...modelFlags(m.id),
    context: Math.max(eff.context || 0, m.context_length || 0),
    maxOutput: eff.maxOutput,
    reasoning: !!m.reasoning?.mandatory || (m.supported_parameters || []).includes('reasoning'),
    tools: (m.supported_parameters || []).includes('tools'),
    vision: (m.architecture?.input_modalities || []).includes('image'),
    free: eff.input === 0 && eff.output === 0,
    pricing: {
      provider: eff.provider,
      providerSlug: eff.providerSlug,
      providerTag: eff.providerTag,
      input: eff.input,
      output: eff.output,
      cacheRead: eff.cacheRead,
      cacheWrite: eff.cacheWrite,
      tiers: eff.tiers,
      discount: eff.discount,
      savingsPct,
      blended: eff.blended,
      list,
    },
  };
}

/** Пересчёт смешанной цены для строк, сохранённых в ранкинге (offline-режим). */
const rescore = (row, opts) => {
  const p = row.pricing;
  p.blended = blended(p.input, p.output, p.cacheRead, opts);
  p.list.blended = blended(p.list.input, p.list.output, p.list.cacheRead, opts);
  p.savingsPct = p.list.blended > 0 && p.blended < p.list.blended ? 1 - p.blended / p.list.blended : 0;
  return row;
};

function rank(rows, opts) {
  let out = rows.filter((r) => r.pricing.blended != null);
  if (!opts.includeBatch) out = out.filter((r) => !r.batch);
  if (opts.piOnly) out = out.filter((r) => r.pi);
  // топ-N по Model Rankings: только модели, реально попавшие в топ популярности
  if (opts.popularTop > 0) out = out.filter((r) => r.popularity && r.popularity.rank <= opts.popularTop);
  if (opts.minContext > 0) out = out.filter((r) => r.context >= opts.minContext);
  if (opts.requireTools) out = out.filter((r) => r.tools);
  if (opts.requireVision) out = out.filter((r) => r.vision);
  if (opts.freeOnly) out = out.filter((r) => r.free);
  out.sort(
    (a, b) =>
      a.pricing.blended - b.pricing.blended ||
      a.pricing.output - b.pricing.output ||
      a.pricing.input - b.pricing.input ||
      a.id.localeCompare(b.id),
  );
  return out;
}

// ---------------------------------------------------------------------------
// Сбор данных
// ---------------------------------------------------------------------------
/** Тарифы площадок: дисковый кэш с TTL, при --offline сеть не трогаем. */
async function collectEndpoints(models, opts, warnings) {
  const cachePath = join(opts.outDir, '.endpoints-cache.json');
  const cache = loadJson(cachePath, { entries: {} });
  const entries = cache.entries || {};
  const want = opts.endpointsTop > 0 ? models.slice(0, opts.endpointsTop) : models;
  const result = new Map();
  const stats = { fetched: 0, fromCache: 0, failed: 0 };

  await mapPool(want, opts.concurrency, async (m) => {
    const hit = entries[m.id];
    const fresh = hit && hoursAgo(hit.fetchedAt) < opts.maxAgeHours;
    if (fresh && !opts.refresh) {
      stats.fromCache++;
      result.set(m.id, hit.endpoints);
      return;
    }
    if (opts.offline) {
      if (hit) {
        stats.fromCache++;
        result.set(m.id, hit.endpoints);
      }
      return;
    }
    try {
      const data = await fetchJson(endpointUrl(m.id), opts.timeoutMs);
      const endpoints = data?.data?.endpoints || [];
      entries[m.id] = { fetchedAt: Date.now(), endpoints };
      result.set(m.id, endpoints);
      stats.fetched++;
    } catch (err) {
      stats.failed++;
      if (hit) {
        stats.fromCache++;
        result.set(m.id, hit.endpoints);
      } else {
        warnings.push(`эндпоинты ${m.id}: ${err.message}`);
      }
    }
  });

  if (!opts.offline && opts.endpoints) saveJson(cachePath, { savedAt: Date.now(), entries });
  return { result, stats };
}

/**
 * OpenRouter Model Rankings: дневная статистика использования.
 * Возвращает Map<catalogId, { rank, metric, value, tokens, requests }>.
 */
async function collectRankings(catalog, opts, warnings) {
  const cachePath = join(opts.outDir, '.rankings-cache.json');
  const cached = loadJson(cachePath, { rows: [] });
  let raw = Array.isArray(cached.rows) ? cached.rows : [];
  const fresh = cached.savedAt && hoursAgo(cached.savedAt) < opts.maxAgeHours && raw.length;

  if ((!fresh || opts.refresh) && !opts.offline) {
    try {
      const data = await fetchJson(opts.rankingsUrl, opts.timeoutMs);
      raw = data?.data || [];
      saveJson(cachePath, { savedAt: Date.now(), rows: raw });
    } catch (err) {
      warnings.push(`Model Rankings: ${err.message}`);
    }
  }

  // глубина истории
  const dates = [...new Set(raw.map((r) => r.date))].sort();
  const keep = new Set(dates.slice(-opts.popularDays));
  const rows = raw.filter((r) => keep.has(r.date));

  const byId = new Map();
  const byCanon = new Map();
  for (const m of catalog) {
    byId.set(m.id, m.id);
    const c = m.canonical_slug;
    if (c) for (const key of [c, stripDate(c)]) if (!byCanon.has(key)) byCanon.set(key, m.id);
  }

  const agg = new Map();
  let unmatched = 0;
  for (const row of rows) {
    const id = resolveRankedId(row, { byId, byCanon });
    if (!id) {
      unmatched++;
      continue;
    }
    const a = agg.get(id) || { tokens: 0, requests: 0 };
    a.tokens += (Number(row.total_prompt_tokens) || 0) + (Number(row.total_completion_tokens) || 0);
    a.requests += Number(row.count) || 0;
    agg.set(id, a);
  }

  const metric = opts.popularMetric;
  const listed = [...agg.entries()]
    .map(([id, a]) => ({ id, tokens: a.tokens, requests: a.requests, value: metric === 'requests' ? a.requests : a.tokens }))
    .sort((x, y) => y.value - x.value || x.id.localeCompare(y.id));

  const out = new Map();
  listed.forEach((row, i) => out.set(row.id, { ...row, rank: i + 1, metric }));
  return { map: out, stats: { days: keep.size, records: rows.length, models: out.size, unmatched } };
}

/** Разбор permaslug/варианта рейтингов в id каталога OpenRouter. */
function resolveRankedId(row, idx) {
  const suffix = !row.variant || row.variant === 'standard' ? '' : `:${row.variant}`;
  const bases = [row.model_permaslug, stripDate(row.model_permaslug)];
  const candidates = [];
  for (const base of bases) candidates.push(base + suffix, base);
  for (const c of candidates) if (idx.byId.has(c)) return idx.byId.get(c);
  for (const c of candidates) if (idx.byCanon.has(c)) return idx.byCanon.get(c);
  return null;
}

function attachPopularity(records, popMap) {
  for (const r of records) {
    const p = popMap.get(r.id);
    r.popularity = p ? { rank: p.rank, metric: p.metric, value: p.value, tokens: p.tokens, requests: p.requests } : null;
  }
}

/**
 * Overlay для pi: закрепляет каждую модель за найденной дешёвой площадкой
 * через provider.order — иначе OpenRouter сам выбирает провайдера по цене/скорости/надёжности.
 */
function buildPiOverlay(rows) {
  const overrides = {};
  for (const r of rows) {
    if (!r.pi) continue;
    const tag = r.pricing.providerTag || r.pricing.providerSlug;
    if (!tag) continue;
    overrides[r.id] = {
      samplingParams: { provider: { order: [tag], allow_fallbacks: true } },
    };
  }
  return {
    $schema: 'https://pi.dev/schemas/models.schema.json',
    providers: { openrouter: { modelOverrides: overrides } },
  };
}

/** Вмерджить overlay в models.json pi, сохранив остальные провайдеры (бэкап рядом). */
function applyPiOverlay(overlay, opts) {
  const modelsPath = join(dirname(opts.piStore), 'models.json');
  const current = loadJson(modelsPath, {}) || {};
  if (existsSync(modelsPath)) copyFileSync(modelsPath, `${modelsPath}.bak`);
  current.providers = current.providers || {};
  const or = (current.providers.openrouter = current.providers.openrouter || {});
  or.modelOverrides = { ...(or.modelOverrides || {}), ...overlay.providers.openrouter.modelOverrides };
  saveJson(modelsPath, current);
  return { modelsPath, backupPath: `${modelsPath}.bak` };
}

function loadPiModels(storePath) {
  const store = loadJson(storePath, null);
  const map = new Map();
  if (!store || typeof store !== 'object') return map;
  for (const [provider, entry] of Object.entries(store)) {
    for (const m of entry?.models || []) {
      if (!m?.id) continue;
      map.set(`${provider}/${m.id}`, {
        provider,
        id: m.id,
        cost: m.cost || null,
        contextWindow: m.contextWindow || 0,
        maxTokens: m.maxTokens || 0,
      });
    }
  }
  return map;
}

// ---------------------------------------------------------------------------
// Вывод
// ---------------------------------------------------------------------------
const fmt = (n) => {
  if (!n) return '0';
  if (n >= 100) return n.toFixed(0);
  if (n >= 1) return n.toFixed(2);
  return n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
};
const fmtK = (n) => (n ? `${Math.round(n / 1000)}K` : '—');
const pct = (x) => `${(x * 100).toFixed(0)}%`;

const fmtTokens = (n) => {
  if (!n) return '—';
  const [v, u] = n >= 1e12 ? [n / 1e12, 'T'] : n >= 1e9 ? [n / 1e9, 'B'] : n >= 1e6 ? [n / 1e6, 'M'] : [n / 1e3, 'K'];
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)}${u}`;
};

/** Колонки таблицы: при наличии популярности добавляется её ранг из Model Rankings. */
function buildColumns(rows) {
  const showRank = rows.some((r) => r.popularity);
  const cols = [];
  if (showRank) {
    cols.push({ h: 'РАНГ', w: 4, left: false, right: true, get: (r) => (r.popularity ? `#${r.popularity.rank}` : '—') });
  }
  cols.push(
    { h: '#', w: 4, left: false, right: true, get: (_r, i) => String(i + 1) },
    { h: 'МОДЕЛЬ', w: 44, left: true, right: false, get: (r) => (r.free ? '🆓 ' : '') + r.id },
    { h: 'ПЛОЩАДКА', w: 15, left: true, right: false, get: (r) => r.pricing.provider },
    { h: 'ВХОД', w: 8, left: false, right: true, get: (r) => fmt(r.pricing.input) },
    { h: 'ВЫХОД', w: 8, left: false, right: true, get: (r) => fmt(r.pricing.output) },
    { h: 'КЭШ', w: 8, left: false, right: true, get: (r) => fmt(r.pricing.cacheRead) },
    { h: 'СМЕШ.', w: 9, left: false, right: true, get: (r) => fmt(r.pricing.blended) },
    { h: 'СКИДКА', w: 7, left: false, right: true, get: (r) => (r.pricing.savingsPct > 0 ? pct(r.pricing.savingsPct) : '-') },
    { h: 'КОНТ.', w: 7, left: false, right: true, get: (r) => fmtK(r.context) },
    { h: 'T', w: 1, left: false, right: true, get: (r) => (r.tools ? 'y' : '-') },
  );
  return cols;
}

function renderMarkdown(rows, meta) {
  const cols = buildColumns(rows);
  const L = [];
  L.push(meta.popularTop > 0 ? `# OpenRouter — топ-${meta.popularTop} по Model Rankings, от дешёвых к дорогим` : '# OpenRouter — тарифы от дешёвых к дорогим');
  L.push('');
  L.push(`Сгенерировано: ${meta.generatedAt}`);
  L.push('');
  if (meta.popularTop > 0) {
    L.push(`Список ограничен топ-${meta.popularTop} моделей OpenRouter Model Rankings ` +
      `(${meta.popularity.metric === 'requests' ? 'запросы' : 'токены'}, ${meta.popularity.days} дн.), затем — сортировка по цене.`);
    L.push('');
  }
  L.push(`Профиль расчёта: смешанная цена = ${meta.inputShare} × вход + ${(1 - meta.inputShare).toFixed(2)} × выход ` +
    `(USD за 1M токенов), доля попаданий в кэш — ${meta.cacheHit}.`);
  L.push('');
  L.push(`Тарифы площадок: ${meta.stats.fetched} свежих, ${meta.stats.fromCache} из кэша, ` +
    `${meta.stats.failed} недоступно. Каталог: ${meta.stats.catalogFrom}.`);
  if (meta.popularity) {
    L.push(`Model Rankings: ${meta.popularity.models} моделей за ${meta.popularity.days} дн. ` +
      `(${meta.popularity.records} записей, не сопоставлено ${meta.popularity.unmatched}).`);
  }
  L.push('');
  L.push('| ' + cols.map((c) => c.h).join(' | ') + ' |');
  L.push('|' + cols.map((c) => (c.left ? '---' : '---:')).join('|') + '|');
  rows.forEach((r, i) => {
    const cells = cols.map((c) => c.get(r, i));
    cells[cols.findIndex((c) => c.h === 'СМЕШ.')] = `**${fmt(r.pricing.blended)}**`;
    L.push('| ' + cells.join(' | ') + ' |');
  });
  L.push('');
  L.push('> «Скидка» — экономия относительно прайс-листа OpenRouter за счёт промо-тарифа площадки.');
  L.push('> «РАНГ» — место модели в Model Rankings OpenRouter по объёму использования.');
  L.push('> Площадка — та, к которой приводит OpenRouter `provider.sort`/`:floor`; slug для закрепления — в JSON (`pricing.providerTag`).');
  L.push('> Ступенчатые тарифы (`pricing.overrides`) и полные данные — в `openrouter-ranking.json`.');
  L.push('');
  return L.join('\n');
}

function renderConsole(rows, limit, meta) {
  const shown = limit > 0 ? rows.slice(0, limit) : rows;
  const cols = buildColumns(rows);
  const L = [];
  L.push('');
  if (meta.popularTop > 0) {
    L.push(`OpenRouter Model Rankings: топ-${meta.popularTop} по ${meta.popularity.metric === 'requests' ? 'запросам' : 'токенам'} ` +
      `(${meta.popularity.days} дн.), среди них ${rows.length} с тарифами — от дешёвых к дорогим (USD/1M).`);
  } else {
    L.push(`OpenRouter: ${rows.length} chat-моделей, отсортировано по смешанной цене (USD/1M).`);
  }
  L.push(`профиль: вход ${(meta.inputShare * 100).toFixed(0)}% / выход ${((1 - meta.inputShare) * 100).toFixed(0)}%, кэш ${(meta.cacheHit * 100).toFixed(0)}%`);
  L.push('');
  L.push(cols.map((c) => (c.left ? c.h.padEnd(c.w) : c.h.padStart(c.w))).join(' '));
  shown.forEach((r, i) => {
    L.push(
      cols
        .map((c) => {
          const v = String(c.get(r, i));
          return c.left ? v.slice(0, c.w).padEnd(c.w) : v.slice(0, c.w).padStart(c.w);
        })
        .join(' '),
    );
  });
  if (limit > 0 && rows.length > limit) L.push(`… ещё ${rows.length - limit} (--limit 0 — все)`);
  L.push('');
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const warnings = [];
  mkdirSync(opts.outDir, { recursive: true });
  const rankingPath = join(opts.outDir, 'openrouter-ranking.json');
  const saved = loadJson(rankingPath, null);

  let rows;
  let stats;

  if (opts.offline) {
    if (!saved) throw new Error(`--offline: нет сохранённого ранкинга ${rankingPath}`);
    rows = rank(saved.models.map((r) => rescore(structuredClone(r), opts)), opts);
    for (const r of rows) if (!('pi' in r)) r.pi = null;
    stats = { ...(saved.stats || {}), catalogFrom: 'cache', considered: saved.models.length, ranked: rows.length };
  } else {
    let catalog;
    try {
      catalog = (await fetchJson(MODELS_URL, opts.timeoutMs)).data;
    } catch (err) {
      if (!saved) throw err;
      warnings.push(`каталог моделей недоступен (${err.message}); отдаю сохранённый ранкинг`);
      rows = rank(saved.models.map((r) => rescore(structuredClone(r), opts)), opts);
      stats = { ...(saved.stats || {}), catalogFrom: 'cache', considered: saved.models.length, ranked: rows.length };
      finish(rows, stats, warnings, opts, rankingPath);
      return;
    }
    const chat = catalog.filter(isChatText);
    const { result, stats: epStats } = opts.endpoints
      ? await collectEndpoints(chat, opts, warnings)
      : { result: new Map(), stats: { fetched: 0, fromCache: 0, failed: 0 } };
    const records = chat.map((m) => makeRecord(m, result.get(m.id), opts));
    const piMap = loadPiModels(opts.piStore);
    for (const r of records) r.pi = piMap.get(`openrouter/${r.id}`) || null;

    let popStats = null;
    if (opts.rankings) {
      const { map, stats: rStats } = await collectRankings(catalog, opts, warnings);
      attachPopularity(records, map);
      popStats = rStats;
    }

    rows = rank(records, opts);
    stats = { catalogFrom: 'network', considered: records.length, ranked: rows.length, ...epStats };
    if (popStats) stats.popularity = popStats;
  }

  finish(rows, stats, warnings, opts, rankingPath);
}

function finish(rows, stats, warnings, opts, rankingPath) {
  const piMap = loadPiModels(opts.piStore);
  for (const r of rows) r.pi = piMap.get(`openrouter/${r.id}`) || null;

  const ranking = {
    generatedAt: new Date().toISOString(),
    source: MODELS_URL,
    params: {
      inputShare: opts.inputShare,
      cacheHit: opts.cacheHit,
      minContext: opts.minContext,
      requireTools: opts.requireTools,
      requireVision: opts.requireVision,
      freeOnly: opts.freeOnly,
      includeBatch: opts.includeBatch,
      piOnly: opts.piOnly,
      endpoints: opts.endpoints,
      popularTop: opts.popularTop,
      popularMetric: opts.popularMetric,
      popularDays: opts.popularDays,
    },
    stats,
    models: rows,
  };

  saveJson(rankingPath, ranking);
  const meta = {
    generatedAt: ranking.generatedAt,
    inputShare: opts.inputShare,
    cacheHit: opts.cacheHit,
    popularTop: opts.popularTop,
    stats,
    popularity:
      stats.popularity ||
      (opts.popularTop > 0
        ? { days: opts.popularDays, records: 0, models: rows.length, unmatched: 0, metric: opts.popularMetric }
        : null),
  };
  const mdPath = join(dirname(rankingPath), 'RANKING.md');
  writeFileSync(mdPath, renderMarkdown(rows, meta));

  let overlay = null;
  let overlayPaths = null;
  if (opts.emitPiOverlay) {
    overlay = buildPiOverlay(rows);
    meta.overlayPath = join(dirname(rankingPath), 'pi-models-overlay.json');
    saveJson(meta.overlayPath, overlay);
    if (opts.piApply) overlayPaths = applyPiOverlay(overlay, opts);
  }

  if (opts.json) {
    process.stdout.write(JSON.stringify(ranking) + '\n');
  } else if (!opts.quiet) {
    process.stdout.write(renderConsole(rows, opts.limit, meta));
    process.stdout.write(`Сохранено: ${mdPath}\n           ${rankingPath}\n`);
    if (meta.overlayPath) {
      process.stdout.write(`Overlay:  ${meta.overlayPath} (${Object.keys(overlay.providers.openrouter.modelOverrides).length} моделей)\n`);
      if (overlayPaths) process.stdout.write(`Применён: ${overlayPaths.modelsPath} (бэкап: ${overlayPaths.backupPath})\n`);
      else process.stdout.write('  (применить: --pi-apply — закрепит provider.order в .pi/agent/models.json)\n');
    }
    if (warnings.length) process.stdout.write(`Предупреждений: ${warnings.length} — ${warnings[0]}\n`);
  }
}

main().catch((err) => {
  console.error(`openrouter-cheapest: ${err.message}`);
  process.exit(1);
});
