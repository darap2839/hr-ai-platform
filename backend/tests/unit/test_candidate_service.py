"""Unit tests for CandidateService"""
import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.schemas import CandidateCreate, CandidateUpdate
from app.services.candidate.service import CandidateService


class TestCandidateService:
    """Тесты для CandidateService"""

    def test_create_candidate(self, test_db):
        """Тест создания кандидата"""
        payload = CandidateCreate(
            full_name="Иван Иванов",
            email="ivan@test.com",
            phone="+79991234567",
            skills=["Python", "FastAPI"],
            experience_years=5,
            resume_text="Опытный Python разработчик"
        )

        candidate = CandidateService.create_candidate(test_db, payload)

        assert candidate.id is not None
        assert candidate.full_name == "Иван Иванов"
        assert candidate.email == "ivan@test.com"
        assert isinstance(candidate.skills, list)
        assert "Python" in candidate.skills

    def test_create_candidate_duplicate_email(self, test_db):
        """Тест: дубликат email выбрасывает 400"""
        payload = CandidateCreate(
            full_name="Иван Иванов",
            email="ivan@test.com",
            skills=["Python"]
        )
        CandidateService.create_candidate(test_db, payload)

        with pytest.raises(HTTPException) as exc_info:
            CandidateService.create_candidate(test_db, payload)

        assert exc_info.value.status_code == 400

    def test_list_candidates(self, test_db):
        """Тест получения списка кандидатов"""
        payload = CandidateCreate(
            full_name="Иван Иванов",
            email="ivan@test.com",
            skills=["Python"]
        )
        CandidateService.create_candidate(test_db, payload)

        candidates = CandidateService.list_candidates(test_db)

        assert len(candidates) == 1
        assert isinstance(candidates[0].skills, list)

    @pytest.mark.parametrize("value", [-1, 61, 2147483648, 2.5])
    def test_candidate_write_schemas_reject_invalid_experience(self, value):
        for schema in (CandidateCreate, CandidateUpdate):
            with pytest.raises(ValidationError) as error:
                schema(full_name="Иван Иванов", email="ivan@example.org", experience_years=value)
            assert error.value.errors()[0]["loc"] == ("experience_years",)

    def test_incomplete_name_is_rejected(self, test_db):
        payload = CandidateCreate(full_name="Иванов", email="ivan@example.org")
        with pytest.raises(HTTPException, match="фамилию и имя"):
            CandidateService.create_candidate(test_db, payload)

    def test_update_serializes_skills_and_can_remove_phone(self, test_db):
        initial = CandidateCreate(full_name="Иван Иванов", email="ivan@example.org", phone="+79991234567")
        candidate = CandidateService.create_candidate(test_db, initial)
        changed = CandidateService.update_candidate(
            test_db, candidate.id, CandidateUpdate(full_name="Иванов   Иван", skills=["SQL"], phone=None)
        )
        assert changed.full_name == "Иванов Иван"
        assert changed.skills == ["SQL"]
        assert changed.phone is None
