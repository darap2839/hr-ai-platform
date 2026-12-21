"""Оценка только после предсказаний. Публикация одного неизменяемого снимка."""
import csv
import gzip
import json
from datetime import datetime, timezone
from pathlib import Path
from .corpus import ROOT, DOCS, STATES, requirements, digest
from .retrieval import CARDS


def score(rows: list[dict]) -> dict:
    """Четыре класса, отсутствующие классы дают ноль. Привязка цитат проверяется дословно."""
    def count(label: str, key: str) -> int:
        return sum(x[key]==label for x in rows)
    f = []
    for label in STATES.values():
        hits = sum(x["expected"]==x["state"]==label for x in rows)
        f.append(2*hits/max(1,count(label,"expected")+count(label,"state")))
    repeat = [x for x in rows if x.get("repeat")]
    claims = [x for x in rows if x["state"]!="unknown"]
    predicted = count("supported","state")
    negatives = len(rows)-count("supported","expected")
    false = sum(x["state"]=="supported"!=x["expected"] for x in rows)
    decisions = {(x.get("v"),x.get("r"),x.get("index")):x["state"] for x in rows}
    pairs = [(decisions[v,r,i],decisions[v,t,i]) for v,r,i in decisions
             for a,t in (("R13","R14"),("R15","R16")) if r==a and (v,t,i) in decisions]
    audited = [x for x in claims if x.get("relevant") is not None]
    return dict(precision=round(1-false/predicted,4) if predicted else None,
                false_rate=round(false/negatives,4) if negatives else None,
                definite=round(sum(x["state"] in ("supported","contradicted") for x in rows)/len(rows),4),
                appropriate=sum(x["relevant"] for x in audited)/len(audited) if audited else None,
                paraphrase=sum(a==b for a,b in pairs)/len(pairs) if pairs else None,
                n=len(rows),correct=sum(x["state"]==x["expected"] for x in rows),
                macro=round(sum(f)/4,4),
                false_support=sum(x["state"]=="supported"!=x["expected"] for x in rows),
                false_negative_claim=sum(x["state"]=="contradicted"!=x["expected"] for x in rows),
                recall=round(sum(x["state"]==x["expected"]=="supported" for x in rows)/count("supported","expected"),4)
                if count("supported","expected") else None,
                citations=sum(x["located"] for x in claims),claims=len(claims),
                repeat_equal=sum(x["repeat"]==x["state"] for x in repeat) if repeat else None)


def publish(folder: Path, destination: Path) -> dict:
    """Сохранить полные входы, первичные ответы и эталоны раздельно."""
    pairs, flat, params, search = {}, [], {}, {}
    with (ROOT/"gold.csv").open(encoding="utf8") as file:
        gold = {row["vacancy"]:row for row in csv.DictReader(file)}
    gold.update(json.loads((ROOT/"holdout.json").read_text("utf8")))
    refs = json.loads((ROOT/"retrieval_gold.json").read_text("utf8"))
    for file in sorted(folder.glob("*.json")):
        data = json.loads(file.read_text("utf8"))
        if "runs" not in data:
            params[file.stem] = data
            continue
        m,v,r = data["method"],data["v"],data["r"]
        if data["version"]!=digest(DOCS[v]+DOCS[r]):
            raise ValueError("Изменились исходные документы")
        pairs.setdefault(v+"-"+r,{})[m] = data
        run = data["runs"][0]
        if len(run["rows"])!=5:
            raise ValueError("Неполный ответ")
        for i,row in enumerate(run["rows"]):
            expected = STATES[gold[v][r][i]]
            row["expected"] = expected
            quotes = [e["evidence"]["text"] for e in row.get("edges",[]) if e["state"]==row["state"] or row["state"]=="conflict"]
            if row.get("quote"):
                quotes.append(row["quote"])
            if data["sources"]:
                source = data["sources"][i]
                search[f"{v}-{i}"] = dict(document=source["document"], hit=source["document"] in refs.get(v,[]) if v in refs else None,
                                            score=source["score"], fragment=source["fragment"])
            relevant = None
            if v in ("V7","V8"):
                from .corpus import segments
                # Третья строка каждого нового профиля содержит пять размеченных предложений.
                valid = [segments(DOCS[r].splitlines()[2])[i]]
                if expected=="conflict":
                    valid.append(segments(DOCS[r])[-1])
                relevant = expected==row["state"] and all(any(q and q in sentence for q in quotes) for sentence in valid)
            flat.append(dict(relevant=relevant,method=m,v=v,r=r,index=i+1,requirement=requirements(DOCS[v])[i],
                             state=row["state"],expected=expected,quote=quotes[0] if quotes else "",
                             located=any(q and q in DOCS[r] for q in quotes),
                             repeat=data["runs"][1]["rows"][i]["state"] if len(data["runs"])>1 else None))
    summary = {}
    for method in sorted({x["method"] for x in flat}):
        rows = [x for x in flat if x["method"]==method]
        summary[method] = dict(**score(rows),seconds=round(sum(p[method]["runs"][0]["seconds"]
                                      for p in pairs.values() if method in p),2))
    report = dict(created=datetime.now(timezone.utc).isoformat(),docs=DOCS,cards=CARDS,
                  version=digest(json.dumps([DOCS,CARDS,gold],sort_keys=True)),params=params,
                  summary=summary,search=search,pairs=pairs,flat=flat,
                  conditions="CPU · E5 384 · NLI · M4 activity-1.2 · cosine 0.8 · TF-IDF 0.25 · top-1 · авторская разметка")
    manifest = dict(key=destination.name,created=report["created"],version=report["version"],
                    methods=list(summary),pairs=list(pairs),conditions=report["conditions"])
    report["manifest"] = manifest
    destination.mkdir(exist_ok=True,parents=True)
    (destination/"manifest.json").write_text(json.dumps(manifest,ensure_ascii=False),"utf8")
    with gzip.open(destination/"report.json.gz","wt",encoding="utf8") as file:
        json.dump(report,file,ensure_ascii=False)
    for name, records in (("predictions",flat),("summary",[dict(method=k,**val) for k,val in summary.items()])):
        with (destination/(name+".csv")).open("w",encoding="utf-8-sig",newline="") as stream:
            writer = csv.DictWriter(stream,fieldnames=records[0],lineterminator="\n")
            writer.writeheader()
            writer.writerows(records)
    return report


def pdf(report: dict) -> bytes:
    """Компактная печатная версия. Полные исходные ответы хранятся в JSON."""
    from io import BytesIO
    from reportlab.pdfgen.canvas import Canvas
    from app.services.engineering import protocol
    from textwrap import wrap
    output = BytesIO()
    canvas = Canvas(output)
    y = 0

    def line(s: str, size: int = 10) -> None:
        nonlocal y
        for part in wrap(s, width=900//size):
            if y<50:
                if y:
                    canvas.showPage()
                y=790
            canvas.setFont("Golos",size)
            canvas.drawString(34,y,part)
            y-=size+6

    line("Сопоставление полных документов",18)
    line(report["created"]+" · "+report["version"])
    line(report["conditions"])
    line("Синтетические документы. Первый проход. S поддержка, N отрицание, U мало данных, C конфликт.")
    for m,s in report["summary"].items():
        line(f'{m}   Macro-F1 {s["macro"]}    верно {s["correct"]}/{s["n"]}    ложная поддержка {s["false_support"]}')
    for name,params in report["params"].items():
        line(name+" "+json.dumps(params,ensure_ascii=False))
    for card in report["cards"]:
        line(card["number"]+" · "+card["title"]+" · "+card["url"])
    codes = {val:key for key,val in STATES.items()}
    for key,methods in report["pairs"].items():
        line(key,13)
        for method,data in methods.items():
            rows = data["runs"][0]["rows"]
            line(method+"   "+"".join(codes[r["state"]] for r in rows)+"   эталон "+
                 "".join(codes[r["expected"]] for r in rows)+"   источники "+
                 ", ".join(s["number"] for s in data["sources"]))
    canvas.save()
    return output.getvalue()


if __name__=="__main__":
    if (ROOT/"published/report.json.gz").exists():
        raise FileExistsError("Архив зафиксирован. Используйте отдельную папку запуска.")
    result = publish(ROOT/"results", ROOT/"published")
    (ROOT/"published/report.pdf").write_bytes(pdf(result))
