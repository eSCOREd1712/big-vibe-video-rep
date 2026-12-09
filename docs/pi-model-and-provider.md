# Как в pi выбрать модель и площадку OpenRouter

## Главное, что нужно понять

- В pi «провайдер» — это `openrouter`. Площадки OpenRouter (Relace, Baidu, Wafer,
  Upstage…) в pi отдельными провайдерами **не** являются.
- Площадку выбирает сам OpenRouter. По умолчанию (default routing) он смотрит на
  эффективную цену, скорость, задержку и надёжность — то есть **не гарантирует**
  самую дешёвую площадку.
- Управлять выбором площадки можно полем `provider` в теле запроса. pi пробрасывает
  это поле из `models.json`:

  `providers.openrouter.modelOverrides["<model-id>"].samplingParams.provider`

Проверено: pi действительно отправляет `provider` в запрос к OpenRouter.

---

## Шаг 1. Узнать модель и дешёвую площадку

```bash
# топ-30 по OpenRouter Model Rankings, дешёвые сверху + узнать slug площадок
npm run cheap

# кто именно дешевле у конкретной модели (pricing.providerTag, напр. relace/fp4)
python3 - <<'EOF'
import json
d = json.load(open('tools/out/openrouter-ranking.json'))
m = next(x for x in d['models'] if x['id'] == 'z-ai/glm-5.3-flash')
p = m['pricing']
print(f"{m['id']}: {p['provider']} slug={p['providerTag']} "
      f"in={p['input']} out={p['output']} blended={p['blended']} discount={p['savingsPct']:.2f}")
EOF
```

Полный JSON-ранкинг: `tools/out/openrouter-ranking.json`,
человекочитаемый: `tools/out/RANKING.md`.

> `pricing.discount` — промо площадки. `savingsPct` — насколько площадка дешевле
> прайс-листа OpenRouter (часто это и есть «скидка», хотя промо нет).

---

## Шаг 2. Закрепить площадку за моделью

Автоматически (рекомендуется) — overlay привязывает каждую модель топа к её самой
дешёвой площадке:

```bash
node tools/openrouter-cheapest.mjs --emit-pi-overlay            # только сгенерировать
node tools/openrouter-cheapest.mjs --emit-pi-overlay --pi-apply # вмерджить в .pi/agent/models.json
```

`--pi-apply` делает бэкап `.pi/agent/models.json.bak` и дописывает:

```json
{
  "providers": {
    "openrouter": {
      "modelOverrides": {
        "z-ai/glm-5.3-flash": {
          "samplingParams": {
            "provider": { "order": ["relace/fp4"], "allow_fallbacks": true }
          }
        }
      }
    }
  }
}
```

Вручную то же самое — добавь `modelOverrides` в `.pi/agent/models.json`. После
правки файла открой `/model` (pi перечитывает `models.json`).

### Варианты политики маршрутизации

| Что хотите | `provider` |
|---|---|
| Самый дешёвый эндпоинт, с откатом | `{ "sort": "price" }` |
| Закрепить площадку, но с откатом | `{ "order": ["relace/fp4"], "allow_fallbacks": true }` |
| Строго только эта площадка | `{ "order": ["relace/fp4"], "allow_fallbacks": false }` или `{ "only": ["relace/fp4"] }` |
| Не дороже потолка | `{ "sort": "price", "max_price": { "prompt": 0.05, "completion": 0.1 } }` |
| Только с поддержкой инструментов | `{ "require_parameters": true }` |

Плюс суффиксы имени модели: `:floor` (сортировка по цене) и `:nitro` (по скорости).
Они отключают default routing, но их нет в каталоге pi — чтобы пользоваться,
добавь модель вручную:

```json
{
  "providers": {
    "openrouter": {
      "models": [
        { "id": "z-ai/glm-5.3-flash:floor", "name": "GLM 5.3 Flash (floor price)" }
      ]
    }
  }
}
```

---

## Шаг 3. Выбрать модель в pi

| Способ | Как |
|---|---|
| Быстрый пикер дешёвых | `/cheap` — топ-30 по Model Rankings, дешёвые сверху, выбор стрелками |
| Обновить ранкинг | `/cheap-refresh` |
| Стандартный выбор | `/model` → поиск по `z-ai/glm-5.3-flash` |
| Циклический перебор | `Ctrl+P` (состав задаётся `/scoped-models`) |
| Сразу при запуске | `pi --provider openrouter --model "z-ai/glm-5.3-flash"` |

`/cheap` вызывает `pi.setModel()` — смена модели на сессию, состав площадки при этом
берётся из `modelOverrides` (шаг 2).

---

## Шаг 4. Проверить, какая площадка реально ответила

1. Что pi **отправил** — хук (быстрая проверка):

   ```ts
   // .pi/extensions/payload-probe.ts
   import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
   export default function (pi: ExtensionAPI) {
     pi.on("before_provider_request", (event) => {
       console.log("provider:", JSON.stringify((event.payload as any).provider));
     });
   }
   ```
   Запуск: `pi -e .pi/extensions/payload-probe.ts -p "привет"`

2. Кто **ответил** — по `responseId` из JSON-вывода pi:

   ```bash
   KEY=$(python3 -c "import json;d=json.load(open('.pi/agent/auth.json'));print([v for p in d.values() for v in ([p] if isinstance(p,str) else p.values()) if isinstance(v,str) and v.startswith('sk-')][0])")
   curl -s -H "Authorization: Bearer $KEY" \
     "https://openrouter.ai/api/v1/generation?id=<responseId>" | python3 -m json.tool | grep -E 'model|provider_name|total_cost'
   ```

   Вернёт `"provider_name": "Relace"` и `total_cost`.

3. Веб-дашборд: `https://openrouter.ai/activity` — там видно площадку и цену по каждому запросу.

---

## Оговорки

- `sort: "price"` и `order` могут привести на fp4-квантизацию (дешевле, качество ниже).
  Если площадка нестабильна — оставь `allow_fallbacks: true` или выбери не самый дешёвый,
  а следующий эндпоинт из JSON-ранкинга.
- Свежесть тарифов: `npm run cheap` (TTL 6 ч) или `--refresh`. Без сети — `--offline`.
- Цены в ранкинге — USD за 1M токенов; итог запроса смотри в шаге 4.
