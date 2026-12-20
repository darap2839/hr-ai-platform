"""Построить диаграмму и таблицу изменений из сохранённых прогнозов."""
import csv
from pathlib import Path

OUT = Path(__file__).parent/"results"


def read(name: str) -> list[dict]:
    """Прочитать результаты без повторного вызова моделей."""
    with (OUT/name).open(encoding="utf8") as file:
        return list(csv.DictReader(file))


def report() -> None:
    """Сопоставить результаты по ключу пары."""
    summary = [r for r in read("summary.csv") if r["domain"]=="all"]
    svg = ['<svg xmlns="http://www.w3.org/2000/svg" width="930" height="300" font-family="sans-serif" font-size="15" fill="#24354c">',
           '<rect width="100%" height="100%" fill="white"/>',
           '<text x="20" y="30" font-size="19">Проверка на 168 парах · 24 требования</text>']
    for i, method in enumerate(summary):
        y = 104+48*i
        svg.append(f'<text x="20" y="{y}">{method["method"]}</text>')
        for j, (field, label, color) in enumerate([
            ("macro_f1","Macro-F1","#2863bf"),("fpr","Ложная поддержка / 120","#b64734"),
            ("recall","Полнота поддержки / 48","#147c69")]):
            x = 130+265*j
            if not i:
                svg.append(f'<text x="{x}" y="66">{label}</text>')
            value = float(method[field])
            svg.append(f'<rect x="{x}" y="{y-15}" width="175" height="18" fill="#edf1f7"/>'
                       f'<rect x="{x}" y="{y-15}" width="{175*value}" height="18" fill="{color}"/>'
                       f'<text x="{x+182}" y="{y}">{value:.4f}</text>')
    (OUT/"metrics.svg").write_text("\n".join(svg+["</svg>"]), encoding="utf8")
    rows = read("predictions.csv")
    old = {r["case"]: r["actual"] for r in rows if r["method"]=="M4-1.0"}
    with (OUT/"changes.csv").open("w",encoding="utf8",newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(["case","variant","expected","before","after","reasons"])
        for r in rows:
            if r["method"]=="M4-1.1" and r["actual"]!=old[r["case"]]:
                writer.writerow([r["case"],r["variant"],r["expected"],old[r["case"]],r["actual"],r["reasons"]])


if __name__ == "__main__":
    report()
