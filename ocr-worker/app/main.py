"""Entry point for the document OCR worker process."""
import logging
import signal
import sys

from app import config as cfg
from app import consumer


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )
    logging.getLogger(__name__).info(
        "Starting OCR worker (queue=%s, engine=%s, doc_service=%s)",
        cfg.OCR_QUEUE,
        cfg.OCR_ENGINE,
        cfg.DOCUMENT_SERVICE_URL,
    )
    signal.signal(signal.SIGTERM, lambda *_args: sys.exit(0))
    try:
        consumer.run_forever()
    except (KeyboardInterrupt, SystemExit):
        logging.getLogger(__name__).info("OCR worker stopped")


if __name__ == "__main__":
    main()
