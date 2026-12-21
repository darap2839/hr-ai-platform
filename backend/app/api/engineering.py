"""Статический анализ переданных фрагментов без доступа к БД."""
from threading import Lock
from typing import Literal
from fastapi.responses import Response, JSONResponse
from app.services.engineering.protocol import render
from app.services.engineering.snapshots import get
from fastapi import APIRouter, Depends, HTTPException
from app.core.session import session_subject, researcher
from app.schemas.engineering import RequestData
from app.services.engineering.matching import AnalysisLimit
from app.services.engineering.snapshots import snapshot
from app.services.engineering import neural

router = APIRouter(prefix="/engineering", tags=["engineering"])
cpu = Lock()


@router.post("/compare")
def analyze(data: RequestData, subject: str = Depends(session_subject)) -> dict:
    """Рассчитать единственную пару, сохраняя снимок в памяти процесса."""
    if data.demo or data.method not in ("rules", "M4"):
        researcher(subject)
    models = neural.availability()
    try:
        if data.method not in ("M2", "M3", "M4"):
            return snapshot(subject, data)
        if not models["E5"] or (data.method != "M2" and not models["NLI"]):
            raise HTTPException(503, "Локальные модели недоступны")
        with cpu:
            return snapshot(subject, data)
    except AnalysisLimit as exc:
        raise HTTPException(422, str(exc)) from exc
    except (ImportError, OSError, ValueError, RuntimeError, KeyError) as exc:
        raise HTTPException(503, "Проверьте веса, токенизатор и конфигурацию локальных моделей") from exc


@router.get("/protocol/{identifier}")
def protocol(identifier: str, format: Literal["pdf", "json"] = "pdf",
             subject: str = Depends(session_subject)) -> Response:
    """Выгрузить только собственный снимок до его истечения."""
    data = get(subject, identifier)
    if not data:
        raise HTTPException(404, "Протокол недоступен")
    if data["input"].get("demo") or data["method"] not in ("rules", "M4"):
        researcher(subject)
    headers = {"Cache-Control": "private, no-store",
               "Content-Disposition": f'attachment; filename="analysis-{identifier}.{format}"'}
    if format == "json":
        return JSONResponse(data, headers=headers)
    return Response(render(data), media_type="application/pdf", headers=headers)
