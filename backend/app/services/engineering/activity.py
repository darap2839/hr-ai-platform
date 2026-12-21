"""Версия анализа деятельности для рабочих пар. Архивный расчёт остаётся в matching."""
import re
from hashlib import sha256
from collections import Counter
from typing import Iterable

import snowballstemmer
from app.schemas.engineering import Activity, Edge, Evidence, RequestData, Requirement, Result
from . import matching as old, neural
from .questions import questionnaire

VERSION = "activity-1.2"
# Лексические варианты обозначений действий и объектов, общие для всех записей.
ACTIONS = {
    "проектирование": r"проектир|разраб|спроектир",
    "трассировка": r"трассир|развод|разв[её]л",
    "проверка": r"проверк|проверя|проверил|контрол|проверен",
    "испытание": r"испыт|тестир",
    "сверка": r"сверк|сверя|сверил|сопостав",
    "подготовка": r"подгот|формир|оформ|сформир",
    "планирование": r"планир|составл|составил",
    "расчёт": r"расчет|рассчит",
    "работа": r"работ|использ|применя",
}
OBJECTS = {
    "схема": r"\bсхем",
    "плата": r"\bплат(?:а|ы|у|е|ой|ах|ами|ам)?\b",
    "взаиморасчёты": r"взаиморасчет|взаимн\w* расчет|задолжен\w* и платеж|акт\w* сверк",
    "первичные документы": r"первичн\w+ документ|накладн\w+ и акт|счет\w*, накладн",

}
TOOL = re.compile(r"(?<!\w)(?:KiCad|Altium(?: Designer)?|1[СC]|Excel|AutoCAD|SAP|SolidWorks|Компас-?3D|MATLAB|Multisim|Python|SQL|CST Studio)(?!\w)", re.I)
PARTIAL = r"\b(?:участв|помог|наблюдал|знаком|изуч|планирую|хочу|обучалс|проходил курс|читал|под руководством)"
NEG = r"\b(?:нет опыта|не имею опыта|без опыта|никогда не|не приходилось|не (?!только|менее|более|самостоятельно)\w+л[аи]?\b)"
ACTIVE = r"\b[а-яё]{2,}(?:ил|ал|ял|ел|ёл|ул)[аи]?\b|\b(?:веду|делаю|занимаюсь|выполняю|опыт работы)\b"
STOP = set("при для перед после под без над лет год году только за опыт работы выполнение проведение использование практике помощью состав составе".split())


def norm(text: str) -> str:
    """Нормализовать написание без изменения сохранённой цитаты."""
    return text.casefold().replace("ё", "е")


def features(text: str, mode: str | None = None) -> Activity:
    """Получить неполный набор признаков, сохранив явно заданные ограничения."""
    s = norm(text)
    tool = TOOL.search(text)
    action = next((name for name, pattern in ACTIONS.items() if re.search(r"\b(?:" + pattern + ")", s)), None)
    if not action:
        raw = re.search(ACTIVE, s) or re.search(r"\b\w+(?:ение|ание|ировка|изация)\b", s)
        action = raw[0] if raw else None
    target = next((name for name, pattern in OBJECTS.items() if re.search(pattern, s)), None)
    if not target:
        raw = re.search(r"\b(?:erc|drc|gerber)\b", s)
        target = raw[0] if raw else None
    if not target:
        words = re.sub(r"\b(?:самостоятельн\w*|не|в|с|на|для|году|\d+)\b", "", norm(TOOL.sub("", text))).split()
        target = " ".join(words[1:] if action else words) or None
    years = [int(x) for x in re.findall(r"\b(?:19|20)\d\d\b", s)]
    result = re.search(r"(?:в результате|итог[а-я]* —|снизил|сократил|повысил|добился|получил|устранил).*", text, re.I)
    setting = re.search(r"\b(?:в рамках|для|на проекте|в составе|перед|при)\s+[^,.;]+", text, re.I)
    constraints = re.findall(r"(?:не менее|не более|от \d|по ГОСТ|согласно|строго|только в|по ЕСКД)[^,;.]*", text, re.I)
    independent = bool(re.search(r"\b(?:самостоятельн|лично|сам\b)", s)) and 'не самостоятельно' not in s
    technology = re.search(r"\b(?:SMD|SMT|FPGA|UART|SPI|I2C|CAN|HDL|ERC|DRC)\b", text, re.I)
    duration = re.search(r"\b\d+(?:[.,]\d+)?\s*(?:лет|года?|месяц(?:а|ев)?)\b", text, re.I)
    return Activity(technology=technology[0] if technology else None, duration=duration[0] if duration else None,
                    operation=action, target=target, tool=tool[0] if tool else None,
                    period=(min(years), max(years)) if years else None,
                    autonomy="independent" if independent else "partial" if mode == "partial" else None,
                    outcome=result[0] if result else None, setting=setting[0] if setting else None,
                    practice=True if mode in ("practice", "independent") else False if mode == "negative" else None,
                    constraints=constraints)


def fragments(text: str, source: str) -> Iterable[Evidence]:
    """Делить по предложениям и смене предиката, не теряя исходный контекст."""
    version = sha256(text.encode()).hexdigest()
    for sentence in re.split(r"(?<=[.!?;])\s+|\n+", text):
        if not sentence.strip():
            continue
        chunks = re.split(r",?\s+(?:но|а|однако)\s+|,\s+(?=не\s)|\s+и\s+(?=(?:не\s+)?[а-яё]+л[аи]?\b)", sentence, flags=re.I)
        for part in chunks:
            s = norm(part.strip())
            if not s:
                continue
            mode = "mention"
            if source != "Навыки":
                if re.search(NEG, s):
                    mode = "negative"
                elif re.search(PARTIAL, s) or "не самостоятельно" in s:
                    mode = "partial"
                elif re.search(ACTIVE, s):
                    mode = "independent" if re.search(r"самостоятельно|\bсам\b|лично", s) else "practice"
            concepts = [o for _, o, _, pat in old.CONCEPTS if re.search(pat, s)]
            for concept in concepts or [None]:
                feat = features(part, mode)
                yield Evidence(text=part.strip(), context=sentence.strip(), source=source,
                               experience=mode, concept=concept, **feat.model_copy(update={"document_version":version}).model_dump())


def tokens(text: str) -> set[str]:
    """Стемминг словоформ на русском языке."""
    words = [x for x in re.findall(r"[а-яa-z0-9]+", norm(TOOL.sub("", text))) if len(x) > 2 and x not in STOP]
    return set(snowballstemmer.stemmer("russian").stemWords(words))


def disjoint(a: Activity, b: Activity) -> bool:
    """Различать непересекающиеся явно названные периоды."""
    return bool(a.period and b.period and (a.period[1] < b.period[0] or b.period[1] < a.period[0]))


def grounding_gap(r: Requirement, e: Evidence, link: str | None, tool_only: bool) -> str | None:
    """Ограничить перенос одним фрагментом, не используя оценку NLI как признак объекта."""
    if tool_only or link in ("exact", "EQUIVALENT", "SPECIALIZES"):
        return None
    if r.operation in ACTIONS and e.operation in ACTIONS and r.operation != e.operation:
        return "Во фрагменте описано другое действие"
    if link == "normalized":
        return None
    # В неизвестной именной группе начальное слово часто обозначает само действие.
    target = r.target or ""
    if not r.operation and len(target.split()) > 1:
        target = target.split(maxsplit=1)[1]
    anchors = tokens(target) - {"срок", "дан", "работ", "качеств"}
    observed = tokens(e.target or "") | tokens(e.text)
    if not anchors.intersection(observed):
        return "Не удалось связать объект описанной работы с требованием"
    return None


def judge(r: Requirement, e: Evidence, score: float | None, *, grounded: bool = True) -> Edge | None:
    """Проверить смысл, направление, контекст и границы применимости переноса."""
    link = old.relation(r, e)
    s, q = norm(e.text), norm(r.name)
    tool_only = bool(r.tool and not tokens(r.name).difference({"владен", "работ", "знан", "навык"}))
    want, found = tokens(r.name), tokens(e.text)
    common = want & found
    same_action = bool(r.operation and r.operation == e.operation)
    shared_object = (tokens(r.target) & found) if r.target else set()
    same_target = bool(r.target and (r.target == e.target or shared_object - {"срок", "дан", "работ", "качеств"}))
    specific = bool(r.target and e.target and r.target in OBJECTS and e.target in OBJECTS and r.target != e.target)

    if re.search("приемо-сдаточн", q):
        same_target = bool(re.search(r"модул", s) and re.search("приемо-сдаточн|перед отгруз|при сдаче", s))
    direct = bool(link in ("normalized","exact","EQUIVALENT","SPECIALIZES") or
                  (same_action and same_target) or (want and want <= found))
    if tool_only:
        direct = bool(e.tool and norm(r.tool) == norm(e.tool))
    if not link and not direct and not (same_target or common or (score is not None and score >= .8)):
        return None
    if specific and not link:
        return None
    nli = neural.infer(e.text, "Специалист выполнял работу: " + r.name) if score is not None else None
    # Общий предикат с другим объектом не разрешает перенос по одному выводу NLI.
    incompatible = same_action and r.target and e.target and not same_target and bool(common)
    semantic = not direct and not incompatible and nli == "entailment" and score >= .8
    if not link and not direct and not semantic and not same_target and not common:
        return None
    if not link:
        link = "normalized" if direct else "semantic" if score is not None else "RELATED"
    state, reason = "unknown", "Общих слов недостаточно для подтверждения действия и объекта"
    if link in ("RELATED","PREREQUISITE","reverse_SPECIALIZES","reverse_PREREQUISITE"):
        reason = "Связанные работы не подтверждают выполнение требуемой задачи"
    elif (grounded and not tool_only and r.operation in ACTIONS and e.operation in ACTIONS
          and r.operation != e.operation and "работа" not in (r.operation, e.operation)
          and link not in ("EQUIVALENT", "SPECIALIZES")):
        reason = "Совпадение объекта или инструмента не подтверждает другую операцию"
    elif r.technology and (not e.technology or norm(r.technology) != norm(e.technology)) and not re.search(
            r"\b" + re.escape(r.technology) + r"\b", e.text, re.I) and grounded and link not in ("normalized","EQUIVALENT"):
        reason = "Технология не установлена"
    elif disjoint(r, e):
        reason = "Указан другой период работы"
    elif r.tool and (not e.tool or norm(e.tool) not in {norm(t) for t in [r.tool, *r.alternatives]}):
        reason = f"Нет сведений о выполнении этой работы с помощью {r.tool}"
    elif r.constraints and any(norm(c) not in s for c in r.constraints):
        reason = "Не подтверждены условия выполнения работы"
    elif e.experience in ("mention", "partial"):
        reason = "Упоминание или участие не подтверждает личное выполнение задачи"
    elif e.experience == "negative":
        if direct and link != "SPECIALIZES":
            state, reason = "contradicted", "Источник прямо отрицает соответствующий опыт"
    elif r.execution_mode == "independent" and e.experience != "independent":
        reason = "Не указано самостоятельное выполнение"
    elif direct or semantic:
        if nli == "contradiction" and not same_action:
            reason = "Смысл фрагмента расходится с требованием, явного отрицания нет"
        else:
            state = "supported"
            reason = "Описано выполнение требуемой работы" if direct else "Смысл описанной работы поддерживает требование"
    if grounded and score is not None and state == "supported":
        gap = grounding_gap(r, e, link, tool_only)
        if gap:
            state, reason = "unknown", gap
    return Edge(evidence=e, relation=link, similarity=score, nli=nli, state=state, reason=reason)


def evaluate(r: Requirement, items: list[Evidence], method: str, *, grounded: bool = True) -> Result:
    """Объединять противоположные свидетельства только в сопоставимых периодах."""
    scores = neural.similarities(r.name, [e.text for e in items]) if method == "M4" else [None]*len(items)
    edges = [edge for e, score in zip(items, scores) if (edge := judge(r, e, score, grounded=grounded))]
    yes = [x for x in edges if x.state == "supported"]
    no = [x for x in edges if x.state == "contradicted"]
    conflict = any(not disjoint(a.evidence, b.evidence) for a in yes for b in no)
    state = "conflict" if conflict else "supported" if yes else "contradicted" if no else "unknown"
    return Result(requirement=r, state=state, edges=edges)


def contextualize(row: Result, reference: dict) -> None:
    """Уточнить только перенос смысла перед агрегацией. Норма не заменяет опыт."""
    row.reference = reference
    if row.state != "supported":
        return
    for edge in row.edges:
        if edge.state == "supported" and edge.relation == "semantic":
            edge.context_nli = neural.infer(edge.evidence.text, "Специалист выполнял работу: " +
                                            row.requirement.name + ". Контекст термина: " + reference["text"])
            if edge.context_nli != "entailment":
                edge.state = "unknown"
                edge.reason = "Перенос не подтверждён при уточнении термина"
    if not any(edge.state == "supported" for edge in row.edges):
        row.state = "unknown"


def analyze(data: RequestData, *, grounded: bool = True, references: list[dict] | None = None) -> dict:
    """Сохранить прежние методы и демо, использовать общее представление для новых пар."""
    if data.demo or data.method not in ("rules", "M4"):
        return old.compare(data)
    task = old.decompose(data.title, data.requirements)
    for r in task.requirements:
        fields = features(r.name)
        for key, value in fields.model_dump().items():
            setattr(r, key, value)
        r.original = data.requirements[int(r.id[1:])-1]
        r.document_version = sha256(data.model_dump_json(include={"title","requirements"}).encode()).hexdigest()
        if re.search(r"\bили\b", r.name, re.I):
            r.alternatives = TOOL.findall(r.name)
        if fields.autonomy == "independent":
            r.execution_mode = "independent"
    sources = [("Резюме", data.resume)] + [(f"Ответ кандидата №{i}", a) for i,a in enumerate(data.answers,1)]
    sources += [("Навыки", t) for t in data.skills or []]
    items = [e for source, text in sources for e in fragments(text, source)]
    if max(1,len(task.requirements))*max(1,len(items)) > (1500 if data.method == "M4" else 12000) or any(len(e.context)>4000 for e in items):
        raise old.AnalysisLimit("Сократите перечень требований или текст профиля")
    rows = [evaluate(r, items, data.method, grounded=grounded) for r in task.requirements]
    if references is not None:
        for row, reference in zip(rows, references, strict=True):
            contextualize(row, reference)
    n = len(rows)
    counts = Counter(x.state for x in rows)
    baseline = old.AIAnalyzer.analyze_candidate({"skills": data.skills if data.skills is not None else [e.text for e in items]},
                                               {"required_skills": [r.name for r in task.requirements]})
    questions = []
    for row in rows:
        r = row.requirement
        if row.state == "unknown" and r.execution_mode=="independent":
            questions.append(f"Какие этапы работы «{r.name}» вы выполняли самостоятельно? Опишите личный результат.")
        elif row.state=="unknown" and r.technology and not any(e.evidence.technology==r.technology for e in row.edges):
            questions.append(f"Как вы применяли {r.technology} при выполнении задачи «{r.name}»? Укажите результат.")
        elif row.state == "unknown" and r.tool and any(not e.evidence.tool or norm(e.evidence.tool)!=norm(r.tool) for e in row.edges):
            questions.append(f"Какую часть работы «{r.name}» вы выполняли в {r.tool} и что получили в результате?")
        else:
            questions.extend(questionnaire([row]))
    return dict(checks=[dict(requirement_id=row.requirement.id, method=data.method,
                             contextual=bool(row.reference), limitation="Заявления требуют проверки специалистом",
                             conclusion=row.state, evidence_count=len(row.edges)) for row in rows],
                task=task,method=data.method,rows=rows,baseline=baseline["score"],models=neural.availability(),
                interval=[round(100*k/n,2) for k in (counts["supported"],n-counts["contradicted"])] if n else None,
                blockers=[x.requirement.id for x in rows if x.requirement.mandatory and x.state!="supported"],
                questions=list(dict.fromkeys(questions)),answers=[dict(source=s,text=t) for s,t in sources if s.startswith("Ответ")],
                profile=data.resume,evidence=items,counts=dict(counts))
