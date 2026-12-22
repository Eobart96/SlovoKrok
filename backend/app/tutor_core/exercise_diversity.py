"""Conservative duplicate checks; saved exercises and attempts are never changed."""

from difflib import SequenceMatcher
import re
import unicodedata

from app.tutor_core.exercise import ExerciseInteraction


def normalize(value: str) -> str:
    return " ".join(re.findall(r"\w+", unicodedata.normalize("NFKC", value).casefold()))


def repeated_exercise(question: str, instruction: str, interaction: ExerciseInteraction,
                      previous: list[tuple[str, str, ExerciseInteraction]]) -> bool:
    answers = {normalize(answer) for answer in interaction.accepted_answers}
    pairs = {(normalize(pair.prompt), normalize(pair.answer)) for pair in interaction.pairs}
    for old_question, old_instruction, old in previous:
        old_answers = {normalize(answer) for answer in old.accepted_answers}
        common = answers & old_answers - {""}
        # A complete answer repeated in another format still trains the same phrase.
        if any(len(answer.split()) >= 2 for answer in common):
            return True
        if pairs and pairs == {(normalize(pair.prompt), normalize(pair.answer)) for pair in old.pairs}:
            return True
        if common:
            # Shared Russian instructions must not outweigh a new Slovak context.
            prompt = normalize(question).split()
            old_prompt = normalize(old_question).split()
            if SequenceMatcher(None, prompt, old_prompt, autojunk=False).ratio() >= 0.85:
                return True
        # Legacy exercises may not have reference answers. Compare visible input
        # as well, but allow a generic instruction with genuinely different words.
        if (normalize(question), normalize(instruction)) == (normalize(old_question), normalize(old_instruction)):
            if (interaction.interaction_type == old.interaction_type
                    and sorted(map(normalize, interaction.options)) == sorted(map(normalize, old.options))
                    and sorted(map(normalize, interaction.tokens)) == sorted(map(normalize, old.tokens))
                    and pairs == {(normalize(pair.prompt), normalize(pair.answer)) for pair in old.pairs}):
                return True
    return False
