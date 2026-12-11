/**
 * cheapest-model — подсказывает и переключает pi на самые дешёвые модели OpenRouter.
 *
 * Работает поверх ранкинга, который строит `scripts/openrouter-cheapest.mjs`
 * (scripts/out/openrouter-ranking.json): цены со скидками площадок, отсортированы
 * от дешёвых к дорогим.
 *
 * Команды:
 *   /cheap [N]        — выбрать модель из топ-N самых дешёвых (по умолчанию 20)
 *   /cheap-refresh    — пересобрать ранкинг из OpenRouter (форс-обновление тарифов)
 *
 * При старте сессии:
 *   - если ранкинг устарел (> 6 ч), запускает обновление в фоне;
 *   - иначе показывает в статусе самую дешёвую модель и подсказку «/cheap».
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';

const SCRIPT_REL = join('scripts', 'openrouter-cheapest.mjs');
const RANKING_REL = join('scripts', 'out', 'openrouter-ranking.json');
const STALE_HOURS = 6;
const DEFAULT_TOP_N = 20;
/** Как собирать ранкинг: топ-N OpenRouter Model Rankings, затем сортировка по цене. */
const POPULAR_TOP = 30;
const REFRESH_ARGS = ['--popular-top', String(POPULAR_TOP)];
const STATUS_KEY = 'cheapest-model';

interface RankingRow {
  id: string;
  name: string;
  tools: boolean;
  vision: boolean;
  context: number;
  batch: boolean;
  alias: boolean;
  router: boolean;
  free: boolean;
  pi: { provider: string; id: string } | null;
  pricing: {
    provider: string;
    input: number;
    output: number;
    cacheRead: number;
    blended: number;
    discount: number;
    savingsPct: number;
    list: { input: number; output: number; blended: number };
  };
}

interface Ranking {
  path: string;
  generatedAt: string;
  params: { popularTop?: number; [key: string]: unknown };
  stats: Record<string, unknown>;
  models: RankingRow[];
}

/**
 * Корни поиска: сначала глобальный pi-каталог (`~/.pi/agent`), затем его корень
 * `~/.pi` (legacy `~/.pi/tools/`), затем cwd.
 * Глобальный `~/.pi/agent/scripts/openrouter-cheapest.mjs` — канонический, поэтому он
 * выигрывает у устаревших копий внутри проектов.
 */
function projectRoots(ctx: ExtensionContext): string[] {
  const roots: string[] = [];
  try {
    roots.push(getAgentDir());
    roots.push(dirname(getAgentDir()));
  } catch {
    /* getAgentDir недоступен — обойдёмся cwd */
  }
  roots.push(ctx.cwd);
  return [...new Set(roots)];
}

function locate(ctx: ExtensionContext, rel: string): string | null {
  for (const root of projectRoots(ctx)) {
    const candidate = join(root, rel);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function readRanking(ctx: ExtensionContext): Ranking | null {
  const path = locate(ctx, RANKING_REL);
  if (!path) return null;
  try {
    const data = JSON.parse(readFileSync(path, 'utf8')) as Omit<Ranking, 'path'>;
    if (!Array.isArray(data?.models)) return null;
    return { path, ...data };
  } catch {
    return null;
  }
}

const ageHours = (iso: string) => (Date.now() - Date.parse(iso)) / 36e5;

/** UI-вызов, безопасный к «протухшему» ctx после замены/перезагрузки сессии. */
function safe(fn: () => void): void {
  try {
    fn();
  } catch {
    /* ctx устарел — молча пропускаем */
  }
}

const fmtPrice = (n: number) => (n === 0 ? '0' : n >= 1 ? n.toFixed(2) : n.toFixed(4));

function labelFor(row: RankingRow, index: number): string {
  const p = row.pricing;
  const parts = [
    `${String(index + 1).padStart(2, ' ')}. ${row.free ? '🆓' : '  '} ${row.id}`,
    `$${fmtPrice(p.blended)}/1M`,
    `(вход $${fmtPrice(p.input)} / выход $${fmtPrice(p.output)})`,
  ];
  if (p.savingsPct > 0) parts.push(`скидка −${Math.round(p.savingsPct * 100)}%`);
  parts.push(`· ${p.provider}`);
  return parts.join(' ');
}

async function runScript(pi: ExtensionAPI, ctx: ExtensionContext, extraArgs: string[] = REFRESH_ARGS): Promise<Ranking | null> {
  const script = locate(ctx, SCRIPT_REL);
  if (!script) {
    ctx.ui.notify(`Не найден ${SCRIPT_REL} — ожидается ~/.pi/agent/scripts/openrouter-cheapest.mjs`, 'error');
    return null;
  }
  safe(() => ctx.ui.setStatus(STATUS_KEY, 'обновляю тарифы OpenRouter…'));
  try {
    const res = await pi.exec('node', [script, '--quiet', ...extraArgs], { timeout: 180_000 });
    if (res.code !== 0) {
      const line = (res.stderr || '').trim().split('\n').pop() || `код ${res.code}`;
      safe(() => ctx.ui.notify(`openrouter-cheapest: ${line}`, 'error'));
      return null;
    }
  } catch (err) {
    safe(() => ctx.ui.notify(`openrouter-cheapest: ${(err as Error).message}`, 'error'));
    return null;
  } finally {
    safe(() => ctx.ui.setStatus(STATUS_KEY, undefined));
  }
  return readRanking(ctx);
}

/** Топ самых дешёвых моделей, которые реально доступны в pi. */
function cheapChoices(pi: ExtensionAPI, ctx: ExtensionContext, ranking: Ranking, n: number) {
  const picks: { row: RankingRow; model: ReturnType<typeof ctx.modelRegistry.find> }[] = [];
  const labels: string[] = [];
  for (const row of ranking.models) {
    if (picks.length >= n) break;
    if (!row.pi) continue;
    const model = ctx.modelRegistry.find('openrouter', row.id);
    if (!model) continue;
    picks.push({ row, model });
    labels.push(labelFor(row, picks.length - 1));
  }
  return { picks, labels };
}

export default function (pi: ExtensionAPI) {
  pi.registerCommand('cheap', {
    description: 'Модели OpenRouter от дешёвых к дорогим: выбрать и переключиться',
    handler: async (args, ctx) => {
      const requested = Number.parseInt(String(args ?? '').trim(), 10);
      const n = Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_TOP_N;

      let ranking = readRanking(ctx);
      // пересобираем, если ранкинга нет или он собран без ограничения по Model Rankings
      if (!ranking || ranking.params?.popularTop !== POPULAR_TOP) {
        ctx.ui.notify(`Собираю топ-${POPULAR_TOP} OpenRouter Model Rankings и цены…`, 'info');
        ranking = (await runScript(pi, ctx)) ?? ranking;
      }
      if (!ranking) return;

      const { picks, labels } = cheapChoices(pi, ctx, ranking, n);
      if (!picks.length) {
        safe(() => ctx.ui.notify('Нет моделей OpenRouter, доступных в pi — проверь /login', 'warning'));
        return;
      }

      const title = `OpenRouter: дешёвые → дорогие (${ranking.generatedAt.slice(0, 16).replace('T', ' ')})`;
      const choice = await ctx.ui.select(title, labels);
      if (!choice) return;

      const index = labels.indexOf(choice);
      const pick = picks[index];
      if (!pick?.model) return;

      const ok = await pi.setModel(pick.model);
      if (ok) {
        safe(() => ctx.ui.notify(`Модель: ${pick.row.id} — $${fmtPrice(pick.row.pricing.blended)}/1M`, 'info'));
        safe(() => ctx.ui.setStatus(STATUS_KEY, `💸 ${pick.row.id} $${fmtPrice(pick.row.pricing.blended)}/1M`));
      } else {
        safe(() => ctx.ui.notify(`Нет доступа к ${pick.row.id} — проверь авторизацию провайдера openrouter`, 'error'));
      }
    },
  });

  pi.registerCommand('cheap-refresh', {
    description: 'Пересобрать ранкинг тарифов OpenRouter (форс-обновление)',
    handler: async (_args, ctx) => {
      const ranking = await runScript(pi, ctx, ['--refresh', ...REFRESH_ARGS]);
      if (!ranking) return;
      const cheapest = ranking.models.find((r) => r.pi);
      safe(() =>
        ctx.ui.notify(
          `Тарифы обновлены: ${ranking.models.length} моделей` +
            (cheapest ? `, самая дешёвая — ${cheapest.id} $${fmtPrice(cheapest.pricing.blended)}/1M` : ''),
          'info',
        ),
      );
      if (cheapest) {
        safe(() => ctx.ui.setStatus(STATUS_KEY, `💸 ${cheapest.id} $${fmtPrice(cheapest.pricing.blended)}/1M · /cheap`));
      }
    },
  });

  pi.on('session_start', async (_event, ctx) => {
    let ranking = readRanking(ctx);
    if (!ranking) return;

    const wrongShape = ranking.params?.popularTop !== POPULAR_TOP;
    if (wrongShape || ageHours(ranking.generatedAt) > STALE_HOURS) {
      ctx.ui.notify(
        wrongShape
          ? `Ранкинг собран не по Model Rankings — пересобираю топ-${POPULAR_TOP} в фоне (или /cheap-refresh)`
          : 'Тарифы OpenRouter устарели — обновляю в фоне (или /cheap-refresh)',
        'info',
      );
      // не блокируем старт сессии; UI-вызовы защищены от устаревшего ctx
      void runScript(pi, ctx, ['--refresh', ...REFRESH_ARGS]).then((fresh) => {
        const cheapest = fresh?.models.find((r) => r.pi);
        if (!cheapest) return;
        safe(() => ctx.ui.setStatus(STATUS_KEY, `💸 ${cheapest.id} $${fmtPrice(cheapest.pricing.blended)}/1M · /cheap`));
        safe(() =>
          ctx.ui.notify(`Самая дешёвая модель: ${cheapest.id} — $${fmtPrice(cheapest.pricing.blended)}/1M (/cheap)`, 'info'),
        );
      });
      return;
    }

    const cheapest = ranking.models.find((r) => r.pi);
    if (!cheapest) return;
    const current = ctx.model;
    const onCheapest = current?.provider === 'openrouter' && current.id === cheapest.id;
    safe(() =>
      ctx.ui.setStatus(
        STATUS_KEY,
        onCheapest
          ? `💸 уже самая дешёвая: ${cheapest.id}`
          : `💸 дешевле есть: ${cheapest.id} $${fmtPrice(cheapest.pricing.blended)}/1M · /cheap`,
      ),
    );
  });
}
