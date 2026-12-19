package com.example.fileservice.services;

/** Transient object storage error (distinct from NoSuchFileException): OCR jobs retry instead of marking FAILED. */
public class StorageException extends RuntimeException {

    public StorageException(String message, Throwable cause) {
        super(message, cause);
    }
}
