"""Idempotently seed the bundled A1 task pack into the release database."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import engine
from app.models import CourseExercise, CourseHomework, CourseReading
from app.schemas.course import CourseMaterialCollection


logger = logging.getLogger(__name__)

EXERCISE_FIELDS = ("lesson_slug", "lesson_title", "question", "instruction", "theory_snapshot", "created_at")
READING_FIELDS = ("lesson_slug", "lesson_title", "title", "text", "instruction", "reference_answer", "created_at")
HOMEWORK_FIELDS = ("lesson_slug", "lesson_title", "title", "description", "focus_category", "theory_snapshot", "reference_answer", "created_at")


def _insert_missing(db: Session, model: Any, rows: list[Any], fields: tuple[str, ...]) -> int:
    key_fields = tuple(field for field in fields if field != "created_at")
    existing = {
        tuple(getattr(item, field) for field in key_fields)
        for item in db.scalars(select(model)).all()
    }
    imported = 0
    for row in rows:
        values = row.model_dump()
        key = tuple(values[field] for field in key_fields)
        if key in existing:
            continue
        db.add(model(**values))
        existing.add(key)
        imported += 1
    return imported


def a1_pack_path() -> Path:
    return get_settings().project_root / "frontend" / "public" / "task-packs" / "slovokrok-a1-basic-v1.json"


def seed_a1_materials(database_engine: Engine | None = None) -> dict[str, int | str]:
    path = a1_pack_path()
    if not path.is_file():
        logger.warning("A1 task pack not found: %s", path)
        return {"status": "missing"}

    collection = CourseMaterialCollection.model_validate_json(path.read_bytes())
    active_engine = database_engine if database_engine is not None else engine
    with Session(active_engine) as db:
        exercise_count = db.scalar(select(func.count()).select_from(CourseExercise)) or 0
        reading_count = db.scalar(select(func.count()).select_from(CourseReading)) or 0
        homework_count = db.scalar(select(func.count()).select_from(CourseHomework)) or 0
        if exercise_count and reading_count and homework_count:
            logger.info("A1 materials already present; skipping seed")
            return {"status": "already_seeded", "exercises": 0, "readings": 0, "homework": 0}

        exercises = _insert_missing(db, CourseExercise, collection.exercises, EXERCISE_FIELDS)
        readings = _insert_missing(db, CourseReading, collection.readings, READING_FIELDS)
        homework = _insert_missing(db, CourseHomework, collection.homework, HOMEWORK_FIELDS)
        db.commit()

    logger.info("Seeded A1 materials: exercises=%s readings=%s homework=%s", exercises, readings, homework)
    return {"status": "seeded", "exercises": exercises, "readings": readings, "homework": homework}
