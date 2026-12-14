"""RabbitMQ quorum-queue embed job consumers for document-service and file-service."""
import json
import logging
import threading
import time
from functools import partial
from typing import Optional

import httpx

from .. import config as cfg
from . import embed_service

log = logging.getLogger("uvicorn.error")

EMBED_EXCHANGE = "document-service.embed"
EMBED_QUEUE = "document-service.embed.jobs"
EMBED_ROUTING_KEY = "embed.jobs"
EMBED_DEAD_QUEUE = "document-service.embed.jobs.dead"

FILE_EMBED_EXCHANGE = "file-service.embed"
FILE_EMBED_QUEUE = "ai-service.embed.jobs"

MAX_RETRIES = 3
RETRY_DELAY = 5
# A failed job now dead-letters after the delivery limit, so space the tries out enough to outlive a service restart.
JOB_RETRY_DELAY = 30


def _fetch_embed_context(attachment_id: int) -> Optional[dict]:
    """Fetch attachment OCR text and ACL metadata from document-service."""
    url = f"{cfg.DOCUMENT_SERVICE_URL}/internal/attachments/{attachment_id}/embed-context"
    resp = httpx.get(url, timeout=30, headers={"X-Internal-Token": cfg.INTERNAL_TOKEN})
    if resp.status_code == 404:
        log.info("Attachment %d not found (404), skipping embed job.", attachment_id)
        return None
    resp.raise_for_status()
    return resp.json()


def _process_job(body: dict) -> None:
    """Process one embed job payload: {"attachmentId": 42, "documentId": 10, "action": "UPSERT"|"DELETE"}."""
    attachment_id = body.get("attachmentId")
    document_id = body.get("documentId")
    action = (body.get("action") or "UPSERT").upper()

    if action == "DELETE":
        if attachment_id is not None:
            embed_service.delete_attachment_vectors(int(attachment_id))
        elif document_id is not None:
            embed_service.delete_document_vectors(int(document_id))
        return

    if attachment_id is None:
        log.warning("UPSERT job missing attachmentId, skipping: %s", body)
        return

    ctx = _fetch_embed_context(int(attachment_id))
    if not ctx:
        return

    summary = (ctx.get("summary") or "").strip()
    ocr_text = (ctx.get("ocrText") or "").strip()
    full_text = "\n\n".join(part for part in (summary, ocr_text) if part)
    if not full_text:
        log.warning("Empty summary and ocrText for attachment %s, skipping.", attachment_id)
        return

    ctx_doc_id = ctx.get("documentId")
    ctx_att_id = ctx.get("attachmentId")
    embed_service.embed_attachment(
        document_id=int(ctx_doc_id if ctx_doc_id is not None else document_id),
        attachment_id=int(ctx_att_id if ctx_att_id is not None else attachment_id),
        file_name=ctx.get("fileName") or "",
        summary=summary,
        text=full_text,
        department_id=ctx.get("departmentId"),
        owner_id=ctx.get("ownerId"),
        assignee_ids=ctx.get("assigneeIds") or [],
        status=ctx.get("status") or "DRAFT",
        direction=ctx.get("direction") or "INTERNAL",
        approver_department_id=ctx.get("approverDepartmentId"),
        viewer_department_ids=ctx.get("viewerDepartmentIds") or [],
    )


def _process_file_job(body: dict) -> None:
    """One file-service job: {"documentId": 3, "source": "title", "action": "UPSERT"|"DELETE"|"PRUNE", "keepIds": [..]}."""
    action = (body.get("action") or "UPSERT").upper()

    if action == "PRUNE":
        if body.get("keepIds") is not None:  # a malformed job must not wipe every file
            embed_service.prune_file_vectors(body["keepIds"])
        return

    file_id = body.get("documentId")
    if file_id is None:
        log.warning("%s file job missing documentId, skipping.", action)
        return
    if action == "DELETE":
        embed_service.delete_file_vectors(int(file_id))
        return

    url = f"{cfg.FILE_SERVICE_URL}/api/files/{int(file_id)}/text"
    resp = httpx.get(url, timeout=30, headers={"X-Internal-Token": cfg.INTERNAL_TOKEN})
    if resp.status_code == 404:
        log.info("File %s not found (404), skipping embed job.", file_id)
        return
    resp.raise_for_status()
    text = (resp.json().get("text") or "").strip()
    if not text:
        log.warning("No text for file %s, skipping.", file_id)
        return
    embed_service.embed_file(int(file_id), body.get("source") or f"file_{file_id}", text)


def _work(connection, channel, delivery_tag, body_bytes: bytes, process=None) -> None:
    try:
        body = json.loads(body_bytes)
    except (ValueError, TypeError):
        log.error("Embed: dropping malformed JSON message")
        verdict = partial(channel.basic_ack, delivery_tag=delivery_tag)
    else:
        try:
            (process or _process_job)(body)
            verdict = partial(channel.basic_ack, delivery_tag=delivery_tag)
        except Exception as e:
            log.error("Embed job failed: %s. Requeueing after %ds...", e, JOB_RETRY_DELAY, exc_info=True)
            time.sleep(JOB_RETRY_DELAY)
            # reject, not nack: a quorum queue counts only rejections against x-delivery-limit (nack loops forever)
            verdict = partial(channel.basic_reject, delivery_tag=delivery_tag, requeue=True)
    try:
        connection.add_callback_threadsafe(verdict)
    except Exception as e:
        log.error("Embed: failed to send ack/nack (%s)", type(e).__name__)


def _run_consumer(exchange: str = EMBED_EXCHANGE, queue: str = EMBED_QUEUE, process=None) -> None:
    try:
        import pika
    except ImportError:
        log.warning("pika is not installed; RabbitMQ embed consumer disabled.")
        return

    while True:
        connection = None
        try:
            params = pika.URLParameters(cfg.RABBITMQ_URL)
            params.heartbeat = 60
            connection = pika.BlockingConnection(params)
            channel = connection.channel()

            channel.exchange_declare(exchange=exchange, exchange_type="direct", durable=True)
            channel.exchange_declare(exchange=f"{exchange}.dead", exchange_type="direct", durable=True)
            channel.queue_declare(queue=f"{queue}.dead", durable=True)
            channel.queue_bind(exchange=f"{exchange}.dead", queue=f"{queue}.dead", routing_key=EMBED_ROUTING_KEY)
            channel.queue_declare(
                queue=queue,
                durable=True,
                arguments={
                    "x-dead-letter-exchange": f"{exchange}.dead",
                    "x-dead-letter-routing-key": EMBED_ROUTING_KEY,
                    "x-delivery-limit": MAX_RETRIES,
                    "x-queue-type": "quorum",
                },
            )
            channel.queue_bind(exchange=exchange, queue=queue, routing_key=EMBED_ROUTING_KEY)
            channel.basic_qos(prefetch_count=1)

            def on_message(ch, method, properties, body_bytes):
                threading.Thread(
                    target=_work,
                    args=(connection, ch, method.delivery_tag, body_bytes, process),
                    name="embed-job",
                    daemon=True,
                ).start()

            channel.basic_consume(queue=queue, on_message_callback=on_message)
            channel.start_consuming()
        except Exception as e:
            log.error("RabbitMQ embed consumer error: %s. Retrying in %ds...", e, RETRY_DELAY)
            time.sleep(RETRY_DELAY)
        finally:
            if connection is not None and getattr(connection, "is_open", False):
                try:
                    connection.close()
                except Exception:
                    pass


def start_consumer() -> None:
    threading.Thread(target=_run_consumer, name="embed-consumer", daemon=True).start()
    if cfg.FILE_SERVICE_URL:
        threading.Thread(
            target=_run_consumer,
            args=(FILE_EMBED_EXCHANGE, FILE_EMBED_QUEUE, _process_file_job),
            name="file-embed-consumer",
            daemon=True,
        ).start()
