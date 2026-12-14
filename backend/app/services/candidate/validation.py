"""Candidate Validation - Валидация кандидатов"""
import re
from unicodedata import category
from fastapi import HTTPException
from app.schemas import CandidateCreate, CandidateUpdate


class CandidateValidator:
    """Валидатор для кандидатов"""
    
    EMAIL_PATTERN = re.compile(r'^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$')
    
    @staticmethod
    def validate_create(payload: CandidateCreate) -> None:
        """Валидация при создании"""
        CandidateValidator.validate_update(payload)
    
    @staticmethod
    def validate_update(payload: CandidateCreate | CandidateUpdate) -> None:
        """Валидация при обновлении"""
        if payload.full_name is not None:
            name = " ".join(payload.full_name.split())
            valid_parts = all(
                part and part[0].isalpha()
                and all(char.isalpha() or category(char).startswith("M") for char in part)
                for part in re.split(r"[-'’ ]", name)
            )
            if len(name.split()) < 2 or len(name) > 255 or not valid_parts:
                raise HTTPException(status_code=400, detail="Укажите фамилию и имя полностью, не более 255 символов")
        if payload.email and not CandidateValidator.validate_email(payload.email):
            raise HTTPException(status_code=400, detail="Некорректный email")
        
        if payload.phone and not CandidateValidator.validate_phone(payload.phone):
            raise HTTPException(status_code=400, detail="Некорректный телефон")
    
    @staticmethod
    def validate_email(email: str) -> bool:
        """Валидация email"""
        return len(email) <= 255 and bool(CandidateValidator.EMAIL_PATTERN.fullmatch(email))
    
    @staticmethod
    def validate_phone(phone: str) -> bool:
        """Валидация телефона"""
        return (
            len(phone) <= 50
            and bool(re.fullmatch(r"\+?[0-9 ().-]+", phone))
            and 10 <= sum(char.isdigit() for char in phone) <= 15
        )
