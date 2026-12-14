#!/usr/bin/env python3
"""Prometheus exporter для Xray-core.

Современные версии Xray-core отдают статистику только через expvars
(GET <metrics>/debug/vars, JSON), встроенного /metrics больше нет (PR #1000).
Этот экспортёр по каждому скрейпу тянет /debug/vars и переводит счётчики
в формат Prometheus.

Слушает только на docker-шлюзе monitoring-сети (172.20.0.1:11112),
чтобы Prometheus из контейнера мог скрейпить, а наружу порт не торчал.

Запуск: python3 xray-exporter.py   (конфиг — переменные окружения ниже)
"""
import json
import os
import sys
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

XRAY_VARS_URL = os.environ.get("XRAY_VARS_URL", "http://172.20.0.1:11111/debug/vars")
LISTEN_HOST = os.environ.get("LISTEN_HOST", "172.20.0.1")
LISTEN_PORT = int(os.environ.get("LISTEN_PORT", "11112"))

DIRECTIONS = ("uplink", "downlink")


def fetch_stats_raw():
    with urllib.request.urlopen(XRAY_VARS_URL, timeout=5) as resp:
        return json.load(resp)


def fetch_stats():
    return fetch_stats_raw().get("stats", {})


def to_number(value):
    """Значение счётчика: {"value": N} или просто число."""
    if isinstance(value, dict):
        value = value.get("value", 0)
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def emit():
    """Возвращает тело /metrics в текстовом формате Prometheus."""
    stats = fetch_stats()
    lines = []
    # Структура stats: {inbound: {tag: {uplink: ..}}, outbound: {...}, user: {email: ...}}
    # Ключи направления могут быть прямыми ("uplink") или вложенными ("traffic": {...}).
    for section in ("inbound", "outbound", "user"):
        for tag, obj in (stats.get(section) or {}).items():
            if not isinstance(obj, dict):
                continue
            buckets = [("xray_traffic_bytes", {"section": section, "tag": str(tag), "direction": d},
                        obj.get(d)) for d in DIRECTIONS]
            buckets += [("xray_traffic_bytes", {"section": section, "tag": str(tag), "direction": d},
                         (obj.get("traffic") or {}).get(d)) for d in DIRECTIONS]
            for name, labels, raw in buckets:
                num = to_number(raw)
                if num is None:
                    continue
                label_str = ",".join(f'{k}="{v}"' for k, v in labels.items())
                lines.append(f"# TYPE {name} counter")
                lines.append(f"{name}{{{label_str}}} {num:g}")
    lines.append("# TYPE xray_exporter_up gauge")
    lines.append("xray_exporter_up 1")
    # Observatory (здоровье исходящих соединений), если есть в /debug/vars.
    obs = fetch_stats_raw().get("observatory") or {}
    for outbound, probe in obs.items():
        alive = probe.get("alive") if isinstance(probe, dict) else None
        if alive is not None:
            label_str = f'outbound="{outbound}"'
            lines.append(f"# TYPE xray_observatory_alives gauge")
            lines.append(f"xray_observatory_alives{{{label_str}}} {1 if alive else 0}")
    return "\n".join(lines) + "\n"


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.split("?")[0] != "/metrics":
            self.send_response(404)
            self.end_headers()
            return
        try:
            body = emit().encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; version=0.0.4")
        except Exception as error:  # noqa: BLE001 — экспортёр не должен падать
            body = f"# TYPE xray_exporter_up gauge\nxray_exporter_up 0\n".encode()
            self.send_response(502)
            self.send_header("Content-Type", "text/plain")
            print(f"exporter error: {error}", file=sys.stderr, flush=True)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):  # глушим access-лог
        pass


if __name__ == "__main__":
    server = ThreadingHTTPServer((LISTEN_HOST, LISTEN_PORT), Handler)
    print(f"xray-exporter listening on {LISTEN_HOST}:{LISTEN_PORT}, source {XRAY_VARS_URL}", flush=True)
    server.serve_forever()
