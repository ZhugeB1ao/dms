"""RabbitMQ consumer driving OCR callbacks against document-service and file-service."""
import functools
import json
import logging
import os
import re
import threading
import time
from urllib.parse import unquote

import httpx
import pika

from app import config as cfg
from app import extract, paddle_vl

logger = logging.getLogger(__name__)

FILE_OCR_QUEUE = "file-service.ocr.jobs"
# PyMuPDF is not thread-safe and the two queues run their jobs on separate threads.
_EXTRACT_LOCK = threading.Lock()


def _parse_filename(content_disposition: str | None) -> str:
    if not content_disposition:
        return ""
    match = re.search(
        r"filename\*\s*=\s*([^'\s;]+)'[^']*'([^;\r\n]+)",
        content_disposition,
        flags=re.I,
    )
    if match:
        charset = match.group(1) or "utf-8"
        encoded = match.group(2).strip().strip('"')
        return os.path.basename(unquote(encoded, encoding=charset))

    match = re.search(r'filename\s*=\s*"([^"]+)"', content_disposition, flags=re.I)
    if match:
        return os.path.basename(match.group(1))

    match = re.search(r"filename\s*=\s*([^;\s]+)", content_disposition, flags=re.I)
    if match:
        return os.path.basename(match.group(1).strip('"'))

    return ""


def _build_headers() -> dict[str, str]:
    if cfg.INTERNAL_TOKEN:
        return {"X-Internal-Token": cfg.INTERNAL_TOKEN}
    return {}


def _status_payload(status: str, queued_at: str | None = None, **extra: str) -> dict[str, str]:
    payload: dict[str, str] = {"status": status}
    payload.update(extra)
    if queued_at is not None:
        payload["queuedAt"] = queued_at
    return payload


def process(attachment_id: int | str, queued_at: str | None = None) -> None:
    """Execute one OCR job lifecycle against document-service internal endpoints."""
    base_url = cfg.DOCUMENT_SERVICE_URL.rstrip("/")
    ocr_url = f"{base_url}/internal/attachments/{attachment_id}/ocr"
    content_url = f"{base_url}/internal/attachments/{attachment_id}/content"
    headers = _build_headers()

    processing_resp = httpx.put(
        ocr_url,
        headers=headers,
        json=_status_payload("PROCESSING", queued_at=queued_at),
        timeout=30.0,
    )
    if processing_resp.status_code in (404, 409):
        logger.info("Skipping attachment %s: PROCESSING returned HTTP %s", attachment_id, processing_resp.status_code)
        return
    if processing_resp.status_code >= 300:
        raise RuntimeError(
            f"PROCESSING update for attachment {attachment_id} returned HTTP {processing_resp.status_code}"
        )

    content_resp = httpx.get(content_url, headers=headers, timeout=60.0)
    if content_resp.status_code in (404, 409):
        logger.info("Skipping attachment %s: content GET returned HTTP %s", attachment_id, content_resp.status_code)
        return
    if content_resp.status_code >= 300:
        raise RuntimeError(
            f"Content download for attachment {attachment_id} returned HTTP {content_resp.status_code}"
        )

    filename = _parse_filename(content_resp.headers.get("Content-Disposition"))
    content_type = content_resp.headers.get("Content-Type", "")

    try:
        with _EXTRACT_LOCK:
            result = extract.extract(content_resp.content, filename, content_type=content_type)
    except (extract.UnsupportedFormat, extract.UnreadableFile, paddle_vl.BadDocument) as exc:
        logger.warning("Permanent OCR error for attachment %s: %s", attachment_id, exc)
        fail_resp = httpx.put(
            ocr_url,
            headers=headers,
            json=_status_payload("FAILED", queued_at=queued_at, ocrError=str(exc)[:1000]),
            timeout=30.0,
        )
        if fail_resp.status_code not in (404, 409) and fail_resp.status_code >= 300:
            raise RuntimeError(
                f"FAILED update for attachment {attachment_id} returned HTTP {fail_resp.status_code}"
            )
        return

    # Pictures go first: once DONE is stored the job no longer accepts them.
    for number, picture in enumerate(result.pictures, start=1):
        resp = httpx.put(
            f"{base_url}/internal/attachments/{attachment_id}/images/{number}",
            headers={**headers, "Content-Type": "image/png"},
            params={"page": picture.page},
            content=picture.png,
            timeout=60.0,
        )
        if resp.status_code >= 500:
            raise RuntimeError(f"Picture upload for attachment {attachment_id} returned HTTP {resp.status_code}")
        if resp.status_code >= 300:  # the text is still worth saving
            logger.warning("Pictures of attachment %s not saved: HTTP %s", attachment_id, resp.status_code)
            break

    done_resp = httpx.put(
        ocr_url,
        headers=headers,
        json=_status_payload("DONE", queued_at=queued_at, ocrText=result.text),
        timeout=30.0,
    )
    if done_resp.status_code in (404, 409):
        logger.info("Attachment %s disappeared/conflicted before DONE commit (HTTP %s)", attachment_id, done_resp.status_code)
        return
    if done_resp.status_code >= 300:
        raise RuntimeError(
            f"DONE update for attachment {attachment_id} returned HTTP {done_resp.status_code}"
        )


def process_file(document_id: int | str, queued_at: str | None = None) -> None:
    """One OCR job for file-service: PROCESSING -> download -> COMPLETED or FAILED (queued_at is unused)."""
    status_url = f"{cfg.FILE_SERVICE_URL}/internal/documents/{document_id}/ocr"
    headers = _build_headers()

    def report(status: str, **extra: str) -> bool:
        resp = httpx.put(status_url, headers=headers, json={"status": status, **extra}, timeout=60.0)
        if resp.status_code in (404, 409):  # deleted, or already finished by an earlier delivery
            logger.info("Skipping file %s: %s returned HTTP %s", document_id, status, resp.status_code)
            return False
        if resp.status_code >= 300:
            raise RuntimeError(f"{status} update for file {document_id} returned HTTP {resp.status_code}")
        return True

    if not report("PROCESSING"):
        return

    content_resp = httpx.get(
        f"{cfg.FILE_SERVICE_URL}/api/files/download/{document_id}", headers=headers, timeout=600.0
    )
    # file-service answers 404 for storage outages too, so retry; a really deleted file is skipped next time.
    if content_resp.status_code >= 300:
        raise RuntimeError(f"Download of file {document_id} returned HTTP {content_resp.status_code}")

    try:
        with _EXTRACT_LOCK:
            result = extract.extract_file(
                content_resp.content,
                _parse_filename(content_resp.headers.get("Content-Disposition")),
                content_type=content_resp.headers.get("Content-Type", ""),
            )
    except (extract.UnsupportedFormat, extract.UnreadableFile, paddle_vl.BadDocument) as exc:
        logger.warning("Permanent OCR error for file %s: %s", document_id, exc)
        report("FAILED", error=str(exc)[:1000])
        return

    report("COMPLETED", text=result.text)


def _safe_ack(ch, delivery_tag: int) -> None:
    if getattr(ch, "is_open", True):
        ch.basic_ack(delivery_tag)


def _safe_nack(ch, delivery_tag: int) -> None:
    if getattr(ch, "is_open", True):
        # reject, not nack: a quorum queue counts only rejections against its delivery limit (nack loops forever)
        ch.basic_reject(delivery_tag, requeue=True)


def _dispatch_callback(conn, callback) -> None:
    try:
        conn.add_callback_threadsafe(callback)
    except Exception as exc:
        logger.warning("Could not schedule RabbitMQ ack/nack: %s", exc)


def _work(conn, ch, delivery_tag: int, body: bytes, id_key: str = "attachmentId", handler=None) -> None:
    try:
        payload = json.loads(body.decode("utf-8"))
        if not isinstance(payload, dict) or payload.get(id_key) is None:
            raise ValueError(f"Missing {id_key} in OCR job message")
        job_id = payload[id_key]
        queued_at = payload.get("queuedAt")
    except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as exc:
        logger.warning("Discarding malformed OCR job payload (tag=%s): %s", delivery_tag, exc)
        _dispatch_callback(conn, functools.partial(_safe_ack, ch, delivery_tag))
        return

    try:
        (handler or process)(job_id, queued_at=queued_at)
    except Exception:
        logger.exception("Transient OCR failure for %s %s; backing off %ss", id_key, job_id, cfg.OCR_JOB_BACKOFF_S)
        if cfg.OCR_JOB_BACKOFF_S > 0:
            time.sleep(cfg.OCR_JOB_BACKOFF_S)
        _dispatch_callback(conn, functools.partial(_safe_nack, ch, delivery_tag))
        return

    _dispatch_callback(conn, functools.partial(_safe_ack, ch, delivery_tag))


def run_forever(queue: str | None = None, id_key: str = "attachmentId", handler=None) -> None:
    """Consume OCR jobs continuously from RabbitMQ with reconnect backoff."""
    queue = queue or cfg.OCR_QUEUE
    missing_queue_logged = False
    while True:
        connection = None
        try:
            params = pika.URLParameters(cfg.RABBITMQ_URL)
            params.heartbeat = 60
            connection = pika.BlockingConnection(params)
            channel = connection.channel()
            channel.queue_declare(queue=queue, passive=True)
            channel.basic_qos(prefetch_count=1)

            def _on_message(ch, method, _properties, body: bytes) -> None:
                thread = threading.Thread(
                    target=_work,
                    args=(connection, ch, method.delivery_tag, body, id_key, handler),
                    daemon=True,
                )
                thread.start()

            channel.basic_consume(queue=queue, on_message_callback=_on_message, auto_ack=False)
            missing_queue_logged = False
            logger.info("Listening for OCR jobs on queue %s", queue)
            channel.start_consuming()
        except KeyboardInterrupt:
            raise
        except pika.exceptions.ChannelClosedByBroker as exc:
            # The queue is declared by its producer; file-service is optional and may not be running.
            delay = max(cfg.OCR_RETRY_DELAY_S, 30)
            log = logger.debug if missing_queue_logged else logger.info
            log("Queue %s is not available (%s); retrying in %ss", queue, exc.reply_text, delay)
            missing_queue_logged = True
            time.sleep(delay)
        except Exception:
            logger.exception("RabbitMQ consumer error; retrying in %ss", cfg.OCR_RETRY_DELAY_S)
            time.sleep(cfg.OCR_RETRY_DELAY_S)
        finally:
            if connection is not None and connection.is_open:
                try:
                    connection.close()
                except Exception:
                    pass
