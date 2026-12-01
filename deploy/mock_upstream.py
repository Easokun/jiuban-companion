#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
久伴压测配套 · Mock 上游服务
模拟百炼 OpenAI 兼容接口（流式 SSE / 非流式 JSON），用于对代理层做负载测试，
不消耗真实 API 额度。

运行：python mock_upstream.py            # 监听 127.0.0.1:9001
环境变量：
  MOCK_PORT       端口，默认 9001
  MOCK_CHUNKS     流式分片数，默认 15
  MOCK_DELAY_MS   每片间隔毫秒，默认 20
"""
import json
import os
import time

from flask import Flask, Response, request

MOCK_PORT = int(os.environ.get("MOCK_PORT", "9001"))
MOCK_CHUNKS = int(os.environ.get("MOCK_CHUNKS", "15"))
MOCK_DELAY_MS = float(os.environ.get("MOCK_DELAY_MS", "20"))

app = Flask(__name__)


@app.route("/<path:sub>", methods=["POST", "GET"])
def completions(sub):
    body = request.get_json(silent=True) or {}
    stream = bool(body.get("stream"))

    if not stream:
        time.sleep(MOCK_DELAY_MS * MOCK_CHUNKS / 1000.0)
        return Response(json.dumps({
            "id": "mock", "object": "chat.completion",
            "choices": [{"message": {"role": "assistant", "content": "你好呀，我在呢。"}, "finish_reason": "stop"}],
        }), content_type="application/json")

    def sse():
        text = "好呀，我在听呢，慢慢说给我听听看今天过得怎么样？"
        n = max(len(text) // MOCK_CHUNKS, 1)
        pieces = [text[i:i + n] for i in range(0, len(text), n)]
        for p in pieces:
            delta = {"choices": [{"delta": {"content": p}}]}
            yield "data: " + json.dumps(delta, ensure_ascii=False) + "\n\n"
            time.sleep(MOCK_DELAY_MS / 1000.0)
        yield "data: " + json.dumps({"choices": [{"delta": {}}]}) + "\n\n"
        yield "data: [DONE]\n\n"

    return Response(sse(), content_type="text/event-stream")


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=MOCK_PORT, debug=False, threaded=True)
