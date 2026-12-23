"""users 에 "이메일 확인 필요" 표시 칸을 더한다 (#171). 기존 계정은 거짓(지금 로그인 방식 그대로)으로 둔다."""

import sqlalchemy as sa
from alembic import op

revision = "b9d4e1f7a3c6"
down_revision = "e6a3b9d2f4c1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 기본 거짓: 가입 화면으로 새로 만든 첫 관리자만 코드에서 참으로 시작한다
    op.add_column("users", sa.Column("must_verify_email", sa.Boolean(), server_default=sa.false(), nullable=False))


def downgrade() -> None:
    op.drop_column("users", "must_verify_email")
