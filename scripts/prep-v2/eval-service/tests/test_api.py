"""FastAPI HTTP endpoint tests."""

from __future__ import annotations

from fastapi.testclient import TestClient

from eval_service.app import create_app
from eval_service.config import ServiceConfig


def test_http_endpoints_with_stub_service(monkeypatch, tmp_path) -> None:
    class StubService:
        def __init__(self, cfg):
            self.cfg = cfg

        def health(self):
            return {"status": "ok", "sf_version": "Stockfish 19", "cache_entries": 0}

        def evaluate(self, **kwargs):
            return {
                "fen": kwargs["fen"],
                "budget": kwargs.get("budget", "search"),
                "cache_hit": False,
                "stockfish": {"depth": kwargs.get("depth") or 20, "lines": []},
                "maia": {"elo": kwargs.get("elo", 2000), "moves": [], "chances": None},
            }

        def evaluate_batch(self, requests):
            return [self.evaluate(**r) for r in requests]

        def close(self):
            pass

    monkeypatch.setattr("eval_service.app.EvalService", StubService)
    cfg = ServiceConfig.from_env()
    app = create_app(cfg)

    with TestClient(app) as client:
        r = client.get("/health")
        assert r.status_code == 200
        assert r.json()["status"] == "ok"

        r = client.post(
            "/eval",
            json={
                "fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
                "elo": 2400,
                "budget": "deep_leaf",
            },
        )
        assert r.status_code == 200
        body = r.json()
        assert body["budget"] == "deep_leaf"
        assert body["maia"]["elo"] == 2400
