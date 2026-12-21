"""Main API router - объединяет все контроллеры"""
from fastapi import APIRouter

# Импортируем роутеры из API контроллеров
from app.api.vacancies import router as vacancies_router
from app.api.candidates import router as candidates_router
from app.api.applications import router as applications_router
from app.api.notifications import router as notifications_router
from app.api.auth import router as auth_router
from app.api.oidc import router as oidc_router
from app.api.dashboard import router as dashboard_router
from app.api.rag import router as rag_router
from app.api.documents import router as documents_router
from app.api.organization import router as organization_router
from app.api.websockets import router as websocket_router
from app.api.ai import router as ai_router
from app.api.research import router as research_router
from app.api.engineering import router as engineering_router

api_router = APIRouter(prefix="/api")

# Подключаем все роутеры
api_router.include_router(auth_router)
api_router.include_router(oidc_router)  # OIDC callback
api_router.include_router(vacancies_router)
api_router.include_router(candidates_router)
api_router.include_router(applications_router)
api_router.include_router(dashboard_router)
api_router.include_router(notifications_router)
api_router.include_router(rag_router)
api_router.include_router(documents_router)
api_router.include_router(organization_router)
api_router.include_router(ai_router)
api_router.include_router(engineering_router)
api_router.include_router(research_router)
# WebSocket роутер подключается без префикса /api
