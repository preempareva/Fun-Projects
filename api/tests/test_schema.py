"""The migration and the ORM models describe the same tables."""
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import create_engine

from opspilot.config import settings
from opspilot.db import Base
from opspilot import models  # noqa: F401  (registers the tables)


def test_models_match_migration():
    eng = create_engine(settings().migration_database_url)
    with eng.connect() as c:
        diff = compare_metadata(MigrationContext.configure(c, opts={"compare_type": True}), Base.metadata)
    # indexes and server defaults written by hand in SQL are not modelled; tables and columns must match
    serious = [d for d in diff if (d[0] if isinstance(d, tuple) else d[0][0]) in ("add_table", "remove_table", "add_column", "remove_column", "modify_type", "modify_nullable")]
    assert serious == [], serious
