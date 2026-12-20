"""Локальное сравнение без изменения оценок откликов."""
import json
import math
import re
from collections import Counter
from pathlib import Path

from app.schemas.engineering import Evidence, Edge, RequestData, Requirement, Result, Task
from app.services.ai.analyzer import AIAnalyzer
from . import neural
from .questions import questionnaire

ROOT = Path(__file__).parent
CAT = json.loads((ROOT / "catalog.json").read_text("utf8"))
DEMO = json.loads((ROOT / "demo.json").read_text("utf8"))
CONCEPTS = CAT["concepts"]


class AnalysisLimit(ValueError):
    """Размер пары превышает предел интерактивного расчёта."""


NEG = r"\b(?:нет опыта|без опыта|не имею опыта|не выполнял\w*|не проводил\w*|не умею|не работал\w*|не проектир\w*|не разраб\w*|не делал\w*|не проверял\w*|не формировал\w*|не занимал\w*)"
VERB = r"\b(?:выполн|провод|проектиров|разработ|формиров|подготов|работ|использов|измер|провер|трассиров|тестиров|программиров|отлажив|пая)ал[аи]?\b|\b(?:выполнил|выполнял|проводил|подготовил|проверял|проверил|измерил|паял|делал|разводил|отладил)[аи]?\b"


def decompose(title: str, names: list[str]) -> Task:
    """Сохранить формулировку и явные признаки обязательности."""
    rows = []
    for i, raw in enumerate(names, 1):
        name = re.sub(r"^\*\s*|\s*\(обязательно\)$", "", raw.strip(), flags=re.I)
        if not name:
            continue
        action, obj = next(((a, o) for a, o, _, pat in CONCEPTS if re.search(pat, name, re.I)),
                           ("practice", name.lower()))
        rows.append(Requirement(id=f"K{i:02}", action=action, object=obj, name=name,
                                mandatory=name != raw.strip(),
                                execution_mode="independent" if "самостоятель" in name.lower() else "practice"))
    return Task(title=title, requirements=rows)


def extract(text: str, source: str) -> list[Evidence]:
    """Выделить части перечисления с общим предикатом в пределах предложения."""
    items = []
    for context in re.split(r"[.!?;…\n]+(?:\s+|$)|\n", text):
        mode = "mention"
        for part in re.split(r",\s*|\s+(?:и|но|а)\s+", context):
            if not part.strip():
                continue
            s = part.lower()
            if source == "Навыки":
                mode = "mention"
            elif re.search(NEG, s):
                mode = "negative"
            elif re.search(r"\b(участв|помог|изуч|знаком|планир|хочу|теорет|команд|не\s)", s):
                mode = "partial"
            elif re.search(VERB, s):
                mode = "independent" if "самостоятельно" in s else "practice"
            concepts = [o for _, o, _, pat in CONCEPTS if re.search(pat, s)]
            for obj in concepts or [None]:
                items.append(Evidence(source=source, text=part.strip(), context=context.strip(),
                                      concept=obj, experience=mode))
    return items


def relation(r: Requirement, e: Evidence) -> str | None:
    """Направление от свидетельства к требованию."""
    if e.concept == r.object:
        return "exact" if r.name.lower() in e.text.lower() else "normalized"
    if r.action == "practice" and re.search(r"(?<!\w)" + re.escape(r.object) + r"(?!\w)", e.text.lower()):
        return "exact"
    for a, kind, b in CAT["links"]:
        if (e.concept, r.object) == (a, b):
            return kind
        if (e.concept, r.object) == (b, a):
            return kind if kind in ("EQUIVALENT", "RELATED") else "reverse_" + kind
    return None


def tfidf(query: str, texts: list[str]) -> list[float]:
    """Сглаженный IDF на локальном корпусе, косинус с запросом."""
    docs = [Counter(re.findall(r"\w+", x.lower())) for x in [query, *texts]]
    df = Counter(t for d in docs for t in d)
    vectors = []
    for d in docs:
        v = {t: n * (1 + math.log((1 + len(docs)) / (1 + df[t]))) for t, n in d.items()}
        norm = math.sqrt(sum(x*x for x in v.values())) or 1
        vectors.append({t: x/norm for t, x in v.items()})
    return [sum(x*v.get(t, 0) for t, x in vectors[0].items()) for v in vectors[1:]]


def decide(r: Requirement, e: Evidence, link: str, nli: str | None, strict: bool = True) -> tuple[str, str]:
    """Проверить направленность, источник, характер опыта и логическое следование."""
    if link not in ("exact", "normalized", "EQUIVALENT", "SPECIALIZES", "semantic"):
        return "unknown", "Направление или тип связи не допускает переноса опыта"
    if e.experience in ("mention", "partial"):
        return "unknown", "Упоминание или ограниченное участие без достаточного описания работы"
    if e.experience == "negative":
        if link in ("SPECIALIZES", "semantic"):
            return "unknown", "Отрицание частного опыта не исключает общий"
        if nli == "entailment":
            return "conflict", "Отрицание расходится с выводом NLI"
        return "contradicted", "Явное отрицание опыта"
    if r.execution_mode == "independent" and e.experience != "independent":
        return "unknown", "Самостоятельность не указана"
    if nli == "contradiction":
        return "contradicted", "NLI выявила противоречие"
    if nli == "neutral":
        if strict and link in ("exact", "normalized") and e.experience == "independent":
            return "supported", "Прямое заявление о самостоятельной работе по тому же объекту. NLI нейтральна"
        return "unknown", "NLI не установила следование"
    return "supported", "Источник содержит заявление о выполнении работы"


def evaluate(r: Requirement, items: list[Evidence], method: str, strict: bool = True) -> Result:
    """Сохранить все релевантные основания, включая взаимоисключающие."""
    texts = [e.text for e in items]
    scores = [None] * len(items)
    if method == "M1":
        scores = tfidf(r.name, texts)
    elif method in ("M2", "M3", "M4"):
        scores = neural.similarities(r.name, texts)
    edges = []
    for e, score in zip(items, scores):
        link = relation(r, e)
        nli = None
        if method == "M0":
            if r.name.lower().strip() not in e.text.lower():
                continue
            state, reason, link = "supported", "Вхождение строки навыка", "exact"
        elif method in ("M1", "M2"):
            if score < (0.25 if method == "M1" else 0.8):
                continue
            state, reason, link = "supported", "Порог сходства без проверки опыта", method
        else:
            if method != "rules":
                # Известные, но несвязанные объекты не образуют семантическое ребро.
                if strict and method == "M4" and not link and e.concept and r.action != "practice":
                    continue
                if score < 0.8 and (method == "M3" or not link):
                    continue
                nli = neural.infer(e.context, "Специалист выполнял работу: " + r.name)
                link = link or "semantic"
            if method == "M3":
                state = {"neutral": "unknown", "entailment": "supported", "contradiction": "contradicted"}[nli]
                reason, link = "Вывод модели NLI", "semantic"
            else:
                if not link:
                    continue
                state, reason = decide(r, e, link, nli, strict)
        edges.append(Edge(evidence=e, relation=link, similarity=score, nli=nli, state=state, reason=reason))
    states = {x.state for x in edges} - {"unknown"}
    state = "conflict" if len(states) > 1 else next(iter(states), "unknown")
    return Result(requirement=r, state=state, edges=edges)


def compare(data: RequestData, *, strict: bool = True) -> dict:
    """Единый расчёт для API и эксперимента."""
    if data.demo:
        data = data.model_copy(update=dict(title=DEMO["title"], resume=DEMO["profiles"][data.demo],
            requirements=[("*" if i < 2 else "") + c[2] for i, c in enumerate(CONCEPTS[:5])],
            skills=None))
    task = decompose(data.title, data.requirements)
    items = extract(data.resume, "Резюме")
    for i, answer in enumerate(data.answers, 1):
        items.extend(extract(answer, f"Ответ кандидата №{i}"))
    for skill in data.skills or []:
        items.extend(extract(skill, "Навыки"))
    size = max(1, len(task.requirements)) * max(1, len(items))
    if size > (1500 if data.method in ("M2", "M3", "M4") else 12000) or any(
        len(e.context) > 4000 for e in items
    ):
        raise AnalysisLimit("Сократите перечень требований или текст профиля для локального расчёта")
    # Для текстовых корпусов без тегов базовый метод получает исходные фразы.
    skills = data.skills if data.skills is not None else [e.text for e in items]
    baseline = AIAnalyzer.analyze_candidate({"skills": skills}, {"required_skills": [r.name for r in task.requirements]})
    if data.method == "M0":
        items = [Evidence(text=s, context=s, concept=None, experience="mention",
                          source="Навыки" if data.skills else "Фрагменты") for s in skills]
    rows = [evaluate(r, items, data.method, strict) for r in task.requirements]
    n = len(rows)
    counts = Counter(x.state for x in rows)
    return dict(task=task, method=data.method, rows=rows, baseline=baseline["score"], models=neural.availability(),
                interval=[round(100*k/n, 2) for k in (counts["supported"], n-counts["contradicted"])] if n else None,
                blockers=[x.requirement.id for x in rows if x.requirement.mandatory and x.state != "supported"],
                questions=questionnaire(rows) if data.method in ("rules", "M4") else [],
                answers=[dict(source=f"Ответ кандидата №{i}", text=text)
                         for i, text in enumerate(data.answers, 1)],
                profile=data.resume, evidence=items, counts=dict(counts))
