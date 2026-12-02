"""FastAPI HTTP server for the Preparação v2 evaluation service."""

from __future__ import annotations

from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from .config import ServiceConfig
from .evaluator import EvalService


class EvalRequest(BaseModel):
    fen: str
    history_fens: list[str] | None = None
    elo: int = Field(default=2000, ge=0, le=5000)
    oppo_elo: int | None = Field(default=None, ge=0, le=5000)
    budget: str = "search"
    depth: int | None = Field(default=None, ge=1, le=60)
    nodes: int | None = Field(default=None, ge=1)
    multipv: int | None = Field(default=None, ge=1, le=50)
    previous_uci: str | None = None
    use_cache: bool = True


class BatchEvalRequest(BaseModel):
    positions: list[EvalRequest]


def create_app(config: ServiceConfig | None = None) -> FastAPI:
    cfg = config or ServiceConfig.from_env()
    state: dict[str, EvalService] = {}

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        service = EvalService(cfg)
        state["service"] = service
        try:
            yield
        finally:
            service.close()
            state.clear()

    app = FastAPI(title="Preparação v2 Eval Service", version="0.1.0", lifespan=lifespan)

    @app.get("/health")
    def health() -> dict[str, Any]:
        return state["service"].health()

    @app.post("/eval")
    def evaluate(req: EvalRequest) -> dict[str, Any]:
        try:
            return state["service"].evaluate(**req.model_dump())
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/eval/batch")
    def evaluate_batch(req: BatchEvalRequest) -> dict[str, Any]:
        try:
            results = state["service"].evaluate_batch([p.model_dump() for p in req.positions])
            return {"results": results}
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    return app


app = create_app()
