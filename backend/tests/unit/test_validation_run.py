"""Воспроизводимость изолированной выборки и истории."""
import json
from pathlib import Path
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.api import research
from app.core.session import session_subject, Subject
from research.documents.report import score
from research.documents.corpus import ROOT, SETS, DOCS, requirements, segments
from research.documents.retrieval import registry


def test_holdout() -> None:
    """Не пересекать документы и требования с архивом."""
    v,r=SETS["Новая проверка"]
    archive, profiles=SETS["Архив"]
    assert not set(v+r).intersection(archive+profiles)
    old={q for k in archive for q in requirements(DOCS[k])}
    assert all(not old.intersection(requirements(DOCS[k])) for k in v)
    gold=json.loads((ROOT/"holdout.json").read_text("utf8"))
    for job in v:
        for person in r:
            assert len(gold[job][person])==5 and len(segments(DOCS[person].splitlines()[2]))==5
    assert {x["scope"] for x in registry()}=={"квалификация","процесс","результат","регулирование"}


def test_metrics() -> None:
    """Переформулировки сравниваются попарно по одному требованию."""
    base=dict(v="V7",index=1,expected="supported",located=True,relevant=True)
    s=score([dict(base,r="R13",state="supported"),dict(base,r="R14",state="unknown")])
    assert s["paraphrase"]==0 and s["definite"]==s["recall"]==.5
    assert s["precision"]==s["appropriate"]==1


def test_history(monkeypatch, tmp_path: Path) -> None:
    """Завершённый снимок читается без очереди и не открывается обычной роли."""
    monkeypatch.setattr(research,"RUNS",tmp_path)
    app=FastAPI()
    app.include_router(research.router)
    user=Subject("lab")
    user.roles=("researcher",)
    app.dependency_overrides[session_subject]=lambda:user
    client=TestClient(app)
    plan=dict(methods=["rules"],vacancies=["V7"],resumes=["R13"])
    assert client.post("/research/runs",json={**plan,"resumes":["R01"]}).status_code==422
    result=client.post("/research/runs",json=plan)
    key=result.json()["key"]
    research.jobs.pop(key)
    assert key in {item["key"] for item in client.get("/research/runs").json()}
    assert client.get(f"/research/reports/{key}/pdf").content.startswith(b"%PDF")
    user.roles=()
    assert client.get("/research/runs").status_code==403
