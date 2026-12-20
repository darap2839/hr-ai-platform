"""Статический анализ переданных фрагментов без доступа к БД."""
from threading import Lock
from fastapi import APIRouter, Depends, HTTPException
from app.core.session import session_subject
from app.schemas.engineering import RequestData
from app.services.engineering.matching import AnalysisLimit, compare
from app.services.engineering import neural

router = APIRouter(prefix="/engineering", tags=["engineering"])
cpu = Lock()


@router.post("/compare", dependencies=[Depends(session_subject)])
def analyze(data: RequestData) -> dict:
    """Рассчитать единственную пару, не сохраняя текст в сервисе."""
    models = neural.availability()
    try:
        if data.method not in ("M2", "M3", "M4"):
            return compare(data)
        if not models["E5"] or (data.method != "M2" and not models["NLI"]):
            raise HTTPException(503, "Локальные модели недоступны")
        with cpu:
            return compare(data)
    except AnalysisLimit as exc:
        raise HTTPException(422, str(exc)) from exc
    except (ImportError, OSError, ValueError, RuntimeError, KeyError) as exc:
        raise HTTPException(503, "Проверьте веса, токенизатор и конфигурацию локальных моделей") from exc
