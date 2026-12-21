"""Лаборатория работает только с фиксированными документами. Все операции требуют роли."""
from pathlib import Path
import gzip
import json
import os
from threading import Lock
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

from app.core.session import researcher
from app.services.engineering.neural import availability
from research.documents.corpus import ROOT, DOCS, V, R, METHODS, SETS
from research.documents.retrieval import CARDS
from research.documents.report import publish, pdf

router = APIRouter(prefix="/research",tags=["research"],dependencies=[Depends(researcher)])
RUNS = Path(os.getenv("RESEARCH_RUNS",str(ROOT/"runs")))
guard = Lock()
jobs: dict[str,dict] = {}


class Plan(BaseModel):
    """Только конечные множества идентификаторов корпуса."""
    methods: list[str]
    vacancies: list[str]
    resumes: list[str]


@router.get("")
def catalog() -> dict:
    """Каталог не инициирует загрузку весов."""
    return dict(sets=SETS,docs=DOCS,cards=CARDS,vacancies=V,resumes=R,methods=METHODS,
                published=(ROOT/"published/report.json.gz").is_file(),
                models=dict(**availability(),Qwen=(Path(os.getenv("LLM_DIR",""))/"model.safetensors").is_file()))


def execute(key: str, plan: Plan) -> None:
    """Один последовательный исполнитель на процесс."""
    job = jobs[key]
    folder = RUNS/key
    try:
        from research.documents.compare import run
        from research.documents.retrieval import context_for
        context_for.cache_clear()
        for method in plan.methods:
            job["current"] = method
            run(method,plan.vacancies,plan.resumes,folder/"raw")
        report = publish(folder/"raw",folder)
        (folder/"report.pdf").write_bytes(pdf(report))
        job["status"]="done"
    except Exception as exc:
        import logging
        logging.exception("Research run %s",key)
        job.update(status="failed",error=type(exc).__name__)
    finally:
        guard.release()


@router.post("/runs",status_code=202)
def start(plan: Plan, tasks: BackgroundTasks) -> dict:
    """Запуск без произвольного текста и параметров файловой системы."""
    if not any(set(plan.vacancies)<=set(v) and set(plan.resumes)<=set(r) for v,r in SETS.values()):
        raise HTTPException(422,"Не смешивайте архив и проверку")
    for values,allowed in ((plan.methods,METHODS),(plan.vacancies,DOCS),(plan.resumes,DOCS)):
        if not values or len(set(values))!=len(values) or not set(values)<=set(allowed):
            raise HTTPException(422,"Проверьте состав выборки")
    if not guard.acquire(False):
        raise HTTPException(409,"Другой расчёт ещё выполняется")
    key = uuid4().hex
    jobs[key] = dict(status="running",total=len(plan.methods)*len(plan.vacancies)*len(plan.resumes))
    tasks.add_task(execute,key,plan)
    return dict(key=key)


@router.get("/runs")
def history() -> list[dict]:
    """Показать сохранённые завершённые запуски после рестарта."""
    import re
    saved = {p.parent.name:p for base in (ROOT/"validation",RUNS) for p in base.glob("*/manifest.json")}
    return sorted([json.loads(p.read_text("utf8")) for p in saved.values()
                   if re.fullmatch("[a-f0-9]{32}",p.parent.name) and (p.parent/"report.pdf").exists()],
                  key=lambda x:x["created"],reverse=True)


@router.get("/runs/{key}")
def status(key: str) -> dict:
    """Повторы не увеличивают число завершённых пар метода."""
    if key not in jobs:
        raise HTTPException(404)
    return dict(**jobs[key],completed=len(list((RUNS/key/"raw").glob("*_V*_R*.json"))))


@router.get("/reports/{key}/{kind}")
def export(key: str,kind: Literal["json","pdf","csv"]) -> Response:
    """Только завершённые протоколы синтетических экспериментов."""
    import re
    if key!="published" and not re.fullmatch("[0-9a-f]{32}",key):
        raise HTTPException(404)
    base = ROOT/"published" if key=="published" else RUNS/key
    if key!="published" and not base.exists():
        base = ROOT/"validation"/key
    if not (base/"report.pdf").is_file():
        raise HTTPException(404,"Протокол пока недоступен")
    name,mime = {"json":("report.json.gz","application/json"),"csv":("predictions.csv","text/csv"),
                 "pdf":("report.pdf","application/pdf")}[kind]
    raw=(base/name).read_bytes()
    headers={"Cache-Control":"private, no-store","Content-Disposition":f'attachment; filename="research-{key}.{kind}"'}
    if kind=="json":
        headers["Content-Encoding"]="gzip"
    return Response(raw,media_type=mime,headers=headers)
