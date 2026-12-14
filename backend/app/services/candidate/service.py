"""Candidate Service - Business logic for candidates"""
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError
from fastapi import HTTPException

from app.schemas import Candidate, CandidateCreate, CandidateUpdate
from app.repositories.candidate_repository import (
    list_candidates,
    get_candidate_or_404,
    get_candidate_by_email,
    create_candidate,
    delete_candidate,
)
from app.services.candidate.validation import CandidateValidator
from app.services.notification.service import notification_service
from app.schemas import NotificationType


class CandidateService:
    """Сервис для работы с кандидатами"""
    
    @staticmethod
    def _normalize_candidate(candidate) -> dict:
        """Нормализовать данные кандидата (преобразовать skills из строки в список)"""
        # Преобразуем SQLAlchemy модель в dict
        if hasattr(candidate, '__dict__'):
            candidate = {k: v for k, v in candidate.__dict__.items() if not k.startswith('_')}
        
        if isinstance(candidate, dict):
            skills = candidate.get('skills', [])
            if isinstance(skills, str):
                candidate = candidate.copy()
                candidate['skills'] = [s.strip() for s in skills.split(',') if s.strip()]
        return candidate

    @staticmethod
    def list_candidates(db: Session) -> list[Candidate]:
        """Получить всех кандидатов"""
        candidates = list_candidates(db)
        return [Candidate.model_validate(CandidateService._normalize_candidate(c)) for c in candidates]
    
    @staticmethod
    def get_candidate(db: Session, candidate_id: int) -> Candidate:
        """Получить кандидата по ID"""
        candidate = get_candidate_or_404(db, candidate_id)
        return Candidate.model_validate(CandidateService._normalize_candidate(candidate))
    
    @staticmethod
    def create_candidate(db: Session, payload: CandidateCreate) -> Candidate:
        """Создать кандидата"""
        # Валидация
        CandidateValidator.validate_create(payload)
        payload = payload.model_copy(update={"full_name": " ".join(payload.full_name.split())})
        
        # Проверка дубликатов email
        if get_candidate_by_email(db, payload.email):
            raise HTTPException(status_code=400, detail="Кандидат с таким email уже существует")
        
        # Подготовка данных для репозитория
        email = payload.email
        skills = payload.skills or []
        skills_str = ",".join(skills) if skills else ""
        
        # Создание через репозиторий
        candidate = create_candidate(db, payload, email, skills_str)
        
        # Нормализация данных (skills из строки в список)
        return Candidate.model_validate(CandidateService._normalize_candidate(candidate))
    
    @staticmethod
    def update_candidate(db: Session, candidate_id: int, payload: CandidateUpdate) -> Candidate:
        """Обновить кандидата"""
        candidate = get_candidate_or_404(db, candidate_id)
        
        # Валидация
        CandidateValidator.validate_update(payload)
        
        # Проверка дубликатов email (если email изменился)
        if payload.email and payload.email != candidate.email:
            if get_candidate_by_email(db, payload.email):
                raise HTTPException(status_code=400, detail="Кандидат с таким email уже существует")
        
        # Обновление полей
        update_data = payload.model_dump(exclude_unset=True)
        if payload.full_name is not None:
            update_data["full_name"] = " ".join(payload.full_name.split())
        if payload.skills is not None:
            update_data["skills"] = ",".join(payload.skills)
        for field, value in update_data.items():
            if value is not None or field == "phone":
                setattr(candidate, field, value)
        
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            if payload.email and get_candidate_by_email(db, payload.email):
                raise HTTPException(status_code=409, detail="Кандидат с таким email уже существует")
            raise
        db.refresh(candidate)

        return Candidate.model_validate(CandidateService._normalize_candidate(candidate))
    
    @staticmethod
    def delete_candidate(db: Session, candidate_id: int) -> dict:
        """Удалить кандидата"""
        candidate = get_candidate_or_404(db, candidate_id)
        delete_candidate(db, candidate)
        return {"status": "deleted", "candidate_id": candidate_id}
    
    @staticmethod
    def set_candidate_status(db: Session, candidate_id: int, status: str) -> Candidate:
        """Установить статус кандидата"""
        from app.models import CandidateStatus
        
        # Валидация статуса
        valid_statuses = [s.value for s in CandidateStatus]
        if status not in valid_statuses:
            raise HTTPException(
                status_code=400, 
                detail=f"Недопустимый статус. Допустимые: {', '.join(valid_statuses)}"
            )
        
        candidate = get_candidate_or_404(db, candidate_id)
        candidate.status = status
        db.commit()
        db.refresh(candidate)
        
        return Candidate.model_validate(CandidateService._normalize_candidate(candidate))
