"""Контракт доступа и воспроизводимость исследования."""
import csv
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.api import research
from app.core.session import Subject, session_subject
from research.documents.corpus import ROOT, V, R, DOCS, requirements
from research.documents.report import score


def test_access_and_fixed_inputs() -> None:
    """Прямые запросы и подмена идентификаторов документов."""
    app=FastAPI()
    app.include_router(research.router)
    client=TestClient(app)
    assert client.get("/research").status_code==401
    user=Subject("lab")
    app.dependency_overrides[session_subject]=lambda:user
    for url in ("/research","/research/runs/id","/research/reports/published/json"):
        assert client.get(url).status_code==403
    assert client.post("/research/runs",json={}).status_code==403
    user.roles=("researcher",)
    assert client.get("/research").status_code==200
    assert client.post("/research/runs",json=dict(vacancies=["../"],resumes=R,methods=["rules"])).status_code==422


def test_matrix() -> None:
    """Каждая клетка имеет ровно пять классов."""
    with (ROOT/"gold.csv").open(encoding="utf8") as file:
        labels=list(csv.DictReader(file))
    assert len(V)==len(labels)==6 and len(R)==12
    assert all(len(requirements(DOCS[v]))==5 for v in V)
    assert all(len(row[r])==5 and set(row[r])<=set("SNUC") for row in labels for r in R)


def test_statistics() -> None:
    """Не засчитывать ложную поддержку как правильный ответ."""
    s=score([dict(state="supported",expected="unknown",located=False)])
    assert s["false_support"]==1 and s["macro"]==0 and s["recall"] is None


def test_sections() -> None:
    """Разделы сохраняются, строки с контактами исключаются."""
    from research.documents.retrieval import sections
    parts = sections("Раздел 3\nУсловия\nТелефон +7 900 000 00 00\n§ 10 Монтаж", "Обзор")
    assert len(parts)==3 and parts[1]==("Раздел 3","Условия")
    assert parts[2][0].startswith("§ 10")
