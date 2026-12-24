"""Research round: invoices name the shipments they bill (instead of the app guessing), EMD and
performance-guarantee returns are recorded, and the RBI bank rate used for the MSME interest estimate
is a company setting. Older invoices keep an empty list and fall back to the old inference, marked as such.

Revision ID: 0003
"""
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE invoices ADD COLUMN delivery_ids jsonb NOT NULL DEFAULT '[]'::jsonb")
    op.execute("ALTER TABLE tenders ADD COLUMN emd_refund jsonb")
    op.execute("ALTER TABLE contracts ADD COLUMN pbg_return jsonb")
    op.execute("ALTER TABLE companies ADD COLUMN bank_rate_pct numeric(5, 2) NOT NULL DEFAULT 5.50")


def downgrade() -> None:
    op.execute("ALTER TABLE invoices DROP COLUMN delivery_ids")
    op.execute("ALTER TABLE tenders DROP COLUMN emd_refund")
    op.execute("ALTER TABLE contracts DROP COLUMN pbg_return")
    op.execute("ALTER TABLE companies DROP COLUMN bank_rate_pct")
