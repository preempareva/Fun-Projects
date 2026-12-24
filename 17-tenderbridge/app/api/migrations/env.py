from alembic import context
from sqlalchemy import create_engine

from tenderbridge.config import settings
from tenderbridge import models  # noqa: F401  (registers tables on Base.metadata)
from tenderbridge.db import Base

target_metadata = Base.metadata


def run() -> None:
    url = context.get_x_argument(as_dictionary=True).get("url") or settings().migration_database_url
    engine = create_engine(url)
    with engine.connect() as conn:
        context.configure(connection=conn, target_metadata=target_metadata)
        with context.begin_transaction():
            context.run_migrations()
    engine.dispose()


run()
