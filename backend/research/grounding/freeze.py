"""Подготовить слепые входы отдельно от эталона без обращения к моделям."""
import csv
import json
from pathlib import Path

ROOT = Path(__file__).parent


def freeze() -> None:
    """Сформировать семь пар на группу. Один конфликт относится к одному периоду."""
    inputs = []
    labels = ["case,variant,expected,reviewer_label,comment"]
    with (ROOT/"groups.csv").open(encoding="utf-8-sig") as file:
        for i, row in enumerate(csv.DictReader(file, delimiter="|"), 1):
            domain = "electronics" if i <= 12 else "accounting" if i <= 18 else "logistics"
            direct = row["direct"]
            negative = "Не " + direct[0].lower() + direct[1:]
            cases = [
                ("direct", direct, [], "supported"),
                ("paraphrase", row["paraphrase"], [], "supported"),
                ("other_object", row["other_object"], [], "unknown"),
                ("other_action", row["other_action"], [], "unknown"),
                ("negative", negative, [], "contradicted"),
                ("conflict", direct+" в 2023 году", [negative+" в 2023 году"], "conflict"),
                ("mention", "Навыки: "+row["requirement"], [], "unknown"),
            ]
            for j, (kind, resume, answers, label) in enumerate(cases):
                key = f"{i}-{j}"
                inputs.append(dict(id=key, group=i, domain=domain, requirement=row["requirement"],
                                   resume=resume, answers=answers))
                labels.append(f"{key},{kind},{label},,")
    assert len(inputs) == 168
    (ROOT/"pairs.json").write_text(json.dumps(inputs, ensure_ascii=False, indent=2), encoding="utf8")
    (ROOT/"labels.csv").write_text("\n".join(labels)+"\n", encoding="utf8")


if __name__ == "__main__":
    freeze()
