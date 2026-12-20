"""Проверка изоляции нового эксперимента и воспроизводимости прежнего M4."""
import csv
import json
from pathlib import Path

import pytest
from app.services.engineering.activity import RequestData, analyze, neural

ROOT = Path(__file__).parents[2]/"research"


def test_new_groups() -> None:
    """Проверить структуру групп и отсутствие дословных пересечений."""
    cases = json.loads((ROOT/"grounding/pairs.json").read_text("utf8"))
    old = json.loads((ROOT/"activity/pairs.json").read_text("utf8"))
    first = json.loads((ROOT/"pairs.json").read_text("utf8"))
    with (ROOT/"activity/diagnostic.csv").open(encoding="utf8") as file:
        diagnostic = list(csv.DictReader(file, delimiter="|"))
    with (ROOT/"grounding/labels.csv").open(encoding="utf8") as file:
        labels = list(csv.DictReader(file))
    assert len(cases) == len(labels) == 168
    assert {c["id"] for c in cases} == {c["case"] for c in labels}
    requirements = {c["requirement"] for c in cases}
    assert len(requirements)==24
    assert requirements.isdisjoint(c["requirement"] for c in old+diagnostic)
    previous = {c["resume"] for c in old} | {t for c in first for t in c["texts"]}
    assert previous.isdisjoint(c["resume"] for c in cases)
    for i in range(1,25):
        group = [c for c in cases if c["group"]==i]
        assert len(group)==7 and len({c["requirement"] for c in group})==1


def test_archived_m4() -> None:
    """Сверить классы, исключив недетерминированное время."""
    if not all(neural.availability().values()):
        pytest.skip("Нужны локальные модели")
    old = ROOT/"activity"
    with (old/"results/predictions.csv").open(encoding="utf8") as file:
        archived = {r["case"]: r["actual"] for r in csv.DictReader(file) if r["method"]=="M4"}
    assert len(archived)==144
    for case in json.loads((old/"pairs.json").read_text("utf8")):
        data = RequestData(method="M4", requirements=[case["requirement"]], resume=case["resume"],
                           answers=case["answers"])
        assert analyze(data, grounded=False)["rows"][0].state == archived[case["id"]], case["id"]
