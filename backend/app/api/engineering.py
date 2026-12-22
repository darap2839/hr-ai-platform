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


def view(subject: str, data: dict) -> dict:
    """Для рабочего интерфейса передавать только основания и доступность анализа."""
    if "researcher" in getattr(subject, "roles", ()):
        return data
    result = {k:data[k] for k in ("analysis_id","interval","blockers","counts","answers","questions")}
    result.update(complex=data["method"]=="M4", available=all(data["models"].values()),rows=[])
    for row in data["rows"]:
        req = row["requirement"]
        edges = [dict(state=e["state"],reason=e["reason"],
                      evidence={k:e["evidence"][k] for k in ("text","context","source")}) for e in row["edges"]]
        result["rows"].append(dict(requirement={k:req[k] for k in ("id","name","mandatory")},
                                   edges=edges,state=row["state"],reference=row.get("reference")))
    return result


@router.post("/profile")
def structured(data: RequestData, subject: str = Depends(session_subject)) -> dict:
    """Показать фрагменты резюме без расчёта соответствия и записи протокола."""
    from app.services.engineering.profile import profile
    return profile(data)


@router.post("/preview")
def preview(data: RequestData, subject: str = Depends(session_subject)) -> dict:
    """Обзор без нейросетей, создания снимков и вытеснения протоколов."""
    from app.services.engineering.activity import analyze as evaluate
    if data.method != "rules" or data.demo or data.use_context or data.answers:
        raise HTTPException(422, "Доступен только первичный анализ")
    try:
        result = evaluate(data)
    except AnalysisLimit as exc:
        raise HTTPException(422, str(exc)) from exc
    return dict(counts=result["counts"],interval=result["interval"],
                blocked=len(result["blockers"]), mandatory=sum(row.requirement.mandatory for row in result["rows"]))


@router.post("/compare")
def analyze(data: RequestData, subject: str = Depends(session_subject)) -> dict:
    """Рассчитать единственную пару, сохраняя снимок в памяти процесса."""
    if data.demo or data.method not in ("rules", "M4"):
        researcher(subject)
    models = neural.availability()
    try:
        if data.method not in ("M2", "M3", "M4"):
            return view(subject, snapshot(subject, data))
        if not models["E5"] or (data.method != "M2" and not models["NLI"]):
            raise HTTPException(503, "Локальные модели недоступны")
        with cpu:
            return view(subject, snapshot(subject, data))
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
        researcher(subject)
        return JSONResponse(data, headers=headers)
    return Response(render(data, technical="researcher" in getattr(subject, "roles", ())), media_type="application/pdf", headers=headers)
