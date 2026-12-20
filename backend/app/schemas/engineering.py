"""Контракт локального анализа."""
from typing import Annotated, Literal
from pydantic import BaseModel, Field

State = Literal["supported", "unknown", "contradicted", "conflict"]


class Requirement(BaseModel):
    """Атомарное требование."""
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


class Evidence(BaseModel):
    """Заявление и его происхождение."""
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
    nli: str | None = None
    state: State
    reason: str


class Result(BaseModel):
    """Сводка по требованию."""
    requirement: Requirement
    state: State
    edges: list[Edge]


class RequestData(BaseModel):
    """Передаются только данные выбранной пары."""
    demo: Literal["А", "Б", "В"] | None = None
    title: str = Field("", max_length=500)
    requirements: list[Annotated[str, Field(max_length=300)]] = Field(default_factory=list, max_length=100)
    skills: list[Annotated[str, Field(max_length=300)]] | None = Field(None, max_length=200)
    resume: str = Field("", max_length=50000)
    answers: list[Annotated[str, Field(max_length=2000)]] = Field(default_factory=list, max_length=10)
    method: Literal["rules", "M0", "M1", "M2", "M3", "M4"] = "rules"
