"""Запуск из backend командой python -m research.run."""
import csv
import json
from pathlib import Path
from time import perf_counter
from collections import Counter
from app.services.engineering.matching import compare, RequestData, CONCEPTS, DEMO, neural

ROOT = Path(__file__).parent
S, U, C = "supported", "unknown", "contradicted"
GOLD = {"А": [S,S,S,U,U], "Б": [U,S,U,S,S], "В": [C,S,S,S,S]}
GROUPS = json.loads((ROOT / "pairs.json").read_text("utf8"))


def cases(split: str) -> list:
    """Разделение по требованиям до вычисления признаков."""
    if split == "demo":
        return [(key, RequestData(demo=key), labels) for key, labels in GOLD.items()]
    return [(f"{g['area']}-{g['id']:02}.{i}", RequestData(
        requirements=[("*" if g["id"] < 3 else "") + CONCEPTS[g["id"]-1][2]], resume=t), [label])
        for g in GROUPS if g["split"] == split
        for i, (t, label) in enumerate(zip(g["texts"], [S,S,C,U,U,U], strict=True))]


def metrics(rows: list) -> dict:
    """Macro-F1 по трём эталонным классам, FPR и сохранение двух верных ответов."""
    gold = Counter(x["gold"] for x in rows)
    pred = Counter(x["prediction"] for x in rows)
    tp = Counter(x["gold"] for x in rows if x["gold"] == x["prediction"])
    pairs = [i for i, x in enumerate(rows) if x["case"].endswith(".0")]
    return dict(macro_f1=round(sum(2*tp[k]/max(1,gold[k]+pred[k]) for k in (S,U,C))/3, 4),
                false_support=round((pred[S]-tp[S]) / max(1,len(rows)-gold[S]), 4),
                robust=round(sum(rows[i]["prediction"] == rows[i+1]["prediction"] == S
                                 for i in pairs)/len(pairs), 4) if pairs else None,
                unknown=pred[U], errors=len(rows)-sum(tp.values()))


def chart(summary: list, output: Path) -> None:
    """Группы столбцов на общей шкале от нуля до единицы."""
    svg = ['<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="465" viewBox="0 0 1000 465">',
           '<rect width="100%" height="100%" fill="white"/>',
           '<g font-family="Arial,sans-serif" fill="#334155" font-size="17">',
           '<text x="34" y="46" font-size="24" font-weight="bold">Отложенная проверка · 48 синтетических пар</text>']
    rows = [r for r in summary if r["split"] == "test" and r["status"] == "ok"]
    for j, (field, title, color) in enumerate([
        ("macro_f1","Macro-F1 ↑","#2563eb"), ("false_support","Ложные подтверждения ↓","#c2410c"),
        ("robust","Переформулировки ↑","#15803d")]):
        x = 132+j*287
        svg.append(f'<text x="{x}" y="90">{title}</text>')
        for i, row in enumerate(rows):
            y = 116+i*50
            value = row[field]
            if not j:
                name = "Правила" if row["method"] == "rules" else row["method"]
                svg.append(f'<text x="34" y="{y+17}">{name}</text>')
            svg.extend([f'<rect x="{x}" y="{y}" width="190" height="21" fill="#f1f5f9"/>',
                        f'<rect x="{x}" y="{y}" width="{190*value}" height="21" fill="{color}"/>',
                        f'<text x="{x+198}" y="{y+17}">{value:.3f}</text>'])
    svg.append('<text x="34" y="440">Шкала 0–1 · стрелка указывает предпочтительное направление</text></g></svg>')
    (output / "metrics.svg").write_text("\n".join(svg), "utf8")


def run(initial: bool = False) -> None:
    """Экспорт фактических предсказаний, времени и диаграммы."""
    output = ROOT / "initial" if initial else ROOT
    summary, details = [], []
    title = "Первичный эксперимент" if initial else "Диагностический повтор после разбора ошибок M4"
    report = ["# " + title, "", "![Сравнение](metrics.svg)",
              "", "|Набор|Метод|Macro-F1|FPR|Устойчивость|Неясно|Ошибки|мс|F1 × 20|",
              "|---|---|---|---|---|---|---|---|---|"]
    for split in ("demo", "dev", "test"):
        for method in ("M0","M1","M2","M3","M4","rules"):
            rows = []
            key = dict(split=split, method=method)
            available = neural.availability()
            if method in ("M2","M3","M4") and not (available["E5"] and (method == "M2" or available["NLI"])):
                summary.append(dict(**key, status="unavailable"))
                continue
            start = perf_counter()
            for name, data, labels in cases(split):
                result = compare(data.model_copy(update={"method": method}), strict=not initial)
                for row, label in zip(result["rows"], labels, strict=True):
                    rows.append(dict(**key, case=name, requirement=row.requirement.name,
                                     text=result["profile"], gold=label, prediction=row.state,
                                     blockers=" ".join(result["blockers"]), interval=result["interval"],
                                     evidence=json.dumps([e.model_dump() for e in row.edges], ensure_ascii=False)))
            elapsed = round(1000*(perf_counter()-start), 3)
            m = metrics(rows)
            details.extend(rows)
            summary.append(dict(**key, status="ok", **m, ms=elapsed))
            report.append("|"+"|".join(str(x) if x is not None else "—" for x in
                          [split,method,*m.values(),elapsed,"█"*round(m["macro_f1"]*20)])+"|")
    for name, dataset in [("summary",summary),("predictions",details)]:
        (output / (name+".json")).write_text(json.dumps(dataset, ensure_ascii=False, indent=2), "utf8")
        with (output / (name+".csv")).open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=list(dataset[0]), lineterminator="\n")
            writer.writeheader()
            writer.writerows(dataset)
    for method in ("rules", "M4"):
        if not any(x["method"] == method for x in details):
            continue
        report.extend(["", f"## Контрольная матрица · {method}", "",
                       "|Профиль|K01|K02|K03|K04|K05|Интервал, %|Блокируют|",
                       "|---|---|---|---|---|---|---|---|"])
        for key in DEMO["profiles"]:
            group = [x for x in details if x["method"] == method and x["case"] == key]
            report.append("|"+"|".join([key,*[x["prediction"] for x in group],str(group[0]["interval"]),group[0]["blockers"] or "—"])+"|")
    chart(summary, output)
    (output / "results.md").write_text("\n".join(report)+"\n","utf8")


if __name__ == "__main__":
    run()
