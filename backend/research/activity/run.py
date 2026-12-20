"""Воспроизведение с неизменяемыми входами. Из backend: python -m research.activity.run."""
import csv
import json
from pathlib import Path
from time import perf_counter

from app.services.engineering.activity import analyze, RequestData, neural

ROOT = Path(__file__).parent
STATES = ("supported", "unknown", "contradicted", "conflict")


def metrics(records: list[dict]) -> dict:
    """Macro-F1 по четырём состояниям и парная устойчивость положительных примеров."""
    def false(label: str) -> int:
        return sum(r["actual"] == label != r["expected"] for r in records)

    scores = []
    for label in STATES:
        tp = sum(r["actual"] == r["expected"] == label for r in records)
        denominator = sum((r["expected"] == label)+(r["actual"] == label) for r in records)
        scores.append(2*tp/denominator if denominator else 0)
    ok = sum(r["actual"] == r["expected"] for r in records)
    lookup = {r["case"]: r["actual"] for r in records}
    groups = {r["group"] for r in records}
    robust = sum(lookup[f"{g}-0"] == lookup[f"{g}-1"] == "supported" for g in groups)
    return dict(n=len(records), macro_f1=round(sum(scores)/4, 4), correct=ok, errors=len(records)-ok,
                false_support=false("supported"), false_contradiction=false("contradicted"),
                unknown=sum(r["actual"]=="unknown" for r in records),
                robust=round(robust/len(groups), 4), seconds=round(sum(r["seconds"] for r in records), 4))


def run() -> None:
    """Один последовательный проход без кэша результатов, с общими весами."""
    inputs = json.loads((ROOT/"pairs.json").read_text("utf8"))
    models = neural.availability()
    results, summary = [], []
    for method in ["M0","M1","M2","M3","M4","rules"]:
        if method in ("M2","M3","M4") and (not models["E5"] or method!="M2" and not models["NLI"]):
            continue
        for item in inputs:
            data = RequestData(requirements=[item["requirement"]], resume=item["resume"],
                               answers=item["answers"], method=method)
            start = perf_counter()
            rows = analyze(data, grounded=False)["rows"]
            elapsed = perf_counter()-start
            assert len(rows)==1
            results.append(dict(method=method, case=item["id"], group=item["group"], split=item["split"],
                                domain=item["domain"], actual=rows[0].state, seconds=round(elapsed, 6)))
    with (ROOT/"labels.csv").open(encoding="utf8") as file:
        labels = {row["case"]: row["expected"] for row in csv.DictReader(file)}
    for r in results:
        r["expected"] = labels[r["case"]]
    chart = ['<svg xmlns="http://www.w3.org/2000/svg" width="820" height="320" font-family="sans-serif">']
    for i, split in enumerate(("dev","test","transfer")):
        x = i*270+10
        chart.append(f'<text x="{x}" y="28">Macro-F1 · {split}</text>')
        for j, method in enumerate(dict.fromkeys(r["method"] for r in results)):
            values = metrics([r for r in results if r["split"]==split and r["method"]==method])
            summary.append(dict(split=split,method=method,**values))
            score = values["macro_f1"]
            y = j*42+60
            chart.append(f'<text x="{x}" y="{y}">{method}</text><rect x="{x+50}" y="{y-15}" '
                         f'width="{score*145}" height="18" fill="#1874d4"/><text x="{x+200}" y="{y}">{score}</text>')
    out = ROOT/"results"
    out.mkdir(exist_ok=True)
    (out/"scores.svg").write_text("\n".join(chart+["</svg>"]), "utf8")
    (out/"results.json").write_text(json.dumps(dict(models=models,summary=summary,results=results),indent=2),"utf8")
    for name, items in (("summary",summary),("predictions",results)):
        with (out/(name+".csv")).open("w",encoding="utf8",newline="") as file:
            writer = csv.DictWriter(file,fieldnames=items[0],lineterminator="\n")
            writer.writeheader()
            writer.writerows(items)
    table = ["|".join(summary[0]), "|".join(["---"]*len(summary[0]))]
    (out/"table.md").write_text("\n".join(table+["|".join(map(str,r.values())) for r in summary]),"utf8")
    print(models, len(results))


if __name__ == "__main__":
    run()
