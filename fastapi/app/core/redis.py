import json
from typing import Any

import redis.asyncio as redis

from app.core.config import settings


_client: redis.Redis | None = None


def get_redis() -> redis.Redis:
    global _client

    if _client is None:
        _client = redis.from_url(settings.REDIS_URL, decode_responses=True)

    return _client


async def cache_get(key: str) -> Any:
    value = await get_redis().get(key)
    if value is None:
        return None

    try:
        return json.loads(value)
    except json.JSONDecodeError:
        return value


async def cache_set(key: str, value: Any, ttl: int = 3600) -> None:
    cached_value = json.dumps(value) if not isinstance(value, str) else value
    await get_redis().set(key, cached_value, ex=ttl)
