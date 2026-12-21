"""Проверки нового контура без обращения к сети."""
from app.services.engineering import activity as a
from app.schemas.engineering import RequestData


def check(name: str, text: str) -> dict:
    """Рассчитать пару через рабочее ядро."""
    return a.analyze(RequestData(requirements=["*"+name], resume=text))


def test_transfer() -> None:
    """Общий инструмент не разрешает перенос операции."""
    assert check("Проектирование принципиальных схем в KiCad", "Проверял принципиальные схемы в KiCad.")["blockers"]
    assert check("Самостоятельное проектирование схем", "Участвовал в проектировании схем.")["blockers"]
    assert check("Трассировка плат в KiCad или Altium", "Трассировал платы в Altium.")["interval"] == [100,100]


def test_document() -> None:
    """Явные признаки и происхождение."""
    item = check("Отладка UART", "Отлаживал UART 3 года.")["evidence"][0]
    assert item.technology == "UART" and item.duration == "3 года"
    assert item.document_version and item.provenance == "declared"


def test_context(monkeypatch) -> None:
    """Норма не создаёт доказательство. Проверка предшествует подсчёту."""
    monkeypatch.setattr(a.neural,"infer",lambda *_:"neutral")
    row = check("Трассировка плат", "Трассировал платы.")["rows"][0]
    assert row.state == "supported"
    row.edges[0].relation = "semantic"
    a.contextualize(row, {"text":"Описание технологии"})
    assert row.state == "unknown" and row.edges[0].context_nli == "neutral"


def test_followup() -> None:
    """Уточнить самостоятельность без изменения резюме."""
    data=RequestData(requirements=["Самостоятельное проектирование схем"],resume="Участвовал в проектировании схем.")
    assert "самостоятельно" in a.analyze(data)["questions"][0]
    result=a.analyze(data.model_copy(update={"answers":["Самостоятельно проектировал схемы."]}))
    assert result["interval"]==[100,100] and result["answers"][0]["source"]=="Ответ кандидата №1"
