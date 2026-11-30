"""Connection URL tests use fictional credentials only."""

from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from app import database


@pytest.mark.parametrize("scheme", ["postgres", "postgresql", "postgresql+psycopg"])
def test_hosted_database_url_uses_installed_driver_and_preserves_credentials(monkeypatch, scheme):
    settings = SimpleNamespace(
        database_url=f"{scheme}://test:fictional%40password@db.example.org:5432/demo?sslmode=require"
    )
    create_engine = Mock()
    monkeypatch.setattr(database, "get_settings", lambda: settings)
    monkeypatch.setattr(database, "create_engine", create_engine)
    database.get_engine.cache_clear()
    try:
        database.get_engine()
        url = create_engine.call_args.args[0]
        assert url.drivername == "postgresql+psycopg"
        assert url.username == "test"
        assert url.password == "fictional@password"
        assert url.host == "db.example.org"
        assert url.port == 5432
        assert url.database == "demo"
        assert url.query == {"sslmode": "require"}
        assert create_engine.call_args.kwargs == {"pool_pre_ping": True}
    finally:
        database.get_engine.cache_clear()
