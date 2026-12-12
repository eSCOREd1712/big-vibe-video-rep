# Monitoring stack (Prometheus + Grafana + node-exporter + cAdvisor + blackbox)

Лёгкий стек метрик для прод-сервера. Разворачивается в `/opt/monitoring/`,
управляется systemd-юнитом `monitoring.service`. Порты слушают только
`127.0.0.1` — доступ снаружи только через SSH-туннель.

| Сервис | Порт (127.0.0.1) | Лимит памяти |
|---|---|---|
| prometheus | 9090 | 350M |
| grafana | 3001 | 250M |
| node-exporter | 9100 | 50M |
| cadvisor | 8080 | 250M |
| blackbox-exporter | 9115 | 50M |

## Деплой

```bash
./deploy/monitoring/sync-monitoring.sh
```

Скрипт читает `.env` (HOST_IP, SSH_PORT, SSH_USER, SSH_KEY, DOMAIN), rsync-ит
папку в `/opt/monitoring/`, подставляет домен в prometheus.yml (плейсхолдер
`__DOMAIN__`), поднимает `docker compose up -d` и включает `monitoring.service`.

## Как зайти в Grafana

Одной командой (из корня проекта; скрипт сам читает .env, поднимает туннель
и открывает браузер; повторный запуск при уже открытом туннеле просто
открывает Grafana):

```bash
./deploy/monitoring/grafana.sh
```

Или вручную:

```bash
ssh -L 3001:127.0.0.1:3001 -p <SSH_PORT> <SSH_USER>@<HOST_IP>
```

Затем открыть http://localhost:3001 — вход без пароля (анонимный доступ с
ролью Admin, логин-форма отключена).

## Дашборды

- **Host** (`host.json`): CPU %, память/swap, диск, load average, сеть.
- **Containers** (`containers.json`): CPU/RAM по контейнерам + probe_success
  big-vibe-video `/api/health` (внутренняя проба `http://big-vibe-video:3000/api/health`
  и внешняя `https://<DOMAIN>/api/health`) + latency проб.

Дашборды и datasource провиженятся автоматически из
`grafana/provisioning/` и `grafana/dashboards/` (файловый провайдер).

## Метрики

- Prometheus: ретеншн 5 дней (`--storage.tsdb.retention.time=5d`).
- Prometheus и blackbox-exporter подключены к внешней сети `big-vibe-video_default`
  (создаётся приложением), поэтому проба ходит на `http://big-vibe-video:3000/api/health`.
- cAdvisor читает `/`, `/var/run`, `/sys`, `/var/lib/docker` в read-only.
  docker.sock в стек НЕ монтируется.

## Проверки

```bash
# targets Prometheus (все должны быть UP)
curl -s http://127.0.0.1:9090/api/v1/targets | jq '.data.activeTargets[] | {job:.labels.job, health}'

# Grafana без логина
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/api/org   # 200

# порты только на 127.0.0.1
ss -tlnp | grep -E '9090|3001|9100|8080|9115'

# память
free -m
```

Юнит: `systemctl status monitoring`, `systemctl restart monitoring`.

## Заметки

- Приложение big-vibe-video не перезапускается и не изменяется.
- Конфиги стек — только в `127.0.0.1`, наружу не публикуются.
