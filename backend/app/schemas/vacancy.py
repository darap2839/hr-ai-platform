"""Vacancy schemas"""
from typing import Annotated, List, Optional
from enum import Enum
from pydantic import BaseModel, Field, StringConstraints


class VacancyStatus(str, Enum):
    open = "open"
    closed = "closed"


class VacancyBase(BaseModel):
    title: str
    department: str
    description: str
    required_skills: List[str] = Field(default_factory=list)
    salary_from: Optional[int] = None
    salary_to: Optional[int] = None
    visibility: Optional[str] = "public"  # public, specialist, internal
    required_specialty: Optional[str] = None


class VacancyCreate(VacancyBase):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=255)]
    department: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=100)]
    salary_from: Optional[int] = Field(default=None, ge=0, le=2147483647)
    salary_to: Optional[int] = Field(default=None, ge=0, le=2147483647)


class VacancyUpdate(VacancyCreate):
    pass


class Vacancy(VacancyBase):
    id: int
    status: VacancyStatus = VacancyStatus.open

    class Config:
        from_attributes = True
