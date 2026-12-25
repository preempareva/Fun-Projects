"""Shared market information besides prices: news, NSE announcements, insider trades, bulk and block deals,
reported quarterly results and price bands. Public data, so no row-level security (like price_bars).

market_items holds one row per item, de-duplicated by `key`. market_fetches records every refresh attempt
(append only for the app role), so a screen can say when data was fetched and why a refresh failed.

Revision ID: 0002
"""
from alembic import context, op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    app_role = context.get_x_argument(as_dictionary=True).get("app_role", "marketlens_app")
    op.execute(f"""
    CREATE TABLE market_items (
      id bigserial PRIMARY KEY,
      kind varchar(20) NOT NULL,          -- news | announcement | insider | deal | results | band
      symbol varchar(20) NOT NULL,
      key varchar(80) NOT NULL UNIQUE,
      published_at timestamptz,
      title text NOT NULL DEFAULT '',
      tag varchar(40) NOT NULL DEFAULT '',
      url text NOT NULL DEFAULT '',
      source text NOT NULL DEFAULT '',
      data jsonb NOT NULL DEFAULT '{{}}'::jsonb,
      fetched_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX ix_market_items_symbol ON market_items(symbol, kind, published_at DESC);

    CREATE TABLE market_fetches (
      id bigserial PRIMARY KEY,
      kind varchar(20) NOT NULL,
      symbol varchar(20) NOT NULL DEFAULT '',
      provider varchar(20) NOT NULL,
      ok boolean NOT NULL,
      items integer NOT NULL DEFAULT 0,
      message text NOT NULL DEFAULT '',
      fetched_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX ix_market_fetches ON market_fetches(kind, symbol, fetched_at DESC);

    GRANT SELECT, INSERT, UPDATE, DELETE ON market_items TO {app_role};
    GRANT SELECT, INSERT ON market_fetches TO {app_role};
    GRANT USAGE, SELECT ON SEQUENCE market_items_id_seq, market_fetches_id_seq TO {app_role};
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS market_fetches, market_items")
