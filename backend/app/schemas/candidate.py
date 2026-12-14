"""Candidate schemas"""
from typing import List, Optional
from pydantic import BaseModel, EmailStr, Field


class CandidateBase(BaseModel):
    full_name: str
    email: EmailStr
    phone: Optional[str] = None
    skills: List[str] = Field(default_factory=list)
    experience_years: int = 0
    resume_text: str = ""


class CandidateCreate(CandidateBase):
    experience_years: int = Field(default=0, ge=0, le=60)


class CandidateUpdate(BaseModel):
    full_name: Optional[str] = None
    email: Optional[EmailStr] = None
    phone: Optional[str] = None
    skills: Optional[List[str]] = None
    experience_years: Optional[int] = Field(default=None, ge=0, le=60)
    resume_text: Optional[str] = None


class Candidate(CandidateBase):
    id: int

    class Config:
        from_attributes = True
