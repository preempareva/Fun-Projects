"""The market watcher: a forward test of a small model that never trades.

watch_predictions holds one row per (day, stock, question, model). It is written after the close and graded
later, once the day it was about has closed. Rows are never deleted, so the track record cannot be tidied up.
watch_runs keeps one summary per trading day: what was fetched, the movers, the headlines and the scorecard.
Public market data only, so no row-level security (like price_bars).

Revision ID: 0003
"""
from alembic import context, op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    app_role = context.get_x_argument(as_dictionary=True).get("app_role", "marketlens_app")
    op.execute(f"""
    CREATE TABLE watch_predictions (
      id bigserial PRIMARY KEY,
      made_on date NOT NULL,              -- the close the prediction was made from
      symbol varchar(20) NOT NULL,
      target varchar(10) NOT NULL,        -- up1 | up5 | big5
      model varchar(40) NOT NULL,
      prob double precision NOT NULL,     -- the model's probability that the answer is yes
      close double precision NOT NULL,
      due_on date NOT NULL,               -- the trading day that settles it
      ret_pct double precision,           -- close on due_on against close on made_on
      event boolean,                      -- what happened: up (up1, up5) or a close 5%+ higher (big5)
      resolved_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (made_on, symbol, target, model)
    );
    CREATE INDEX ix_watch_pred_open ON watch_predictions(due_on) WHERE event IS NULL;
    CREATE INDEX ix_watch_pred_made ON watch_predictions(made_on, target);

    CREATE TABLE watch_runs (
      id bigserial PRIMARY KEY,
      run_on date NOT NULL UNIQUE,        -- the trading day whose close was used
      started_at timestamptz NOT NULL DEFAULT now(),
      finished_at timestamptz,
      ok boolean NOT NULL DEFAULT false,
      summary jsonb NOT NULL DEFAULT '{{}}'::jsonb
    );

    -- predictions are inserted, then graded once; never deleted
    GRANT SELECT, INSERT ON watch_predictions TO {app_role};
    GRANT UPDATE (ret_pct, event, resolved_at) ON watch_predictions TO {app_role};
    GRANT SELECT, INSERT, UPDATE ON watch_runs TO {app_role};
    GRANT USAGE, SELECT ON SEQUENCE watch_predictions_id_seq, watch_runs_id_seq TO {app_role};
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS watch_runs, watch_predictions")
