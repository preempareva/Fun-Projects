"""Undo without deleting: a tender can be archived (voided) with a reason, and a payment entered by
mistake is cancelled by a reversal row that points at it. payments stays append-only.

Revision ID: 0005
"""
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    ALTER TABLE tenders ADD COLUMN archived jsonb;
    ALTER TABLE payments ADD COLUMN reverses_id bigint REFERENCES payments(id);
    CREATE UNIQUE INDEX ux_payments_reverses ON payments(reverses_id) WHERE reverses_id IS NOT NULL;
    """)


def downgrade() -> None:
    op.execute("""
    DROP INDEX IF EXISTS ux_payments_reverses;
    ALTER TABLE payments DROP COLUMN reverses_id;
    ALTER TABLE tenders DROP COLUMN archived;
    """)
