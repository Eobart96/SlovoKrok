import json
from datetime import datetime, timezone
from email.message import Message
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    CourseExercise,
    CourseExerciseAttempt,
    CourseHomework,
    CourseHomeworkAttempt,
    CourseReading,
    CourseReadingAttempt,
)
from app.routers.course_routes.common import commit_course_change
from app.tutor_core.exercise import validate_exercise_snapshot
from app.schemas.course import (
    MAX_MATERIAL_ITEMS,
    CourseMaterialCollection,
    CourseMaterialExerciseItem,
    CourseMaterialHomeworkItem,
    CourseMaterialImportBucket,
    CourseMaterialImportResponse,
    CourseMaterialReadingItem,
    CourseTasksDeleteRequest,
    CourseTasksDeleteResponse,
)


router = APIRouter()
MAX_MATERIAL_BYTES = 10 * 1024 * 1024


def _values(item: Any, fields: tuple[str, ...]) -> dict[str, Any]:
    return {field: getattr(item, field) for field in fields}


EXERCISE_FIELDS = ("lesson_slug", "lesson_title", "question", "instruction", "theory_snapshot", "created_at")
READING_FIELDS = ("lesson_slug", "lesson_title", "title", "text", "instruction", "reference_answer", "created_at")
HOMEWORK_FIELDS = ("lesson_slug", "lesson_title", "title", "description", "focus_category", "theory_snapshot", "reference_answer", "created_at")


def _export_rows(db: Session, model: Any, schema: Any, fields: tuple[str, ...]) -> list[Any]:
    rows = db.scalars(select(model).order_by(model.id).limit(MAX_MATERIAL_ITEMS + 1)).all()
    if len(rows) > MAX_MATERIAL_ITEMS:
        raise HTTPException(413, "Файл заданий поддерживает не более 20 000 элементов каждого вида. Экспорт остановлен без обрезки данных.")
    return [schema.model_validate(_values(item, fields)) for item in rows]


@router.get("/materials/export", response_model=CourseMaterialCollection)
def export_materials(db: Session = Depends(get_db)) -> Response:
    collection = CourseMaterialCollection(
        format="slovokrok-course-materials",
        version=1,
        exported_at=datetime.now(timezone.utc),
        exercises=_export_rows(db, CourseExercise, CourseMaterialExerciseItem, EXERCISE_FIELDS),
        readings=_export_rows(db, CourseReading, CourseMaterialReadingItem, READING_FIELDS),
        homework=_export_rows(db, CourseHomework, CourseMaterialHomeworkItem, HOMEWORK_FIELDS),
    )
    # Count the readable file, not only its smaller compact HTTP representation.
    content = bytearray()
    encoder = json.JSONEncoder(ensure_ascii=False, indent=2)
    for part in encoder.iterencode(collection.model_dump(mode="json")):
        chunk = part.encode("utf-8")
        if len(content) + len(chunk) > MAX_MATERIAL_BYTES:
            raise HTTPException(413, "Файл заданий превышает 10 МБ. Экспорт остановлен без обрезки данных.")
        content.extend(chunk)
    return Response(content=bytes(content), media_type="application/json")


def _import_rows(db: Session, model: Any, fields: tuple[str, ...], rows: list[Any]) -> CourseMaterialImportBucket:
    key_fields = tuple(field for field in fields if field != "created_at")
    existing = {
        tuple(getattr(item, field) for field in key_fields)
        for item in db.scalars(select(model)).all()
    }
    imported = 0
    skipped = 0
    for row in rows:
        values = row.model_dump()
        key = tuple(values[field] for field in key_fields)
        if key in existing:
            skipped += 1
            continue
        db.add(model(**values))
        existing.add(key)
        imported += 1
    return CourseMaterialImportBucket(imported=imported, skipped=skipped, total=len(rows))


async def read_material_collection(request: Request) -> CourseMaterialCollection:
    content_type = request.headers.get("content-type")
    if content_type:
        message = Message()
        message["content-type"] = content_type
        if message.get_content_maintype() != "application" or not (
            message.get_content_subtype() == "json" or message.get_content_subtype().endswith("+json")
        ):
            raise HTTPException(415, "Для импорта заданий требуется Content-Type: application/json.")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_MATERIAL_BYTES:
            raise HTTPException(413, "Файл заданий превышает 10 МБ.")
        data.extend(chunk)
    try:
        return CourseMaterialCollection.model_validate_json(bytes(data))
    except (ValidationError, ValueError):
        raise HTTPException(422, "Неверный формат файла заданий или превышен предел 20 000 элементов каждого вида.") from None


@router.post(
    "/materials/import", response_model=CourseMaterialImportResponse,
    openapi_extra={"requestBody": {"required": True, "content": {
        "application/json": {"schema": {"$ref": "#/components/schemas/CourseMaterialCollection"}},
    }}},
)
def import_materials(collection: CourseMaterialCollection = Depends(read_material_collection), db: Session = Depends(get_db)) -> CourseMaterialImportResponse:
    try:
        for item in collection.exercises:
            validate_exercise_snapshot(item.theory_snapshot)
    except ValueError as error:
        raise HTTPException(status_code=422, detail="Повреждена структура импортируемого упражнения.") from error
    try:
        result = CourseMaterialImportResponse(
            exercises=_import_rows(db, CourseExercise, EXERCISE_FIELDS, collection.exercises),
            readings=_import_rows(db, CourseReading, READING_FIELDS, collection.readings),
            homework=_import_rows(db, CourseHomework, HOMEWORK_FIELDS, collection.homework),
        )
        commit_course_change(db)
        return result
    except Exception:
        db.rollback()
        raise


@router.delete("/materials", response_model=CourseTasksDeleteResponse)
def delete_all_course_tasks(request: CourseTasksDeleteRequest, db: Session = Depends(get_db)) -> CourseTasksDeleteResponse:
    counts = {
        "exercises_deleted": db.query(CourseExercise).count(),
        "exercise_attempts_deleted": db.query(CourseExerciseAttempt).count(),
        "readings_deleted": db.query(CourseReading).count(),
        "reading_attempts_deleted": db.query(CourseReadingAttempt).count(),
        "homework_deleted": db.query(CourseHomework).count(),
        "homework_attempts_deleted": db.query(CourseHomeworkAttempt).count(),
    }
    try:
        db.query(CourseExerciseAttempt).delete(synchronize_session=False)
        db.query(CourseReadingAttempt).delete(synchronize_session=False)
        db.query(CourseHomeworkAttempt).delete(synchronize_session=False)
        db.query(CourseExercise).delete(synchronize_session=False)
        db.query(CourseReading).delete(synchronize_session=False)
        db.query(CourseHomework).delete(synchronize_session=False)
        commit_course_change(db)
    except Exception:
        db.rollback()
        raise
    return CourseTasksDeleteResponse(deleted=True, **counts)
