"""Дополнительные повторы на перефразировках. Не расширяют число пар."""
import json
from .compare import compare
from .corpus import DOCS, ROOT, METHODS

CHANGES = [
    ("Самостоятельно проектировал", "Лично разрабатывал"),
    ("Программировал микроконтроллеры на C", "Писал на C код для микроконтроллеров"),
    ("Проводил испытания модулей перед отгрузкой", "Выполнял приёмо-сдаточные испытания модулей"),
    ("Выполнял пайку SMD-компонентов", "Паял SMD-компоненты"),
    ("Проверял счета, накладные и акты поставщиков", "Выполнял проверку первичных документов поставщиков"),
    ("Составлял маршруты грузовых перевозок и графики движения транспорта", "Планировал маршруты доставки грузов"),
]


def run() -> None:
    """Сравнить первый пункт каждой профильной пары до и после замены."""
    from .generative import generate
    from .retrieval import context_for
    answers = []
    for i,(before,after) in enumerate(CHANGES,1):
        v,r = f"V{i}",f"R{2*i-1:02}"
        original=DOCS[r]
        assert original.count(before)==1
        try:
            DOCS[r]=original.replace(before,after)
            for m in METHODS:
                raw=json.loads((ROOT/"results"/f"{m}_{v}_{r}.json").read_text("utf8"))
                first=raw["runs"][0]["rows"][0]["state"]
                if m.startswith("M5"):
                    refs=context_for(v) if m=="M5-RAG" else []
                    result=generate(v,r,list({hit["fragment"]:hit for hit in refs}.values()))
                else:
                    result=compare(v,r,m)["runs"][0]
                second=result["rows"][0]["state"]
                answers.append(dict(v=v,r=r,method=m,before=before,after=after,original=first,
                                    modified=second,stable=first==second,both_correct=first==second=="supported",
                                    response=result))
        finally:
            DOCS[r]=original
    (ROOT/"published/stability.json").write_text(json.dumps(answers,ensure_ascii=False),"utf8")


if __name__=="__main__":
    run()
