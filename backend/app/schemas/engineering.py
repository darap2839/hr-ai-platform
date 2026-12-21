"""Контракт локального анализа."""
from typing import Annotated, Literal
from pydantic import BaseModel, Field

State = Literal["supported", "unknown", "contradicted", "conflict"]


class Activity(BaseModel):
    """Фрагменты описания работы. Неизвестные признаки не заполняются."""
    technology: str | None = None
    duration: str | None = None
    document_version: str | None = None
    operation: str | None = None
    target: str | None = None
    tool: str | None = None
    outcome: str | None = None
    period: tuple[int, int] | None = None
    setting: str | None = None
    autonomy: str | None = None
    constraints: list[str] = Field(default_factory=list)
    practice: bool | None = None


class Requirement(Activity):
    """Атомарное требование."""
    original: str | None = None
    source: str = "Вакансия"
    alternatives: list[str] = Field(default_factory=list)
    id: str
    action: str
    object: str
    name: str
    execution_mode: str = "practice"
    mandatory: bool = False


class Task(BaseModel):
    """Декомпозиция задачи."""
    title: str
    requirements: list[Requirement]


class Evidence(Activity):
    """Заявление и его происхождение."""
    provenance: Literal["declared", "documented", "demonstrated"] = "declared"
    source: str
    text: str
    context: str
    concept: str | None
    experience: str


class Edge(BaseModel):
    """Основание решения."""
    evidence: Evidence
    relation: str
    similarity: float | None = None
    context_nli: str | None = None
    nli: str | None = None
    state: State
    reason: str


class Result(BaseModel):
    """Сводка по требованию."""
    requirement: Requirement
    state: State
    reference: dict | None = None
    edges: list[Edge]


class RequestData(BaseModel):
    """Передаются только данные выбранной пары."""
    demo: Literal["А", "Б", "В"] | None = None
    candidate_name: str | None = Field(None, max_length=300)
    candidate_id: int | None = None
    vacancy_id: int | None = None
    use_context: bool = False
    previous_id: str | None = Field(None, max_length=64)
    title: str = Field("", max_length=500)
    requirements: list[Annotated[str, Field(max_length=300)]] = Field(default_factory=list, max_length=100)
    skills: list[Annotated[str, Field(max_length=300)]] | None = Field(None, max_length=200)
    resume: str = Field("", max_length=50000)
    answers: list[Annotated[str, Field(max_length=2000)]] = Field(default_factory=list, max_length=10)
    method: Literal["rules", "M0", "M1", "M2", "M3", "M4"] = "rules"
