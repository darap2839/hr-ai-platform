"""Проверки независимого контура сравнения."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.api.engineering import router
from app.core.session import session_subject, Subject


def lab_user() -> Subject:
    """Изолированный субъект для тестов исследовательских методов."""
    user = Subject("lab")
    user.roles = ("researcher",)
    return user

from app.services.engineering.matching import compare, RequestData, neural
from research.run import GOLD, GROUPS, cases, metrics


@pytest.mark.parametrize("key", GOLD)
def test_demo(key: str) -> None:
    """Совпадают все состояния, включая обязательные требования."""
    result = compare(RequestData(demo=key))
    assert [r.state for r in result["rows"]] == GOLD[key]
    assert result["interval"] == ([80,80] if key == "В" else [60,100])
    assert result["blockers"] == ([] if key == "А" else ["K01"])


@pytest.mark.parametrize("req,text,state", [
    ("Работа с измерительным оборудованием", "Работал с осциллографом", "supported"),
    ("Работа с осциллографом", "Работал с измерительным оборудованием", "unknown"),
    ("ERC", "Проверял DRC", "unknown"),
    ("ERC", "Проверял ERC. Не проводил проверку ERC", "conflict"),
    ("ERC", "ERC", "unknown"),
    ("ERC", "Не проводил проверку ERC", "contradicted"),
    ("ERC", "Не имею опыта проверки ERC", "contradicted"),
    ("ERC", "Изучал ERC", "unknown"),
])
def test_evidence(req: str, text: str, state: str) -> None:
    """Связи и явные ограничения опыта."""
    result = compare(RequestData(requirements=["*"+req], resume=text))
    assert result["rows"][0].state == state
    assert bool(result["blockers"]) == (state != "supported")
    if state == "conflict":
        assert result["interval"] == [0,100]


def test_split() -> None:
    """Разбиение и метрики."""
    assert [len(cases(k)) for k in ("dev","test")] == [24,48]
    assert len({g["id"] for g in GROUPS}) == 12
    assert metrics([dict(case="x",gold=k,prediction=k) for k in set(sum(GOLD.values(), []))])["macro_f1"] == 1


def test_api(monkeypatch: pytest.MonkeyPatch) -> None:
    """Сравнение и отсутствие подмены нейросетей."""
    app = FastAPI()
    app.include_router(router)
    client = TestClient(app)
    url = "/engineering/compare"
    assert client.post(url, json={"demo":"А"}).status_code == 401
    app.dependency_overrides[session_subject] = lab_user
    monkeypatch.setattr(neural,"availability",lambda: {"E5":False,"NLI":False})
    for method in ("M2","M3","M4"):
        assert client.post(url,json={"demo":"Б","method":method}).status_code == 503
    for method in ("M0","M1","rules"):
        body = client.post(url,json={"demo":"А","method":method}).json()
        assert body["method"] == method
        assert all(e["nli"] is None for r in body["rows"] for e in r["edges"])
    assert client.post(url,json={"method":"other"}).status_code == 422
    assert client.post(url,json={}).json()["interval"] is None


def test_questions() -> None:
    """Уточнение сохраняет первичный источник и разрешает неопределённость."""
    first = compare(RequestData(demo="Б"))
    assert first["questions"] == [
        "Какие этапы проектирования электрических схем выполнялись самостоятельно?",
        "Проводилась ли проверка ERC?",
    ]
    text = "Самостоятельно разработал принципиальную электрическую схему в KiCad и выполнил проверку ERC"
    after = compare(RequestData(demo="Б", answers=[text]))
    assert after["interval"] == [100, 100]
    assert not after["questions"]
    assert after["answers"] == [{"source": "Ответ кандидата №1", "text": text}]
    assert after["profile"] == first["profile"]
    assert any(e.evidence.source == "Ответ кандидата №1" for e in after["rows"][0].edges)


def test_limits_and_empty_skills() -> None:
    """Пустой массив тегов сохраняет исходные нулевые баллы M0."""
    result = compare(RequestData(requirements=["ERC"], skills=[], resume="ERC", method="M0"))
    assert result["baseline"] == 0
    assert result["rows"][0].state == "unknown"
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[session_subject] = lab_user
    assert TestClient(app).post("/engineering/compare", json={"resume": "x"*4001}).status_code == 422


@pytest.mark.skipif(not all(neural.availability().values()), reason="Локальные модели не настроены")
def test_local_models(monkeypatch: pytest.MonkeyPatch) -> None:
    """Сквозной запрос через главный маршрутизатор с настоящими весами."""
    from app.main import app
    monkeypatch.setitem(app.dependency_overrides, session_subject, lab_user)
    client = TestClient(app)
    for method in ("M2", "M3", "M4"):
        response = client.post("/api/engineering/compare", json={
            "method": method, "requirements": ["Проверка ERC"], "resume": "Выполнял проверку ERC",
        })
        assert response.status_code == 200
        edge = response.json()["rows"][0]["edges"][0]
        assert 0.8 <= edge["similarity"] <= 1.00001
        assert (edge["nli"] is None) == (method == "M2")
    for key, gold in GOLD.items():
        result = compare(RequestData(method="M4", demo=key))
        assert [row.state for row in result["rows"]] == gold
    answer = "Самостоятельно разработал принципиальную электрическую схему в KiCad и выполнил проверку ERC"
    assert compare(RequestData(method="M4", demo="Б", answers=[answer]))["interval"] == [100, 100]


def test_session(monkeypatch: pytest.MonkeyPatch) -> None:
    """Маршруты отклоняют отсутствующий и недействительный токены."""
    import httpx
    from app.api.sse import router as events

    async def unauthorized(self: httpx.AsyncClient, url: str, headers: dict) -> httpx.Response:
        """Синтетический отказ UserInfo."""
        assert headers == {"Authorization": "Bearer synthetic"}
        return httpx.Response(401)

    monkeypatch.setattr(httpx.AsyncClient, "get", unauthorized)
    app = FastAPI()
    app.include_router(router)
    app.include_router(events)
    client = TestClient(app)
    assert client.get("/sse/notifications").status_code == 401
    assert client.post("/engineering/compare", json={"demo": "Б"},
                       headers={"Authorization": "Bearer synthetic"}).status_code == 401


def test_research_access() -> None:
    """Сессия кадрового специалиста не даёт доступ к архиву и диагностике."""
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[session_subject] = lambda: "ordinary"
    client = TestClient(app)
    for payload in ({"demo":"Б"}, {"method":"M3"}):
        assert client.post("/engineering/compare", json=payload).status_code == 403
    assert client.post("/engineering/compare", json={}).status_code == 200
