import json

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.database import get_db
from app.tutor_core.exercise import validate_exercise_snapshot
from app.services.course_backup import CourseBackup, backup_summary, export_backup, restore_backup
from app.services.course_state import (
    COURSE_STATE_CONFLICT_DETAIL,
    COURSE_STATE_REVISION_REQUIRED_DETAIL,
    CourseStateConflictError,
    course_state_revision,
    decode_course_state,
    load_course_state,
    parse_course_state_revision,
)

router = APIRouter(prefix="/api/v1/course/backup", tags=["course"])
MAX_BACKUP_BYTES = 64 * 1024 * 1024


async def read_backup(request: Request) -> CourseBackup:
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_BACKUP_BYTES:
            raise HTTPException(413, "Резервная копия превышает 64 МБ.")
        data.extend(chunk)
    try:
        backup = CourseBackup.model_validate_json(bytes(data))
        for row in backup.tables["exercises"]:
            validate_exercise_snapshot(row["theory_snapshot"])
        return backup
    except (ValidationError, ValueError):
        raise HTTPException(422, "Неверный формат резервной копии, версия или связи записей.") from None


@router.get("", response_model=CourseBackup)
def download_backup(db: Session = Depends(get_db)) -> Response:
    backup = export_backup(db)
    # Match the readable UTF-8 file produced by the browser, not compact JSON.
    content = json.dumps(backup.model_dump(mode="json"), ensure_ascii=False, indent=2).encode("utf-8")
    if len(content) > MAX_BACKUP_BYTES:
        raise HTTPException(413, "Резервная копия превышает 64 МБ. Экспорт остановлен: такой файл нельзя восстановить.")
    return Response(content=content, media_type="application/json")


@router.post("/validate")
def validate_backup(backup: CourseBackup = Depends(read_backup)) -> dict:
    return backup_summary(backup)


@router.post("/restore")
def import_backup(
    backup: CourseBackup = Depends(read_backup),
    state_revision: str | None = Header(default=None, alias="X-Course-State-Revision"),
    db: Session = Depends(get_db),
) -> dict:
    if state_revision is None:
        raise HTTPException(status_code=428, detail=COURSE_STATE_REVISION_REQUIRED_DETAIL)
    try:
        expected_revision = parse_course_state_revision(state_revision)
        restore_backup(db, backup, expected_revision)
    except ValueError as error:
        raise HTTPException(status_code=400, detail="Некорректная revision прогресса.") from error
    except CourseStateConflictError as error:
        raise HTTPException(status_code=409, detail=COURSE_STATE_CONFLICT_DETAIL) from error
    stored = load_course_state(db)
    return {
        "restored": True,
        "revision": course_state_revision(stored),
        "state": decode_course_state(stored) if stored else None,
    }
