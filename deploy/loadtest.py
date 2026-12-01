#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
久伴代理压测脚本
用法：
  python loadtest.py --url http://127.0.0.1:8001 --token tok --mode chat   --concurrency 50 --duration 15
  python loadtest.py --url http://127.0.0.1:8001 --token tok --mode health --concurrency 100 --duration 10
  python loadtest.py --url http://127.0.0.1:8001 --token tok --mode burst  --wave 30

模式：
  health  打 /api/health（测代理本体吞吐上限，不含上游）
  chat    打 /api/chat/completions 流式（完整链路：代理 -> mock 上游）
  burst   一波并发轰过去，验证限流 429 的正确性与统计一致性
"""
import argparse
import json
import statistics
import threading
import time
from collections import Counter

import requests


def pct(sorted_lat, p):
    if not sorted_lat:
        return None
    k = max(0, min(len(sorted_lat) - 1, int(round(p / 100.0 * (len(sorted_lat) - 1)))))
    return sorted_lat[k]


def run_load(url, token, mode, concurrency, duration):
    lat = []
    lat_lock = threading.Lock()
    codes = Counter()
    stop_at = time.time() + duration
    chat_body = {"model": "mock-model", "stream": True,
                 "messages": [{"role": "user", "content": "你好"}]}

    def worker(idx):
        s = requests.Session()
        s.headers.update({"X-Nuanyu-Token": token})
        while time.time() < stop_at:
            t0 = time.time()
            try:
                if mode == "health":
                    r = s.get(url + "/api/health", timeout=15)
                    if r.status_code == 200:
                        _ = r.content
                else:
                    r = s.post(url + "/api/chat/completions", json=chat_body,
                               stream=True, timeout=60)
                    for _ in r.iter_content(chunk_size=None):
                        pass
            except Exception:
                r = None
                with lat_lock:
                    codes["client_error"] += 1
                continue
            dt = (time.time() - t0) * 1000
            with lat_lock:
                codes[r.status_code] += 1
                if r.status_code == 200:
                    lat.append(dt)

    threads = [threading.Thread(target=worker, args=(i,), daemon=True)
               for i in range(concurrency)]
    t0 = time.time()
    for t in threads:
        t.start()
    for t in threads:
        t.join(duration + 30)
    wall = time.time() - t0

    lat.sort()
    ok = codes.get(200, 0)
    total = sum(codes.values())
    return {
        "mode": mode, "concurrency": concurrency,
        "duration_sec": round(wall, 1),
        "total": total, "ok_200": ok,
        "qps": round(total / wall, 1),
        "ok_qps": round(ok / wall, 1),
        "codes": dict(codes),
        "latency_ms": {
            "p50": round(pct(lat, 50), 1) if lat else None,
            "p90": round(pct(lat, 90), 1) if lat else None,
            "p95": round(pct(lat, 95), 1) if lat else None,
            "p99": round(pct(lat, 99), 1) if lat else None,
            "max": round(lat[-1], 1) if lat else None,
            "mean": round(statistics.mean(lat), 1) if lat else None,
            "samples": len(lat),
        },
    }


def run_burst(url, token, wave):
    """一波并发：低限流配置下应看到 200/429 混合，且 stats 里 rate_limited 计数一致"""
    results = Counter()
    lock = threading.Lock()
    bar = threading.Barrier(wave)

    def one():
        bar.wait()
        try:
            r = requests.post(url + "/api/chat/completions",
                              json={"model": "m", "messages": [{"role": "user", "content": "hi"}]},
                              headers={"X-Nuanyu-Token": token}, timeout=30)
            with lock:
                results[r.status_code] += 1
        except Exception as e:
            with lock:
                results["client_error"] += 1

    threads = [threading.Thread(target=one) for _ in range(wave)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(60)
    return dict(results)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", required=True)
    ap.add_argument("--token", default="loadtok")
    ap.add_argument("--mode", default="chat", choices=["health", "chat", "burst"])
    ap.add_argument("--concurrency", type=int, default=10)
    ap.add_argument("--duration", type=int, default=15)
    ap.add_argument("--wave", type=int, default=30)
    ap.add_argument("--json", action="store_true", help="只输出 JSON（便于写报告）")
    args = ap.parse_args()

    if args.mode == "burst":
        out = run_burst(args.url, args.token, args.wave)
        if args.json:
            print(json.dumps({"burst": out}, ensure_ascii=False))
        else:
            print("burst 结果:", out)
        return

    r = run_load(args.url, args.token, args.mode, args.concurrency, args.duration)
    if args.json:
        print(json.dumps(r, ensure_ascii=False))
    else:
        print("%s 模式  并发=%d  时长=%ss" % (r["mode"], r["concurrency"], r["duration_sec"]))
        print("  总请求 %d  成功 %d  QPS=%.1f (成功 %.1f)" % (
            r["total"], r["ok_200"], r["qps"], r["ok_qps"]))
        print("  状态码:", r["codes"])
        l = r["latency_ms"]
        print("  延迟ms  p50=%s p90=%s p95=%s p99=%s max=%s mean=%s (n=%s)" % (
            l["p50"], l["p90"], l["p95"], l["p99"], l["max"], l["mean"], l["samples"]))


if __name__ == "__main__":
    main()
