from sqlalchemy import Column, Date, ForeignKey, Index, String
from sqlalchemy.dialects.postgresql import JSONB, UUID

from app.core.database import Base


class DesktopPet(Base):
    __tablename__ = "desktop_pets"

    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    state = Column(JSONB, nullable=False)


class DesktopPetAction(Base):
    __tablename__ = "desktop_pet_actions"

    user_id = Column(UUID(as_uuid=True), ForeignKey("desktop_pets.user_id", ondelete="CASCADE"), primary_key=True)
    request_id = Column(UUID(as_uuid=True), primary_key=True)
    action = Column(String(32), nullable=False)
    value = Column(String(64), nullable=False)
    event = Column(String(48), nullable=False)


class DesktopPetDrop(Base):
    __tablename__ = "desktop_pet_drops"
    __table_args__ = (Index("ix_desktop_pet_drops_daily", "user_id", "source", "day"),)

    user_id = Column(UUID(as_uuid=True), ForeignKey("desktop_pets.user_id", ondelete="CASCADE"), primary_key=True)
    source = Column(String(20), primary_key=True)
    event_key = Column(String(73), primary_key=True)
    day = Column(Date, nullable=False)
    item = Column(String(16), nullable=True)
