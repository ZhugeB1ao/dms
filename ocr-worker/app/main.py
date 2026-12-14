"""Entry point for the document OCR worker process."""
import logging
import signal
import sys
import threading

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
    if cfg.FILE_SERVICE_URL:
        threading.Thread(
            target=consumer.run_forever,
            args=(consumer.FILE_OCR_QUEUE, "documentId", consumer.process_file),
            daemon=True,
        ).start()
    try:
        consumer.run_forever()
    except (KeyboardInterrupt, SystemExit):
        logging.getLogger(__name__).info("OCR worker stopped")


if __name__ == "__main__":
    main()
