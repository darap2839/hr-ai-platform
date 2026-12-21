"""Локальный протокол. Golos Text Regular, SIL OFL, см. LICENSE."""
from io import BytesIO
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate, Table, TableStyle

pdfmetrics.registerFont(TTFont("Golos", str(Path(__file__).with_name("Golos.ttf"))))
STATES = dict(supported="Поддержано", unknown="Недостаточно данных",
              conflict="Конфликт", contradicted="Противоречие")


def render(data: dict, *, technical: bool = True) -> bytes:
    """Сформировать отчёт без вычисления новых признаков."""
    out = BytesIO()
    doc = SimpleDocTemplate(out, leftMargin=40, rightMargin=40, topMargin=36, bottomMargin=36,
                            title="Протокол сопоставления")
    story = []

    def paragraph(value: object, size: int = 10) -> Paragraph:
        """Экранировать в том числе произвольный текст резюме."""
        style = ParagraphStyle("body", fontName="Golos", fontSize=size, leading=size*1.35,
                               textColor="#175bab" if size > 10 else "#22344b", spaceAfter=5)
        return Paragraph(escape(str(value)).replace("\n", "<br/>"), style)

    def line(value: object, size: int = 10) -> None:
        """Добавить абзац с переносом между страницами."""
        story.append(paragraph(value, size))

    def fields(item: dict) -> str:
        """Оставить только рассчитанные характеристики."""
        return " · ".join(f"{k} = {v}" for k, v in item.items()
                          if v is not None and v != [] and k not in ("name", "text", "context", "evidence", "reason"))

    raw = data["input"]
    line("Протокол сопоставления", 20)
    line(data["analysis_id"] + " · " + data["created_at"])
    line(f'{raw.get("candidate_name") or raw.get("demo") or "Профиль"} — {data["task"]["title"]}', 14)
    line(f'Кандидат {raw.get("candidate_id") or "—"} · Вакансия {raw.get("vacancy_id") or "—"}')
    if technical:
        line(f'{data["method"]} · {data["version"]} · Модели  {fields(data["models"])}')
    line("Покрытие требований", 14)
    line("–".join(map(str, data["interval"])) + "%" if data["interval"] else "Нет оценки")
    line("Верхняя граница включает конфликты и пробелы. Обязательные пункты для проверки — "
         + (", ".join(r["requirement"]["name"] for r in data["rows"] if r["requirement"]["id"] in data["blockers"]) or "нет"))
    cells = [["Требование", "Обязательное", "Состояние"]]
    for row in data["rows"]:
        req = row["requirement"]
        cells.append([(req["id"]+"  " if technical else "")+req["name"], "Да" if req["mandatory"] else "Нет", STATES[row["state"]]])
    story.append(Table([[paragraph(x) for x in row] for row in cells], colWidths=[278,95,137],
                       repeatRows=1, style=TableStyle([("BACKGROUND",(0,0),(-1,0),"#dbeafe"),
                       ("VALIGN",(0,0),(-1,-1),"TOP"),("LINEBELOW",(0,0),(-1,-1),.5,"#ccd9ea")])))
    line("Исходные данные", 14)
    line(" · ".join(raw["requirements"]))
    line(data["profile"])
    line(" · ".join(raw["skills"] or []))
    for h in data["history"]:
        line("До уточнения", 14)
        line(str(h["interval"]))
        for question in h["questions"]:
            line(question)
    for answer in data["answers"]:
        line(answer["source"] + " — " + answer["text"])
    line("Извлечённые сведения", 14)
    for evidence in data["evidence"]:
        line(evidence["text"])
        line(fields(evidence)) if technical else None
    for row in data["rows"]:
        line(row["requirement"]["name"], 13)
        line(fields(row["requirement"])) if technical else None
        if ref := row.get("reference"):
            line(f"Контекст, не свидетельство опыта · {ref['section']} · {ref['source']} · {ref['version']}")
            line(ref["text"])
        if not row["edges"]:
            line("Подходящие фрагменты не найдены.")
        for edge in row["edges"]:
            line(edge["evidence"]["source"] + " — " + edge["evidence"]["context"])
            line(edge["reason"])
            line(fields(edge)) if technical else None
    if data["questions"]:
        line("Осталось уточнить", 14)
        for question in data["questions"]:
            line(question)
    line("Ограничения", 14)
    line(data["limitation"])
    doc.build(story)
    return out.getvalue()
