# Метрики мониторинга big-vibe-video

Полное описание всех панелей и метрик Grafana-дашбордов стека мониторинга.
Дашборды: **Host** (uid `host`) и **Контейнеры** (uid `containers`).

Источники данных:

| Источник | Порт (только 127.0.0.1) | Что собирает | Скрейп-интервал |
|---|---|---|---|
| node-exporter | 9100 | метрики хоста (ядра Linux) | 15 s |
| cAdvisor | 8080 | метрики контейнеров | 15 s |
| blackbox-exporter | 9115 | пробы HTTP/TLS | 15 s |
| Prometheus | 9090 | свои внутренние метрики | 15 s |

Общие понятия:

- **rate(...[5m])** — средняя скорость роста счётчика за 5 минут. Счётчик (counter) только растёт и переживает перезапуск с нуля; rate переводит его в «единиц в секунду».
- **instance** — метка Prometheus, адрес источника (например, `node-exporter:9100`).
- **job** — имя скрейп-группы из `prometheus.yml`.

---

# Дашборд «Host» — метрики хоста (node-exporter)

## Ряд «Система»

### CPU %
- **Запрос:** `100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100)`
- **Метрика:** `node_cpu_seconds_total` — сколько секунд ядро провело в каждом режиме CPU (idle, user, system, iowait…).
- **Смысл:** доля времени процессора НЕ в простое, т.е. реальная загрузка CPU в %. Считается как «100 − %idle», усреднено по всем ядрам.
- **Как читать (1 ядро):** до 70% — норма; 70–90% — под нагрузкой; стабильно >90% — CPU не справляется, смотреть панель «Container CPU %».
- **Единицы:** percent.

### Memory / Swap
- **Запросы:**
  - `node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes` — использованная память (Used)
  - `node_memory_MemAvailable_bytes` — доступная память (Available)
  - `node_memory_SwapTotal_bytes - node_memory_SwapFree_bytes` — занятый swap (Swap Used)
- **Метрики:** `node_memory_*` — счётчики памяти ядра в байтах.
- **Смысл:**
  - **Used** — память, занятая процессами и не-вытесняемым кэшем.
  - **Available** — сколько можно отдать новым процессам без swap: свободная + вытесняемый buff/cache. Главная цифра здоровья памяти. Не путать с «free» — free почти всегда маленький и это нормально.
  - **Swap Used** — объём памяти, выгруженный на диск. Норма ≈ 0 (10–20 MB «фоновых» выгрузок допустимы). Растущий swap = RAM не хватает.
- **Как читать:** available < 200–300 MB или растущий swap — тревога; разбираться, какой контейнер ест память (панель «Container RAM»).
- **Единицы:** bytes.

### Load average
- **Запросы:** `node_load1`, `node_load5`, `node_load15`
- **Метрики:** `node_load{1,5,15}` — средняя длина очереди «готовых к выполнению» задач за 1, 5 и 15 минут (исполняются на CPU + ждут CPU + ждут неделимый дисковый I/O).
- **Смысл:** нагрузка на ядро. Ориентир = число ядер (у нас 1).
- **Как читать:** < 1 — здорово; постоянно > 1 — CPU не успевает; > 3 — деградация. load1 ≥ 2 при низком load15 — разовый всплеск (docker build, rsync) — не страшно.
- **Единицы:** короткое число (счётчик задач).

### Uptime
- **Запрос:** `time() - node_boot_time_seconds`
- **Метрика:** `node_boot_time_seconds` — timestamp загрузки машины.
- **Смысл:** сколько секунд назад сервер перезагрузился. Stat-панель показывает возраст в формате «от текущего момента».
- **Как читать:** неожиданно маленькое значение (минуты) = сервер перезагрузился — сверить, поднялись ли все контейнеры (`systemd` должен был всё вернуть).
- **Единицы:** seconds.

### Processes (running / blocked)
- **Запросы:** `node_procs_running`, `node_procs_blocked`
- **Метрики:** `node_procs_running` — процессы, исполняющиеся прямо сейчас или ждущие CPU; `node_procs_blocked` — процессы, заблокированные на неделимом дисковом I/O.
- **Смысл:** моментальная (не усреднённая) картина того, что делает load average.
- **Как читать:** running 0–2 на 1 ядре — норма; blocked > 0 постоянно — диск «захлёбывается» (сверить с Disk I/O).
- **Единицы:** короткое число.

### Open FDs
- **Запрос:** `node_filefd_allocated`
- **Метрика:** `node_filefd_allocated` — сколько файловых дескрипторов выделено в системе (файлы, сокеты, пайпы, epoll).
- **Смысл:** индикатор утечки дескрипторов. Классическая ошибка серверов — незакрытые соединения/файлы; при исчерпании лимита (`fs.file-max`) приложения падают с `EMFILE: too many open files`.
- **Как читать:** нормально — десятки–сотни с колебаниями «пила»; постоянный рост без спадов — утечка, искать виновника по `ls /proc/<pid>/fd | wc -l`.
- **Единицы:** короткое число.

## Ряд «Диск»

### Disk used (non-overlay, /)
- **Запрос:** `100 - ((node_filesystem_avail_bytes{mountpoint="/",fstype!="overlay"} / node_filesystem_size_bytes{mountpoint="/",fstype!="overlay"}) * 100)`
- **Метрики:** `node_filesystem_avail_bytes` (свободно), `node_filesystem_size_bytes` (размер ФС).
- **Смысл:** заполненность корневой файловой системы в %, исключая виртуальные ФС docker'а (overlay).
- **Как читать (30 GB диск):** < 80% — норма; > 85% — следить (docker-образы, логи, TSDB Prometheus растут); > 90% — чистить (`docker system prune`, старые образы).
- **Единицы:** percent.

### Disk I/O
- **Запросы:** `rate(node_disk_read_bytes_total{device!~"loop.*|ram.*"}[5m])`, `rate(node_disk_written_bytes_total{...}[5m])`
- **Метрики:** `node_disk_read_bytes_total` / `node_disk_written_bytes_total` — суммарные байты, прочитанные/записанные на блочные устройства.
- **Смысл:** пропускная способность диска: сколько читаем/пишем в секунду. Фильтр отсекает виртуальные loop/ram-устройства.
- **Как читать:** на VPS с обычным SSD пики 50–100 MB/s при docker build — норма; постоянная высокая запись — проверить, кто пишет (TSDB Prometheus, логи).
- **Единицы:** Bps (байт/сек).

### Disk IOPS
- **Запросы:** `rate(node_disk_reads_completed_total{...}[5m])`, `rate(node_disk_writes_completed_total{...}[5m])`
- **Метрики:** `node_disk_reads_completed_total` / `node_disk_writes_completed_total` — число завершённых операций чтения/записи.
- **Смысл:** количество операций ввода-вывода в секунду (не объём!). Дополнение к Disk I/O: мало байт, но много IOPS = много мелких операций — так часто ведёт себя медленный диск или плохо сгруппированная запись.
- **Как читать:** десятки IOPS в покое — норма; сотни и выше постоянно — диск под нагрузкой.
- **Единицы:** ops (операций/сек).

### Filesystem free (GB)
- **Запрос:** `node_filesystem_avail_bytes{mountpoint="/",fstype!="overlay"} / (1024 * 1024 * 1024)`
- **Смысл:** то же свободное место корня, что и в «Disk used», но в абсолютных GiB — удобнее оценивать запас «в литрах».
- **Как читать:** главный ориентир — запас. Держать минимум ~3–5 GiB свободно: туда пишут TSDB (5 дней ретеншена), образы, логи.
- **Единицы:** gigabytes (GiB).

## Ряд «Сеть»

### Bandwidth bits/s
- **Запросы:** `rate(node_network_receive_bytes_total{device!~"lo|veth.*|docker.*|br-.*"}[5m]) * 8`, аналогично transmit
- **Метрики:** `node_network_receive_bytes_total` / `node_network_transmit_bytes_total` — суммарные байты по сетевым интерфейсам.
- **Смысл:** входящий/исходящий трафик физического интерфейса в бит/с. Фильтр `lo|veth.*|docker.*|br-*` отсекает loopback и виртуальные интерфейсы docker'а — остаются только «наружные» (eth0 и т.п.).
- **Как читать:** фон — мегабиты; пик исходящего при выдаче страниц сайта; всплески при деплое (rsync исходников + pull образов). Постоянные высокие значения — проверить, что это легитимный трафик.
- **Единицы:** bps.

### Network errors/drops
- **Запросы:** `rate(node_network_receive_errs_total{...}[5m])`, `..._drop_total` (приём и передача, errs + drop)
- **Метрики:** `node_network_*_errs_total` — ошибки на уровне интерфейса (checksum, frame); `node_network_*_drop_total` — отброшенные пакеты (переполнение буферов, firewall).
- **Смысл:** здоровье сетевого стека. В норме — почти ноль.
- **Как читать:** любые ненулевые значения с частотой > редких единиц — проблема: перегруженный канал (drops), сетевой драйвер/виртуализация (errs). На стабильном VPS график должен быть «пол».
- **Единицы:** ops.

## Ряд «Prometheus» (job="prometheus", сам Prometheus :9090)

### Prometheus TSDB storage blocks
- **Запрос:** `sum(prometheus_tsdb_storage_blocks_bytes{job="prometheus"})`
- **Метрика:** `prometheus_tsdb_storage_blocks_bytes` — объём на диске компактсированных блоков TSDB (истории метрик).
- **Смысл:** сколько места занимают сохранённые метрики. Ожидаемо — десятки–сотни MB и медленный рост до потолка ретеншена (5 дней), потом плато (старые блоки удаляются).
- **Как читать:** рост заметно быстрее ожидаемого — кто-то генерирует слишком много серий; проверить количество контейнеров/целей.
- **Единицы:** bytes.

### Prometheus head samples appended
- **Запрос:** `rate(prometheus_tsdb_head_samples_appended_total{job="prometheus"}[5m])`
- **Метрика:** `prometheus_tsdb_head_samples_appended_total` — сколько сэмплов (точек метрик) Prometheus принял и записал в «голову» TSDB.
- **Смысл:** интенсивность ingestion — сколько точек в секунду собирается со всех targets. Показывает «жадность» мониторинга.
- **Как читать:** стабильно (примерно = целей × серий ÷ интервал). Резкие провалы до 0 = Prometheus не собирал данные (перезапуск, нехватка памяти).
- **Единицы:** ops (сэмплов/сек).

---

# Дашборд «Контейнеры» — метрики контейнеров (cAdvisor) + пробы (blackbox)

Фильтр `name!=""` отбирает только docker-контейнеры (с именем), отсекая системные серии cAdvisor.

## Ряд «Контейнеры»

### Container CPU %
- **Запрос:** `rate(container_cpu_usage_seconds_total{name!="", image!=""}[5m]) * 100`
- **Метрика:** `container_cpu_usage_seconds_total` — сколько процессорного времени израсходовал контейнер.
- **Смысл:** загрузка CPU каждого контейнера в % (одного ядра). big-vibe-video в покое — единицы %; пики при обработке запросов; nginx-proxy — около нуля; Prometheus/grafana — по 2–10%.
- **Как читать:** суммарно все контейнеры не должны постоянно держать > 80–90% (1 ядро на всех).
- **Единицы:** percent.

### Container RAM
- **Запрос:** `container_memory_usage_bytes{name!="", image!=""}`
- **Метрика:** `container_memory_usage_bytes` — вся память контейнера: RSS + кэш страниц + swap (если есть).
- **Смысл:** «грубая» память контейнера. Может отличаться от working set (ниже) — включает кэш, который ядро может отобрать.
- **Как читать:** сравнивать с mem_limit из `docker-compose.yml` (350M prometheus, 250M grafana, 250M cadvisor, 50M node-exporter/blackbox; приложение — свой compose).
- **Единицы:** bytes.

### Container RAM (working set) vs limit
- **Запросы:** `container_memory_working_set_bytes{name!="", image!=""}`, `container_spec_memory_limit_bytes{name!="", image!=""}`
- **Метрики:** `container_memory_working_set_bytes` — память, которую ядро считает «рабочим набором» контейнера (то, что нельзя вытеснить: RSS + активный кэш); `container_spec_memory_limit_bytes` — заданный лимит.
- **Смысл:** главная панель по памяти. **Именно working set сравнивается с лимитом**: если он доходит до limit, ядро запускает OOM-killer и убивает контейнер. usage может быть больше — за счёт вытесняемого кэша, это не страшно.
- **Как читать:** working set стабильно > 85% лимита — контейнер на грани OOM, увеличить лимит или разбираться.
- **Единицы:** bytes.

### Container network I/O
- **Запросы:** `rate(container_network_receive_bytes_total{name!="", image!=""}[5m])`, transmit-аналог
- **Метрики:** `container_network_{receive,transmit}_bytes_total` — байты по сетевым интерфейсам контейнера (внутри его net-namespace).
- **Смысл:** трафик каждого контейнера отдельно. Позволяет увидеть, что именно ходит: например, трафик blackbox→big-vibe-video (пробы), nginx-proxy→big-vibe-video (проксирование).
- **Как читать:** интересно сравнение «кто сколько потребляет». Виртуальные интерфейсы здесь не фильтруются, поэтому внутренний docker-трафик виден — это ожидаемо.
- **Единицы:** Bps.

### OOM events
- **Запрос:** `sum(container_oom_events_total{name!="", image!=""})`
- **Метрика:** `container_oom_events_total` — сколько раз ядро убивало процесс в контейнере из-за нехватки памяти (Out Of Memory killer).
- **Смысл:** stat-панель-«пол». Любое ненулевое значение = произошёл OOM: контейнер упёрся в mem_limit и был убит.
- **Как читать:** должно быть всегда 0. Появилось значение → смотреть «RAM working set vs limit» в ретроспективе, поднимать лимит и искать утечку. Перезапуск убитого контейнера делает restart-policy.
- **Единицы:** короткое число (суммарный счётчик).

### Container start time
- **Запрос:** `container_start_time_seconds{name!="", image!=""}`
- **Метрика:** `container_start_time_seconds` — timestamp старта контейнера.
- **Смысл:** stat-панели в формате «от текущего момента» показывают, как давно запущен каждый контейнер. Удобный детектор рестартов: если big-vibe-video «12 minutes ago», хотя деплоя не было — контейнер падал и перезапускался (смотреть логи `docker logs`).
- **Единицы:** dateTimeFromNow.

## Ряд «Пробы» (blackbox-exporter, job="blackbox-internal" / "blackbox-external")

Проба — blackbox-exporter по расписанию стучится HTTP-запросом в указанный URL и публикует метрики результата. Две пробы: внутренняя `http://big-vibe-video:3000/api/health` (по docker-сети, мимо nginx) и внешняя `https://<домен>/api/health` (полный путь через nginx-proxy + DNS + TLS).

### Probe: /api/health (internal / external)
- **Запросы:** `probe_success{job="blackbox-internal", instance="http://big-vibe-video:3000/api/health"}`, `probe_success{job="blackbox-external"}`
- **Метрика:** `probe_success` — 1, если проба получила HTTP-ответ 2xx; 0, если не получила (таймаут, коннект-ошибка, код 5xx).
- **Смысл:** живость приложения. Внутренняя проверяет сам backend; внешняя — всю цепочку: DNS → nginx-proxy → TLS → контейнер.
- **Как читать:** 1 = живой, 0 = умерший. Разовый 0 — склейка; серия нулей — реальная авария. Расхождение ценно: internal=1, external=0 — проблема не в приложении, а в DNS/TLS/nginx; оба 0 — падение приложения.
- **Единицы:** 0/1 (короткое число).

### TLS cert expiry (days)
- **Запрос:** `(probe_ssl_earliest_cert_expiry{job="blackbox-external"} - time()) / 86400`
- **Метрика:** `probe_ssl_earliest_cert_expiry` — timestamp самого раннего истечения сертификата в цепочке TLS (внешняя проба проходит через Let's Encrypt-сертификат nginx-proxy).
- **Смысл:** сколько дней осталось до истечения TLS-сертификата.
- **Как читать:** Let's Encrypt обновляется за 30 дней, поэтому норма — всегда > 25 дней. < 7 дней — автообновление сломалось (проверить acme-companion и логи letsencrypt-контейнера); 0 — сайт недоступен по HTTPS.
- **Единицы:** days (short) — stat-панель с порогами.

### HTTP status code
- **Запрос:** `probe_http_status_code{job=~"blackbox-.*"}`
- **Метрика:** `probe_http_status_code` — последний HTTP-код ответа пробы (200, 502, 503…).
- **Смысл:** что именно ответил сервер. Дублирует probe_success, но детальнее: 200 — ок; 502/503 — nginx не смог достучаться до контейнера; 0 — TCP/ошибка соединения.
- **Как читать:** постоянные 5xx — смотреть приложение/nginx; чередование 200/0 — нестабильность (таймауты, DNS).
- **Единицы:** короткое число.

### Probe latency (big-vibe-video /api/health)
- **Запросы:** `probe_duration_seconds{job="blackbox-internal"}`, `probe_duration_seconds{job="blackbox-external"}`
- **Метрика:** `probe_duration_seconds` — сколько секунд заняла вся проба (DNS + connect + TLS + запрос + ответ).
- **Смысл:** время ответа /api/health с двух сторон: internal — чистый отклик backend'а (доли миллисекунд — миллисекунды, трафик не выходит из сервера); external — плюс DNS, TLS-рукопожатие и сеть клиента (десятки–сотни ms).
- **Как читать:** рост internal — backend стал медленнее (GC, диск, БД); большой разрыв между internal и external — латентность сети/интернета, не вина приложения.
- **Единицы:** seconds.

---

# Числа для здорового состояния (базлайн этого сервера)

| Панель | Норма | Тревога |
|---|---|---|
| CPU % | < 30% | постоянно > 85% |
| Memory available | > 1 GiB | < 300 MB |
| Swap used | ~0 | растёт |
| Load1 | < 0.5 | постоянно > 1.5 |
| Open FDs | стабильно/«пила» | монотонный рост |
| Disk used | < 80% | > 90% |
| Network errors/drops | 0 | устойчиво > 0 |
| TSDB blocks | плато по ретеншену | быстрый рост |
| Container CPU (сумма) | < 50% | > 90% |
| Working set vs limit | < 85% | > 95% |
| OOM events | 0 всегда | любое значение |
| probe_success | 1 | 0 более минуты |
| TLS cert expiry | > 25 дней | < 7 дней |
| probe latency internal | < 50 ms | > 1 s |

# Связанные документы

- Настройка и доступ: `deploy/monitoring/README.md`
- Состав стека, лимиты памяти, сети: `deploy/monitoring/docker-compose.yml`
- Targets и конфиг Prometheus: `deploy/monitoring/prometheus.yml`
- ТЗ задачи: `tasks/done/08-monitoring-stack.md`
