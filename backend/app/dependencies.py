from app.tutor_core.contracts import TutorContext, TutorProvider, TutorProviderError


class OfflineTutorProvider:
    def respond(self, context: TutorContext) -> str:
        raise TutorProviderError("Online tutoring is unavailable in the A1 edition")


def get_tutor_provider() -> TutorProvider:
    return OfflineTutorProvider()
