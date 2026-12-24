"""Record when a shipment was accepted (starts the MSME 45-day payment clock) and the ordered quantity
on a contract (for "% delivered"). Both nullable: older rows simply have no value.

Revision ID: 0002
"""
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE deliveries ADD COLUMN accepted_on date")
    op.execute("ALTER TABLE contracts ADD COLUMN po_qty numeric(14, 3)")


def downgrade() -> None:
    op.execute("ALTER TABLE deliveries DROP COLUMN accepted_on")
    op.execute("ALTER TABLE contracts DROP COLUMN po_qty")
