import os
from typing import List, Optional
from fastapi import APIRouter, Query, Response
from pydantic import BaseModel, Field

router = APIRouter(prefix="/app", tags=["app"])


class AppVersionInfo(BaseModel):
    status: str = "success"
    latest_version: str = Field(..., description="Latest available semantic version (e.g. 1.1.0)")
    latest_build: int = Field(..., description="Latest available build number / versionCode")
    min_supported_version: str = Field(..., description="Minimum supported version. Versions below this require mandatory update.")
    min_supported_build: int = Field(..., description="Minimum supported build number")
    force_update: bool = Field(False, description="Global flag to force all clients to update immediately")
    download_url: str = Field(..., description="URL to download the latest APK or update package")
    sha256: Optional[str] = Field(None, description="Optional SHA-256 package checksum for security verification")
    title: str = Field("New Update Available", description="Update modal headline")
    release_notes: List[str] = Field(default_factory=list, description="Changelog bullet points")
    file_size: Optional[str] = Field(None, description="Display file size of the update")
    published_at: Optional[str] = Field(None, description="ISO timestamp of release")


DEFAULT_RELEASE_NOTES = [
    "Smart Sticky navigation bar for quick category switching",
    "Dedicated hubs for Series, K-Drama, Anime, Pinoy, C-Drama & more",
    "Instant pop-up free streaming playback",
    "Performance optimizations & smoother catalog scrolling",
]


@router.get("/version", response_model=AppVersionInfo)
def get_app_version(
    response: Response,
    current_version: Optional[str] = Query(None, description="Current client version"),
    build: Optional[int] = Query(None, description="Current client build number"),
    platform: Optional[str] = Query("android", description="Client platform (android/ios/web)"),
):
    """
    Returns the latest version metadata for in-app version detection,
    automatic update checking, and mandatory force update enforcement.
    
    Includes edge/CDN Cache-Control headers for high scalability, speed, and low latency.
    """
    # High-performance HTTP caching: Edge/CDN caches for 5 minutes, stale-while-revalidate for 10 minutes
    response.headers["Cache-Control"] = "public, max-age=300, stale-while-revalidate=600"

    latest_ver = os.getenv("VYBE_LATEST_VERSION", "1.1.0")
    latest_build_num = int(os.getenv("VYBE_LATEST_BUILD", "2"))
    min_ver = os.getenv("VYBE_MIN_SUPPORTED_VERSION", "1.0.0")
    min_build_num = int(os.getenv("VYBE_MIN_SUPPORTED_BUILD", "1"))
    force_update_flag = os.getenv("VYBE_FORCE_UPDATE", "false").lower() in ("true", "1", "yes")
    download_link = os.getenv("VYBE_APK_DOWNLOAD_URL", "/Vybe.apk")
    sha256_hash = os.getenv("VYBE_APK_SHA256", None)

    return AppVersionInfo(
        status="success",
        latest_version=latest_ver,
        latest_build=latest_build_num,
        min_supported_version=min_ver,
        min_supported_build=min_build_num,
        force_update=force_update_flag,
        download_url=download_link,
        sha256=sha256_hash,
        title=f"Vybe {latest_ver} Available",
        release_notes=DEFAULT_RELEASE_NOTES,
        file_size="1.8 MB",
        published_at="2026-12-01T00:00:00Z",
    )
