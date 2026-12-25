"""Pre-bid queries: the questions a bidder sends the buyer about unclear clauses before the pre-bid
meeting, each with its clause, page, status (draft, sent, answered, dropped) and the buyer's reply.
Kept on the tender row, so the existing row-level security (including the consultant's shared-tender
policy) already covers them.

Revision ID: 0004
"""
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE tenders ADD COLUMN prebid_queries jsonb NOT NULL DEFAULT '[]'::jsonb")


def downgrade() -> None:
    op.execute("ALTER TABLE tenders DROP COLUMN prebid_queries")
