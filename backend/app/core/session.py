"""Проверка сессии через доверенный UserInfo текущего realm."""
import os

import httpx
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from app.core.keycloak_auth import KEYCLOAK_REALM, KEYCLOAK_URL

bearer = HTTPBearer(auto_error=False)


async def session_subject(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)) -> str:
    """Возвращает только идентификатор подтверждённого пользователя Keycloak."""
    if not credentials:
        raise HTTPException(401, "Требуется вход через Keycloak")
    base = os.getenv("KEYCLOAK_INTERNAL_URL", KEYCLOAK_URL).rstrip("/")
    url = f"{base}/realms/{KEYCLOAK_REALM}/protocol/openid-connect/userinfo"
    try:
        async with httpx.AsyncClient(timeout=5, trust_env=False) as client:
            response = await client.get(url, headers={"Authorization": f"Bearer {credentials.credentials}"})
        if response.status_code in (401, 403):
            raise HTTPException(401, "Сессия Keycloak недействительна")
        response.raise_for_status()
        subject = response.json().get("sub")
    except (httpx.HTTPError, ValueError, AttributeError) as exc:
        raise HTTPException(503, "Keycloak недоступен") from exc
    if not isinstance(subject, str) or not subject:
        raise HTTPException(401, "Не удалось подтвердить сессию")
    return subject
