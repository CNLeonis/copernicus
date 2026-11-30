from functools import lru_cache
from collections.abc import Iterator

from sqlalchemy import Connection, Engine, create_engine
from sqlalchemy.engine import make_url

from app.core.config import get_settings


@lru_cache
def get_engine() -> Engine:
    url = make_url(get_settings().database_url)
    if url.drivername in {"postgres", "postgresql"}:
        url = url.set(drivername="postgresql+psycopg")
    return create_engine(url, pool_pre_ping=True)


def get_connection() -> Iterator[Connection]:
    with get_engine().connect() as connection:
        yield connection
