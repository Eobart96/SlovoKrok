from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_settings
from app.routers.course import router as course_router
from app.routers.backup import router as backup_router
from app.routers.system import router as system_router
from app.routers.reports import router as reports_router
from app.routers.profile import router as profile_router
from app.services.seed_content import seed_a1_materials
from app.services.startup import initialize_application


logger = logging.getLogger(__name__)
SERVER_BLOCKED_PREFIXES = ("/api/v1/tutor", "/api/v1/course/materials")


@asynccontextmanager
async def lifespan(_: FastAPI):
    initialize_application()
    settings = get_settings()
    if settings.app_mode == "server":
        try:
            seed_a1_materials()
        except Exception:
            logger.exception("A1 material seeding failed; the course can still start without bundled tasks")
    yield


app = FastAPI(title=get_settings().app_name, lifespan=lifespan)


@app.middleware("http")
async def block_server_admin_routes(request: Request, call_next):
    if get_settings().app_mode == "server" and request.url.path.startswith(SERVER_BLOCKED_PREFIXES):
        return JSONResponse({"detail": "Not found"}, status_code=404)
    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:3000", "http://localhost:3000"],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(course_router)
app.include_router(backup_router)
app.include_router(system_router)
app.include_router(reports_router)
app.include_router(profile_router)
