"""Диагностические примеры не участвуют в итоговой выборке."""
import csv
from pathlib import Path
import pytest
from app.services.engineering.activity import analyze, RequestData, neural

with (Path(__file__).parents[2]/"research/activity/diagnostic.csv").open(encoding="utf8") as f:
    DIAG = list(csv.DictReader(f, delimiter="|"))


@pytest.mark.parametrize("method", ["rules", "M4"])
def test_diagnostics(method: str) -> None:
    """Регистрировать расхождения с первичной диагностикой."""
    if method == "M4" and not all(neural.availability().values()):
        pytest.skip("Нет моделей")
    failures = []
    for i, d in enumerate(DIAG,1):
        res = analyze(RequestData(requirements=[d["requirement"]],resume=d["profile"],
                                  answers=[d["answer"]] if d["answer"] else [], method=method))
        row = res["rows"][0]
        if row.state != d["expected"]:
            failures.append((i,row.state,[(e.reason,e.nli) for e in row.edges]))
    assert not failures, failures


def test_context() -> None:
    """Инструмент, период и упоминание не должны менять смысл действия."""
    r = analyze(RequestData(requirements=["*Проектирование принципиальных схем","Владение KiCad"],
        skills=["KiCad"], resume="В 2024 году проектировал принципиальные схемы в Altium Designer",
        answers=["В 2020 году не проектировал принципиальные схемы"]))
    assert [x.state for x in r["rows"]] == ["supported","unknown"]
    assert r["interval"] == [50,100]
    assert r["evidence"][0].tool == "Altium Designer"
    assert r["evidence"][0].period == (2024,2024)
    assert r["evidence"][-1].practice is None



def test_snapshot_isolation() -> None:
    """Снимок привязан к пользователю, версии, содержанию и предшествующему результату."""
    from app.services.engineering.snapshots import snapshot, get
    req = RequestData(requirements=["Проверка ERC"], resume="Изучал ERC")
    first = snapshot("one", req)
    assert get("two", first["analysis_id"]) is None
    assert snapshot("one", req)["analysis_id"] == first["analysis_id"]
    assert snapshot("one", req.model_copy(update={"resume":"Проверял ERC"}))["analysis_id"] != first["analysis_id"]
    second = snapshot("one", req.model_copy(update={"previous_id":first["analysis_id"],"answers":["Проверял ERC"]}))
    assert second["history"][0]["interval"] == first["interval"]


def test_frozen_split() -> None:
    """Проверить непересечение требований и диагностических данных."""
    import json
    root = Path(__file__).parents[2]/"research/activity"
    cases = json.loads((root/"pairs.json").read_text("utf8"))
    with (root/"labels.csv").open(encoding="utf8") as file:
        labels = list(csv.DictReader(file))
    assert len(cases) == len(labels) == 144
    assert {x["case"] for x in labels} == {x["id"] for x in cases}
    assert len({(x["requirement"],x["split"]) for x in cases}) == len({x["requirement"] for x in cases}) == 24
    assert all((x["domain"] == "logistics") == (x["split"] == "transfer") for x in cases)
    assert not {x["profile"] for x in DIAG} & {x["resume"] for x in cases}


def test_protocol_owner() -> None:
    """Чужая сессия не должна получать даже JSON."""
    from app.api.engineering import protocol
    from app.services.engineering.snapshots import snapshot
    from fastapi import HTTPException
    item = snapshot("owner", RequestData(requirements=["Проверка плат"], resume="Проверял платы <1>"))
    key = item["analysis_id"]
    assert protocol(key, "pdf", "owner").body.startswith(b"%PDF")
    from app.core.session import Subject
    owner = Subject("owner")
    with pytest.raises(HTTPException) as denied:
        protocol(key, "json", owner)
    assert denied.value.status_code == 403
    owner.roles = ("researcher",)
    assert key.encode() in protocol(key, "json", owner).body
    with pytest.raises(HTTPException) as exc:
        protocol(key, "json", "someone")
    assert exc.value.status_code == 404
