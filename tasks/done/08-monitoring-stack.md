# 08. Стек мониторинга на сервере hshp (Prometheus + Grafana + node-exporter + cAdvisor + blackbox)

## Контекст / зачем
Прод-сервер проекта (docker: nginx-proxy 80/443 + big-vibe-video :3000, машина 1 CPU / 2 GB RAM / 30 GB диск)
не имеет наблюдаемости: непонятно потребление CPU/памяти, состояние контейнеров, живость приложения.
Разворачиваем лёгкий стек метрик и визуализацию.

## Цель
На сервере работает стек мониторинга в `/opt/monitoring/` (отдельный docker compose, systemd-автозапуск).
Веб-интерфейс Grafana доступен ТОЛЬКО локально на сервере (SSH-туннель), без пароля.
Видны: дашборд хоста (CPU, RAM, диск, load) и дашборд контейнеров (CPU/RAM по каждому контейнеру,
включая big-vibe-video, nginx-proxy) + проба живости `/api/health`. Метрики хранятся 5 дней.

## Acceptance criteria
- [ ] На сервере есть `/opt/monitoring/docker-compose.yml`; `docker compose -f /opt/monitoring/docker-compose.yml ps` — все сервисы Up.
- [ ] Порты Prometheus/Grafana/node-exporter/cAdvisor/blackbox привязаны только к 127.0.0.1 (`ss -tlnp | grep -E '9090|3001|9100|8080|9115'` — только 127.0.0.1); наружу по-прежнему открыты только 22/80/443.
- [ ] Grafana доступна с машины разработчика через `ssh -L 3001:127.0.0.1:3001 ...` по http://localhost:3001, вход без пароля (анонимный доступ с ролью Admin).
- [ ] В Grafana автопровижен: datasource Prometheus и 2 дашборда — «Host» (CPU, память, диск, load average) и «Контейнеры» (CPU/RAM по контейнерам + статус blackbox-пробы big-vibe-video `/api/health`).
- [ ] Prometheus: ретеншн 5 дней (`--storage.tsdb.retention.time=5d`); target `app` (big-vibe-video:3000 через blackbox) в состоянии UP; targets node-exporter и cadvisor в состоянии UP.
- [ ] systemd-юнит `/etc/systemd/system/monitoring.service` (в стиле существующих юнитов), `systemctl is-enabled monitoring` → enabled; после `systemctl restart monitoring` стек поднимается сам.
- [ ] Лимиты памяти контейнеров соблюдены (суммарно ≤ 900 MB), после запуска `free -m` available ≥ 500 MB.
- [ ] Конфигурация стека версионируется в репозитории проекта: `deploy/monitoring/docker-compose.yml`, `deploy/monitoring/prometheus.yml`, `deploy/monitoring/grafana/provisioning/...`, `deploy/monitoring/README.md`; на сервер синхронизируется скриптом (аналогично deploy.sh — отдельный шаг в нём или отдельный `deploy/monitoring/sync-monitoring.sh`).
- [ ] Локальные тесты проекта (`npm test`) проходят без изменений — приложение не трогаем.

## Затрагиваемые файлы
Создаваемые:
- `deploy/monitoring/docker-compose.yml` — стек (prometheus, grafana, node-exporter, cadvisor, blackbox-exporter)
- `deploy/monitoring/prometheus.yml` — конфиг Prometheus (5d retention задаётся флагом compose, targets здесь)
- `deploy/monitoring/grafana/provisioning/datasources/prometheus.yml`
- `deploy/monitoring/grafana/provisioning/dashboards/provider.yml`
- `deploy/monitoring/grafana/dashboards/host.json`, `containers.json`
- `deploy/monitoring/sync-monitoring.sh` — синхронизация на сервер + установка юнита + запуск
- `deploy/monitoring/monitoring.service` — systemd-юнит
- `deploy/monitoring/README.md` — как зайти в Grafana (SSH-туннель), как смотреть метрики

Изменяемые (минимально):
- `deploy.sh` — при необходимости вызов sync-monitoring.sh (или оставить отдельным скриптом; решить по ходу, главное — задокументировать в README)

Не изменяются: `apps/backend/**`, `src/**`, `docker-compose.yml` приложения, Dockerfile.

## План (шаги)
1. Написать конфигурацию стека локально в `deploy/monitoring/` (coder).
2. Синхронизировать на сервер в `/opt/monitoring/`, поднять стек, проверить targets Prometheus (coder; доступ к серверу — через `.env` проекта, SSH root).
3. Провиженить Grafana (datasource + дашборды), проверить через HTTP изнутри сервера (curl 127.0.0.1:3001) и скриншот/проверка дашбордов оркестратором.
4. Установить systemd-юнит, включить автозапуск, перезапустить и убедиться, что стек поднимается.
5. Проверить приемку по критериям (оркестратор): порты, туннель, дашборды, память.

## Сценарии для тестирования
Функциональные тесты проекта не затрагиваются (приложение не меняется). Проверка инфраструктуры — по acceptance criteria:
- все targets Prometheus UP (GET http://127.0.0.1:9090/api/v1/targets с сервера);
- blackbox-проба возвращает 200 для `https://<DOMAIN>/api/health` (probe_success=1) и для внутренней http://big-vibe-video:3000/api/health;
- Grafana отдаёт UI без логина (GET http://127.0.0.1:3001/api/org → 200 при анонимном admin);
- рестарт `monitoring.service` восстанавливает стек;
- из локальной машины `ssh -L 3001:127.0.0.1:3001` открывает Grafana.

## Риски / edge cases
- Машина 2 GB RAM: нужен мониторинг свободной памяти после запуска; при нехватке — ужать лимиты (prometheus 350M, grafana 250M, cadvisor 250M, node-exporter 50M, blackbox 50M).
- cAdvisor на новых ядрах требует привилегий и монтирований (/,/var/run,/sys,/var/lib/docker read-only) — использовать официальный образ gcr.io/cadvisor/cadvisor с рекомендуемыми volume-монтированиями.
- DNS/проба: blackbox-пробу наружного URL не делать зависимостью старта; основная проба — внутренняя (по имени контейнера в сети big-vibe-video_default), наружная — вторая, деgradация не должна ронять targets.
- Пути в файловой системе для podman/cgroup в cAdvisor: на Ubuntu 6.8 ядре работают стандартные монтирования; проверить, что метрики контейнеров реально появляются.
- Не захватить 3001/9090 порты чем-то другим на сервере (проверить перед стартом).
- Правило безопасности: docker.sock в мониторинг не монтировать (cAdvisor читает /var/lib/docker и /sys, sock не нужен).

## Как тестировать
- Локально: конфиги валидируются `docker compose -f deploy/monitoring/docker-compose.yml config` (без запуска контейнеров локально — docker локально не запускать).
- На бою: sync-monitoring.sh → curl targets Prometheus, curl Grafana API, проверка acceptance criteria, SSH-туннель с локальной машины.

## Ограничения проекта
- Метрики наружу не публиковать; только 127.0.0.1 + SSH-туннель.
- Не менять код приложения (apps/) в этой задаче.
- Секреты/данные сервера — только через `.env` (не хардкодить IP/домен/пути в репозитории; в sync-скрипте читать .env).
- Не синхронизировать/не трогать `apps/backend/data`.
- Убийство процессов на сервере — только точечно по PID.
- docker локально не запускать; проверка композиции — `docker compose config`.

## Технические решения
- Без базовой аутентификации и без публикации портов: доступ только через SSH-туннель на 127.0.0.1 (решение пользователя), Grafana — анонимный доступ с ролью Admin (`GF_AUTH_ANONYMOUS_ENABLED=true`, `GF_AUTH_ANONYMOUS_ORG_ROLE=Admin`, `GF_AUTH_DISABLE_LOGIN_FORM=true`).
- Метрики приложения (/metrics в backend) — вне скоупа; достаточно системных метрик + blackbox-проба /api/health.
- Ретеншн Prometheus — 5 дней (решение пользователя).
- Prometheus подключается к существующей docker-сети `big-vibe-video_default` (external) для скрейпа blackbox-пробой http://big-vibe-video:3000/api/health.
- Дашборды — собственные JSON, провиженятся через файловый провайдер (воспроизводимость из git, без ручной настройки в UI).
- Образы: prom/prometheus, grafana/grafana, prom/node-exporter, gcr.io/cadvisor/cadvisor, prom/blackbox-exporter — pin по тегам (latest допустим, но лучше конкретные стабильные теги).
- Алертинг — не делаем (решение пользователя).

## Открытые вопросы
- нет
