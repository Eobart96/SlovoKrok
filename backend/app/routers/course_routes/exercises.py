import json
import time
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.dependencies import get_tutor_provider
from app.services import learner_profile
from app.models import CourseExercise, CourseExerciseAttempt
from app.routers.course_routes.common import commit_course_change, invoke_tutor, course_level_for_slug
from app.schemas.course import (
    CourseExerciseAnswerRequest,
    CourseExerciseAttemptResponse,
    CourseExerciseGenerateRequest,
    CourseExerciseResponse,
)
from app.tutor_core.exercise_diversity import repeated_exercise
from app.tutor import (
    AIResponseError,
    AI_PROVIDER_TIMEOUT_DETAIL,
    TutorProvider,
    assess_exercise_offline,
    build_generated_exercise_context,
    build_tutor_context,
    decode_exercise_snapshot,
    encode_exercise_snapshot,
    parse_generated_exercise,
    parse_tutor_assessment,
    requested_exercise_interaction,
)


router = APIRouter()


def _exercise_response(exercise: CourseExercise, attempt: CourseExerciseAttempt | None) -> CourseExerciseResponse:
    _, interaction = decode_exercise_snapshot(exercise.theory_snapshot)
    pair_prompts = [pair.prompt for pair in interaction.pairs]
    pair_options = [pair.answer for pair in interaction.pairs]
    if len(pair_options) > 1:
        shift = exercise.id % (len(pair_options) - 1) + 1
        pair_options = pair_options[shift:] + pair_options[:shift]
    return CourseExerciseResponse(
        id=exercise.id,
        lesson_slug=exercise.lesson_slug,
        lesson_title=exercise.lesson_title,
        question=exercise.question,
        instruction=exercise.instruction,
        interaction_type=interaction.interaction_type,
        options=interaction.options,
        tokens=interaction.tokens,
        pair_prompts=pair_prompts,
        pair_options=pair_options,
        created_at=exercise.created_at,
        latest_attempt=CourseExerciseAttemptResponse.model_validate(attempt, from_attributes=True) if attempt else None,
    )


@router.get("/exercises", response_model=list[CourseExerciseResponse])
def list_exercises(lesson_slug: str | None = None, db: Session = Depends(get_db)) -> list[CourseExerciseResponse]:
    latest = select(CourseExerciseAttempt.exercise_id, func.max(CourseExerciseAttempt.id).label("attempt_id")).group_by(CourseExerciseAttempt.exercise_id).subquery()
    query = select(CourseExercise, CourseExerciseAttempt).outerjoin(latest, latest.c.exercise_id == CourseExercise.id).outerjoin(CourseExerciseAttempt, CourseExerciseAttempt.id == latest.c.attempt_id).order_by(CourseExercise.id.desc())
    if lesson_slug:
        query = query.where(CourseExercise.lesson_slug == lesson_slug)
    return [_exercise_response(item, attempt) for item, attempt in db.execute(query).all()]


@router.post("/exercises", response_model=CourseExerciseResponse)
def generate_exercise(request: CourseExerciseGenerateRequest, db: Session = Depends(get_db), provider: TutorProvider = Depends(get_tutor_provider)) -> CourseExerciseResponse:
    previous = [(question, instruction, decode_exercise_snapshot(snapshot)[1]) for question, instruction, snapshot in db.execute(
        select(CourseExercise.question, CourseExercise.instruction, CourseExercise.theory_snapshot)
        .where(CourseExercise.lesson_slug == request.lesson_slug).order_by(CourseExercise.id.desc())
    ).all()]
    # Older personalized examples can contain profile facts after consent was
    # revoked. Keep comparison local, and share saved history only with consent.
    share_history = learner_profile.read_profile().share_with_ai

    def generate():
        requested_interaction = requested_exercise_interaction(request.theory)
        rejected = []
        started = time.monotonic()
        for attempt_index in range(3):
            # Reserve a complete provider timeout within the existing browser
            # AI wait (310s); do not start a retry that can exceed that budget.
            settings = get_settings()
            call_budget = settings.tutor_timeout_seconds
            if settings.tutor_provider in {"openai", "polza"}:
                call_budget = 2 * call_budget + 5  # One SDK retry and backoff.
            if attempt_index and time.monotonic() - started + call_budget > 300:
                break
            history = [{"question": question[:600], "instruction": instruction[:300],
                        "accepted_answers": interaction.accepted_answers, "pairs": [pair.model_dump() for pair in interaction.pairs]}
                       for question, instruction, interaction in (rejected + (previous[:16] if share_history else []))]
            result = parse_generated_exercise(provider.respond(build_generated_exercise_context(
                lesson_title=request.lesson_title, theory=request.theory, level=course_level_for_slug(request.lesson_slug),
                previous_exercises=json.dumps(history, ensure_ascii=False), variation_index=len(previous) + attempt_index)))
            if time.monotonic() - started > 300:
                raise HTTPException(status_code=504, detail=AI_PROVIDER_TIMEOUT_DETAIL)
            if requested_interaction and result.interaction_type != requested_interaction:
                raise AIResponseError(f"Generator returned {result.interaction_type} instead of {requested_interaction}")
            if not repeated_exercise(result.question, result.instruction, result, previous):
                return result
            rejected.append((result.question, result.instruction, result))
        raise HTTPException(status_code=409, detail="Генератор повторяет сохранённые упражнения. Новый повтор не сохранён. Попробуйте другой формат или выберите другую тему.")

    generated = invoke_tutor(generate)
    exercise = CourseExercise(lesson_slug=request.lesson_slug, lesson_title=request.lesson_title, question=generated.question, instruction=generated.instruction, theory_snapshot=encode_exercise_snapshot(request.theory, generated))
    db.add(exercise)
    commit_course_change(db)
    db.refresh(exercise)
    attempt = db.scalar(select(CourseExerciseAttempt).where(CourseExerciseAttempt.exercise_id == exercise.id).order_by(CourseExerciseAttempt.id.desc()).limit(1))
    return _exercise_response(exercise, attempt)


@router.post("/exercises/{exercise_id}/answer", response_model=CourseExerciseAttemptResponse)
def answer_exercise(exercise_id: int, request: CourseExerciseAnswerRequest, db: Session = Depends(get_db), provider: TutorProvider = Depends(get_tutor_provider)) -> CourseExerciseAttemptResponse:
    exercise = db.get(CourseExercise, exercise_id)
    if exercise is None:
        raise HTTPException(status_code=404, detail="Module 1 exercise not found")
    theory, interaction = decode_exercise_snapshot(exercise.theory_snapshot)
    has_reference = bool(interaction.pairs) if interaction.interaction_type == "match" else bool(interaction.accepted_answers)
    if has_reference or request.assessment_mode == "offline":
        try:
            assessment = assess_exercise_offline(interaction=interaction, answer=request.answer)
        except ValueError as error:
            raise HTTPException(status_code=409, detail="Для этого старого упражнения нет сохранённого эталона. Переключитесь в онлайн-режим.") from error
    else:
        interaction_details = interaction.model_dump_json()
        prompt = f"""Проверь ответ на отдельное упражнение словацкого {course_level_for_slug(exercise.lesson_slug)}.\nТема: {exercise.lesson_title}\nТеория: {theory}\nЗадание: {exercise.question}\nИнструкция: {exercise.instruction}\nСкрытая структура интерактива с сохранённым эталоном: {interaction_details}\nОтвет ученика: {request.answer}\nСначала сравни с сохранённым эталоном, но допускай равноценную формулировку, если она правильна по теории.\nВерни только JSON: {{"is_correct":false,"score":0,"corrected_answer":"","explanation":"объяснение по-русски","next_exercise":"следующий короткий шаг","mistake_category":null,"new_words":[]}}"""
        assessment = invoke_tutor(lambda: parse_tutor_assessment(provider.respond(build_tutor_context(get_settings(), prompt, course_level=course_level_for_slug(exercise.lesson_slug)))))
    attempt = CourseExerciseAttempt(exercise_id=exercise.id, answer=request.answer, is_correct=assessment.is_correct, score=assessment.score, corrected_answer=assessment.corrected_answer, explanation=assessment.explanation, next_exercise=assessment.next_exercise)
    db.add(attempt)
    commit_course_change(db)
    db.refresh(attempt)
    return CourseExerciseAttemptResponse.model_validate(attempt, from_attributes=True)


class _DeleteAllExercisesRequest(BaseModel):
    confirmation: Literal["delete-all-exercises"]


@router.delete("/exercises")
def delete_all_exercises(request: _DeleteAllExercisesRequest, db: Session = Depends(get_db)) -> dict[str, int | bool]:
    exercise_count = db.query(CourseExercise).count()
    attempt_count = db.query(CourseExerciseAttempt).count()
    db.query(CourseExerciseAttempt).delete(synchronize_session=False)
    db.query(CourseExercise).delete(synchronize_session=False)
    commit_course_change(db)
    return {"deleted": True, "exercises_deleted": exercise_count, "attempts_deleted": attempt_count}


@router.delete("/exercises/{exercise_id}")
def delete_exercise(exercise_id: int, db: Session = Depends(get_db)) -> dict[str, bool]:
    exercise = db.get(CourseExercise, exercise_id)
    if exercise is None:
        raise HTTPException(status_code=404, detail="Module 1 exercise not found")
    db.query(CourseExerciseAttempt).filter(CourseExerciseAttempt.exercise_id == exercise.id).delete(synchronize_session=False)
    db.delete(exercise)
    commit_course_change(db)
    return {"deleted": True}
