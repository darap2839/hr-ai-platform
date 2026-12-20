"""Локальное уточнение только неразрешённых требований."""
from app.schemas.engineering import Result


def questionnaire(rows: list[Result]) -> list[str]:
    """Сформировать вопросы по объекту и характеру противоречия."""
    questions = []
    for row in rows:
        r = row.requirement
        if row.state == "conflict":
            questions.append(f"Сведения расходятся. Что именно и когда вы выполняли по требованию «{r.name}»?")
        elif row.state == "unknown":
            questions.append({
                "schematic": "Какие этапы проектирования электрических схем выполнялись самостоятельно?",
                "erc": "Проводилась ли проверка ERC?",
            }.get(r.object, f"Что вы выполняли лично по требованию «{r.name}» и каков был результат?"))
    return questions
