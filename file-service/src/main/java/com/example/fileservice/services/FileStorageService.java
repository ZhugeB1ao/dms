package com.example.fileservice.services;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.BucketAlreadyExistsException;
import software.amazon.awssdk.services.s3.model.BucketAlreadyOwnedByYouException;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.S3Object;

import java.io.InputStream;
import java.nio.file.NoSuchFileException;
import java.util.Set;
import java.util.stream.Collectors;

/** Stores uploaded files in S3-compatible object storage; object key is Document.storedFileName. */
@Slf4j
@Service
public class FileStorageService {

    private final S3Client s3;
    private final String bucket;
    private volatile boolean bucketReady;

    public FileStorageService(S3Client s3, @Value("${storage.bucket}") String bucket) {
        this.s3 = s3;
        this.bucket = bucket;
    }

    // Object storage may not be ready at startup; store() retries bucket creation.
    @EventListener(ApplicationReadyEvent.class)
    public void prepareBucketOnStartup() {
        try {
            ensureBucket();
        } catch (Exception e) {
            log.warn("Could not connect to object storage to prepare bucket '{}', will retry on upload: {}", bucket, e.toString());
        }
    }

    public void store(String objectName, InputStream in, long size, String contentType) {
        try {
            ensureBucket();
            s3.putObject(b -> b.bucket(bucket).key(objectName)
                            .contentType(contentType == null || contentType.isBlank() ? "application/octet-stream" : contentType),
                    RequestBody.fromInputStream(in, size));
        } catch (Exception e) {
            throw new StorageException("Unable to save file to object storage: " + objectName, e);
        }
    }

    public InputStream open(String objectName) throws NoSuchFileException {
        try {
            return s3.getObject(b -> b.bucket(bucket).key(objectName));
        } catch (NoSuchKeyException e) {
            throw new NoSuchFileException(objectName, null, "Object no longer exists in storage");
        } catch (Exception e) {
            throw new StorageException("Unable to read file from object storage: " + objectName, e);
        }
    }

    // Object không tồn tại vẫn coi là thành công
    public void delete(String objectName) {
        try {
            s3.deleteObject(b -> b.bucket(bucket).key(objectName));
        } catch (Exception e) {
            throw new StorageException("Unable to delete file from object storage: " + objectName, e);
        }
    }

    /** Returns every object name in the bucket; throws StorageException on storage errors so callers do not treat it as empty. */
    public Set<String> listObjectNames() {
        try {
            return s3.listObjectsV2Paginator(b -> b.bucket(bucket)).contents().stream()
                    .map(S3Object::key)
                    .collect(Collectors.toSet());
        } catch (Exception e) {
            throw new StorageException("Unable to list objects in storage", e);
        }
    }

    private void ensureBucket() {
        if (bucketReady) return;
        synchronized (this) {
            if (bucketReady) return;
            // Avoid headBucket: some S3-compatible stores return 403 instead of 404 for missing buckets.
            try {
                s3.createBucket(b -> b.bucket(bucket));
                log.info("Created object storage bucket '{}'", bucket);
            } catch (BucketAlreadyOwnedByYouException | BucketAlreadyExistsException e) {
                // bucket already exists
            }
            bucketReady = true;
        }
    }
}
