import os


def _env_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


RABBITMQ_URL: str = os.getenv("RABBITMQ_URL", "amqp://guest:guest@rabbitmq:5672/")
OCR_QUEUE: str = os.getenv("OCR_QUEUE", "document-service.ocr.jobs")
DOCUMENT_SERVICE_URL: str = os.getenv("DOCUMENT_SERVICE_URL", "http://document-service:8085").rstrip("/")
INTERNAL_TOKEN: str = os.getenv("INTERNAL_TOKEN", "")
# Blank = do not consume file-service jobs.
FILE_SERVICE_URL: str = os.getenv("FILE_SERVICE_URL", "").rstrip("/")
OCR_ENGINE: str = os.getenv("OCR_ENGINE", "tesseract").strip().lower()
OCR_DPI: int = int(os.getenv("OCR_DPI", "300"))
OCR_MAX_PAGES: int = int(os.getenv("OCR_MAX_PAGES", "50"))
OCR_PREPROCESS: bool = _env_bool("OCR_PREPROCESS", True)
OCR_TESSERACT_LANG: str = os.getenv("OCR_TESSERACT_LANG", "vie+eng")
OCR_TESSERACT_PSM: int = int(os.getenv("OCR_TESSERACT_PSM", "6"))
OCR_SCAN_IMAGE_COVER: float = float(os.getenv("OCR_SCAN_IMAGE_COVER", "0.7"))
OCR_MIN_VISIBLE_CHARS: int = int(os.getenv("OCR_MIN_VISIBLE_CHARS", "25"))
OCR_RETRY_DELAY_S: float = float(os.getenv("OCR_RETRY_DELAY_S", "5"))
OCR_JOB_BACKOFF_S: float = float(os.getenv("OCR_JOB_BACKOFF_S", "15"))
PADDLE_VL_BASE_URL: str = os.getenv("PADDLE_VL_BASE_URL", "").rstrip("/")
PADDLE_VL_TIMEOUT_S: float = float(os.getenv("PADDLE_VL_TIMEOUT_S", "120"))
GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL: str = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip().removeprefix("gemini/")
GEMINI_TIMEOUT_S: float = float(os.getenv("GEMINI_TIMEOUT_S", "60"))
GEMINI_MAX_PICTURES: int = int(os.getenv("GEMINI_MAX_PICTURES", "10"))
GEMINI_MAX_DIM: int = int(os.getenv("GEMINI_MAX_DIM", "2048"))
