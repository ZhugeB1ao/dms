package com.example.documentservice.messaging;

import com.example.documentservice.config.OcrProperties;
import com.example.documentservice.repository.AttachmentRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.time.temporal.ChronoUnit;

@Slf4j
@Component
@ConditionalOnProperty(name = "app.ocr.recovery-enabled", havingValue = "true", matchIfMissing = true)
@RequiredArgsConstructor
public class OcrJobRecovery {
    private static final String TIMEOUT_REASON = "OCR job timed out waiting for worker. Please retry.";

    private final AttachmentRepository attachments;
    private final OcrProperties props;
    private final TransactionTemplate tx;

    @Scheduled(fixedDelayString = "${app.ocr.recovery-interval-ms:60000}")
    public void recoverStalePendingJobs() {
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        Instant staleBefore = now.minus(props.getPendingStaleTimeout());
        Integer updated = tx.execute(status ->
                attachments.markStalePendingFailed(staleBefore, TIMEOUT_REASON, now));
        if (updated != null && updated > 0) {
            log.warn("Marked {} stale PENDING OCR job(s) as FAILED", updated);
        }
    }
}
