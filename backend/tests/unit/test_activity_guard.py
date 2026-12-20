"""Регрессии на ранее известных ошибках и синтетических контрпримерах."""
import pytest
from app.services.engineering import activity
from app.schemas.engineering import RequestData


@pytest.mark.parametrize("requirement,fragment,expected", [
    ("Проверка электрических правил ERC", "Выполнял трассировку печатных плат в KiCad.", "unknown"),
    ("Подготовка банковских выписок", "Проверял счета, накладные и акты поставщиков.", "unknown"),
    ("Подготовка банковских выписок", "Сопоставлял данные о задолженности и платежах, оформлял акты сверки.", "unknown"),
    ("Проектирование насосов", "Проверял насосы.", "unknown"),
    ("Проверка качества насосов", "Контролировал качество упаковки.", "unknown"),
    ("Проверка датчиков", "Проверял датчики.", "supported"),
    ("Проверка датчиков", "Не проверял датчики.", "contradicted"),
    ("Проверка датчиков", "Осматривал датчики.", "supported"),
])
def test_unconditional_entailment(monkeypatch: pytest.MonkeyPatch, requirement: str,
                                  fragment: str, expected: str) -> None:
    """Даже заведомо избыточный NLI не должен подменять доказательство объекта."""
    monkeypatch.setattr(activity.neural, "similarities", lambda q, xs: [0.99]*len(xs))
    monkeypatch.setattr(activity.neural, "infer", lambda *_: "entailment")
    data = RequestData(method="M4", requirements=["*"+requirement], resume=fragment)
    result = activity.analyze(data)
    assert result["rows"][0].state == expected
    assert bool(result["blockers"]) == (expected != "supported")
