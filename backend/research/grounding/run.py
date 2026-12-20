"""Сравнить методы на новых группах, не перезаписывая опубликованный прогон."""
import csv
import json
from pathlib import Path
from time import perf_counter

from app.services.engineering.activity import analyze, RequestData, neural, VERSION
from research.activity.run import metrics

ROOT = Path(__file__).parent
METHODS = {"M3": "M3", "Rules": "rules", "M4-1.0": "M4", "M4-1.1": "M4"}


def save(path: Path, rows: list[dict]) -> None:
    """Записать плоскую таблицу."""
    with path.open("w", encoding="utf8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=rows[0], lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def run() -> None:
    """Прогреть обе модели, измерить по одной паре без кэша снимков."""
    if VERSION != "activity-1.1" or not all(neural.availability().values()):
        raise RuntimeError("Нужны activity-1.1, E5 и NLI")
    inputs = json.loads((ROOT/"pairs.json").read_text("utf8"))
    neural.similarities("Прогрев", ["Прогрев"])
    neural.infer("Прогрев", "Прогрев")
    rows = []
    for item in inputs:
        for name, method in METHODS.items():
            data = RequestData(requirements=[item["requirement"]], resume=item["resume"],
                               answers=item["answers"], method=method)
            start = perf_counter()
            result = analyze(data, grounded=name!="M4-1.0")["rows"][0]
            elapsed = perf_counter()-start
            rows.append(dict(case=item["id"], group=item["group"], domain=item["domain"],
                             method=name, actual=result.state, seconds=round(elapsed, 6),
                             reasons=" | ".join(edge.reason for edge in result.edges)))
    with (ROOT/"labels.csv").open(encoding="utf8") as file:
        labels = {row["case"]: row for row in csv.DictReader(file)}
    for row in rows:
        label = labels[row["case"]]
        row.update(expected=label["expected"], variant=label["variant"])
    summary = []
    for domain in ("all","electronics","accounting","logistics"):
        for method in METHODS:
            subset = [r for r in rows if r["method"]==method and domain in ("all",r["domain"])]
            values = metrics(subset)
            positive = sum(r["expected"]=="supported" for r in subset)
            tp = sum(r["expected"]==r["actual"]=="supported" for r in subset)
            values.update(precision=round(tp/(tp+values["false_support"]),4) if tp+values["false_support"] else None,
                          recall=round(tp/positive,4), fpr=round(values["false_support"]/(len(subset)-positive),4))
            summary.append(dict(domain=domain,method=method,**values))
    out = ROOT/"results"
    out.mkdir(exist_ok=True)
    save(out/"predictions.csv",rows)
    save(out/"summary.csv",summary)
    (out/"results.json").write_text(json.dumps(dict(models=neural.availability(), summary=summary,
        predictions=rows),ensure_ascii=False,indent=2),"utf8")
    print(len(rows), "decisions")


if __name__ == "__main__":
    run()
