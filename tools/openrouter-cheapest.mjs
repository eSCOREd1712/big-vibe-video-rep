#!/usr/bin/env node
/**
 * openrouter-cheapest.mjs — ранжирование моделей OpenRouter по реальной цене.
 *
 * Что делает:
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
 *   node tools/openrouter-cheapest.mjs                        # топ-25, обновить кэш
 *   node tools/openrouter-cheapest.mjs --limit 0              # весь список
 *   node tools/openrouter-cheapest.mjs --tools --min-context 200000
 *   node tools/openrouter-cheapest.mjs --input-share 0.8 --cache-hit 0.5
 *   node tools/openrouter-cheapest.mjs --offline              # только из сохранённого ранкинга
 *   node tools/openrouter-cheapest.mjs --refresh              # форс-перезапрос тарифов
 *
 * Переменная окружения OPENROUTER_API_KEY не обязательна, но повышает лимиты.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(HERE, '..');
const MODELS_URL = 'https://openrouter.ai/api/v1/models';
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
    const cand = {
      provider: e.provider_name || e.name || 'unknown',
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
    ...modelFlags(m.id),
    context: Math.max(eff.context || 0, m.context_length || 0),
    maxOutput: eff.maxOutput,
    reasoning: !!m.reasoning?.mandatory || (m.supported_parameters || []).includes('reasoning'),
    tools: (m.supported_parameters || []).includes('tools'),
    vision: (m.architecture?.input_modalities || []).includes('image'),
    free: eff.input === 0 && eff.output === 0,
    pricing: {
      provider: eff.provider,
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

function renderMarkdown(rows, meta) {
  const L = [];
  L.push('# OpenRouter — тарифы от дешёвых к дорогим');
  L.push('');
  L.push(`Сгенерировано: ${meta.generatedAt}`);
  L.push('');
  L.push(`Профиль расчёта: смешанная цена = ${meta.inputShare} × вход + ${(1 - meta.inputShare).toFixed(2)} × выход ` +
    `(USD за 1M токенов), доля попаданий в кэш — ${meta.cacheHit}.`);
  L.push('');
  L.push(`Тарифы площадок: ${meta.stats.fetched} свежих, ${meta.stats.fromCache} из кэша, ` +
    `${meta.stats.failed} недоступно. Каталог: ${meta.stats.catalogFrom}.`);
  L.push('');
  L.push('| # | Модель | Площадка | Вход | Выход | Кэш‑чт. | **Смешанная** | Скидка | Контекст | Инстр. |');
  L.push('|---:|---|---|---:|---:|---:|---:|---:|---:|:--:|');
  rows.forEach((r, i) => {
    const p = r.pricing;
    L.push(
      `| ${i + 1} | ${r.free ? '🆓 ' : ''}\`${r.id}\` | ${p.provider} | ${fmt(p.input)} | ${fmt(p.output)} | ` +
        `${fmt(p.cacheRead)} | **${fmt(p.blended)}** | ${p.savingsPct > 0 ? pct(p.savingsPct) : '—'} | ` +
        `${fmtK(r.context)} | ${r.tools ? '✓' : '—'} |`,
    );
  });
  L.push('');
  L.push('> «Скидка» — экономия относительно прайс-листа OpenRouter за счёт промо-тарифа площадки.');
  L.push('> Ступенчатые тарифы (`pricing.overrides`) и полные данные — в `openrouter-ranking.json`.');
  L.push('');
  return L.join('\n');
}

function renderConsole(rows, limit, meta) {
  const shown = limit > 0 ? rows.slice(0, limit) : rows;
  const L = [];
  L.push('');
  L.push(`OpenRouter: ${rows.length} chat-моделей, отсортировано по смешанной цене (USD/1M).`);
  L.push(`профиль: вход ${(meta.inputShare * 100).toFixed(0)}% / выход ${((1 - meta.inputShare) * 100).toFixed(0)}%, кэш ${(meta.cacheHit * 100).toFixed(0)}%`);
  L.push('');
  const w = [4, 44, 15, 8, 8, 8, 9, 7, 8, 1];
  const hdr = ['#', 'МОДЕЛЬ', 'ПЛОЩАДКА', 'ВХОД', 'ВЫХОД', 'КЭШ', 'СМЕШ.', 'СКИДКА', 'КОНТ.', 'T'];
  L.push(hdr.map((h, i) => (i <= 2 ? h.padEnd(w[i]) : h.padStart(w[i]))).join(' '));
  shown.forEach((r, i) => {
    const p = r.pricing;
    const cells = [
      String(i + 1),
      (r.free ? '🆓 ' : '') + r.id,
      p.provider,
      fmt(p.input),
      fmt(p.output),
      fmt(p.cacheRead),
      fmt(p.blended),
      p.savingsPct > 0 ? pct(p.savingsPct) : '-',
      fmtK(r.context),
      r.tools ? 'y' : '-',
    ];
    L.push(cells.map((c, j) => (j <= 2 ? String(c).slice(0, w[j]).padEnd(w[j]) : String(c).padStart(w[j]))).join(' '));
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
    stats = { catalogFrom: 'cache', considered: saved.models.length, ranked: rows.length, fetched: 0, fromCache: 0, failed: 0 };
  } else {
    let catalog;
    try {
      catalog = (await fetchJson(MODELS_URL, opts.timeoutMs)).data;
    } catch (err) {
      if (!saved) throw err;
      warnings.push(`каталог моделей недоступен (${err.message}); отдаю сохранённый ранкинг`);
      rows = rank(saved.models.map((r) => rescore(structuredClone(r), opts)), opts);
      stats = { catalogFrom: 'cache', considered: saved.models.length, ranked: rows.length, fetched: 0, fromCache: 0, failed: 0 };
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
    rows = rank(records, opts);
    stats = { catalogFrom: 'network', considered: records.length, ranked: rows.length, ...epStats };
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
    },
    stats,
    models: rows,
  };

  saveJson(rankingPath, ranking);
  const mdPath = join(dirname(rankingPath), 'RANKING.md');
  writeFileSync(
    mdPath,
    renderMarkdown(rows, {
      generatedAt: ranking.generatedAt,
      inputShare: opts.inputShare,
      cacheHit: opts.cacheHit,
      stats,
    }),
  );

  if (opts.json) {
    process.stdout.write(JSON.stringify(ranking) + '\n');
  } else if (!opts.quiet) {
    process.stdout.write(renderConsole(rows, opts.limit, opts));
    process.stdout.write(`Сохранено: ${mdPath}\n           ${rankingPath}\n`);
    if (warnings.length) process.stdout.write(`Предупреждений: ${warnings.length} — ${warnings[0]}\n`);
  }
}

main().catch((err) => {
  console.error(`openrouter-cheapest: ${err.message}`);
  process.exit(1);
});
