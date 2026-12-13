"""Vietnamese-diacritic-safe OpenCV preprocessing pipeline for scanned documents."""
import math

import cv2
import numpy as np


def to_grayscale(image: np.ndarray) -> np.ndarray:
    """Convert 2D gray, 3-channel BGR, or 4-channel BGRA (white-composited) to 2D uint8."""
    if image.ndim == 2:
        return image.astype(np.uint8, copy=False)
    if image.ndim == 3 and image.shape[2] == 1:
        return image[:, :, 0].astype(np.uint8, copy=False)
    if image.ndim == 3 and image.shape[2] == 3:
        return cv2.cvtColor(image.astype(np.uint8, copy=False), cv2.COLOR_BGR2GRAY)
    if image.ndim == 3 and image.shape[2] == 4:
        bgr = image[:, :, :3].astype(np.float32)
        alpha = image[:, :, 3:4].astype(np.float32) / 255.0
        composited = np.clip(bgr * alpha + 255.0 * (1.0 - alpha), 0, 255).astype(np.uint8)
        return cv2.cvtColor(composited, cv2.COLOR_BGR2GRAY)
    raise ValueError(f"Unsupported image shape for grayscale conversion: {image.shape}")


def ensure_min_resolution(
    gray: np.ndarray,
    source_dpi: int | float | None = None,
    target_dpi: int = 300,
) -> np.ndarray:
    """Cubic upscale when source_dpi < target_dpi or max(h, w) < 1200, capped at 3.0x and 4000px."""
    h, w = gray.shape[:2]
    longest = max(h, w)
    if longest == 0 or longest >= 4000:
        return gray

    scale = 1.0
    if source_dpi is not None and source_dpi > 0 and source_dpi < target_dpi:
        scale = max(scale, target_dpi / float(source_dpi))
    if longest < 1200:
        scale = max(scale, 1200.0 / float(longest))

    scale = min(scale, 3.0, 4000.0 / float(longest))
    if scale <= 1.01:
        return gray

    new_w = max(1, int(round(w * scale)))
    new_h = max(1, int(round(h * scale)))
    return cv2.resize(gray, (new_w, new_h), interpolation=cv2.INTER_CUBIC)


def denoise(gray: np.ndarray) -> np.ndarray:
    """Apply diacritic-preserving denoising, using fast medianBlur on huge pages."""
    if max(gray.shape[:2]) > 3000:
        # ponytail: avoid multi-second fastNlMeansDenoising on >3000px pages
        return cv2.medianBlur(gray, 3)
    return cv2.fastNlMeansDenoising(gray, None, h=10, templateWindowSize=7, searchWindowSize=21)


def _normalize_rect_angle(rw: float, rh: float, raw_angle: float) -> float:
    angle = raw_angle - 90.0 if rw < rh else raw_angle
    if angle > 45.0:
        angle -= 90.0
    elif angle < -45.0:
        angle += 90.0
    return float(angle)


def estimate_skew_angle(gray: np.ndarray) -> float:
    """Estimate page skew angle in degrees within [-15, 15] using horizontal text-line dilation."""
    if gray.size == 0 or int(np.min(gray)) == int(np.max(gray)):
        return 0.0

    h, w = gray.shape[:2]
    longest = max(h, w)
    if longest > 1500:
        scale = 1500.0 / float(longest)
        work = cv2.resize(
            gray,
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
    else:
        work = gray

    _, binary = cv2.threshold(work, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (30, 3))
    dilated = cv2.dilate(binary, kernel, iterations=1)
    contours, _ = cv2.findContours(dilated, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    long_angles: list[float] = []
    all_angles: list[float] = []
    for cnt in contours:
        if cv2.contourArea(cnt) <= 200:
            continue
        _, (rw, rh), raw_angle = cv2.minAreaRect(cnt)
        if rw <= 0 or rh <= 0:
            continue
        long_side, short_side = (rw, rh) if rw >= rh else (rh, rw)
        if long_side <= short_side * 1.5:
            continue
        angle = _normalize_rect_angle(rw, rh, raw_angle)
        if -15.0 <= angle <= 15.0:
            all_angles.append(angle)
            if long_side >= 80:
                long_angles.append(angle)

    angles = long_angles or all_angles
    if not angles:
        pts = np.column_stack(np.where(binary > 0))
        if len(pts) < 10:
            return 0.0
        xy_pts = pts[:, ::-1].astype(np.float32)
        _, (rw, rh), raw_angle = cv2.minAreaRect(xy_pts)
        if rw <= 0 or rh <= 0:
            return 0.0
        angle = _normalize_rect_angle(rw, rh, raw_angle)
        return angle if -15.0 <= angle <= 15.0 else 0.0

    return float(np.median(angles))


def deskew(gray: np.ndarray) -> tuple[np.ndarray, float]:
    """Rotate image to correct detected skew between 0.3 and 15.0 degrees, expanding canvas."""
    angle = estimate_skew_angle(gray)
    if not (0.3 <= abs(angle) <= 15.0):
        return gray, angle

    h, w = gray.shape[:2]
    rad = math.radians(abs(angle))
    cos_a = math.cos(rad)
    sin_a = math.sin(rad)
    new_w = max(w, int(math.ceil(w * cos_a + h * sin_a)))
    new_h = max(h, int(math.ceil(h * cos_a + w * sin_a)))

    matrix = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), angle, 1.0)
    matrix[0, 2] += (new_w - w) / 2.0
    matrix[1, 2] += (new_h - h) / 2.0
    rotated = cv2.warpAffine(
        gray,
        matrix,
        (new_w, new_h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=255,
    )
    return rotated, angle


def binarize(gray: np.ndarray) -> np.ndarray:
    """Binarize grayscale image with illumination normalization when shadows exist, plus 16px border."""
    h, w = gray.shape[:2]
    scale = min(1.0, 256.0 / float(max(h, w, 1)))
    small = cv2.resize(
        gray,
        (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
        interpolation=cv2.INTER_AREA,
    )
    dilated_bg = cv2.dilate(small, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
    bg_small = cv2.GaussianBlur(dilated_bg, (31, 31), 0)

    if float(np.std(bg_small)) > 18.0:
        bg = cv2.resize(bg_small, (w, h), interpolation=cv2.INTER_LINEAR)
        bg = np.maximum(bg, 1)
        work = cv2.divide(gray, bg, scale=255)
    else:
        work = gray

    if int(np.min(work)) == int(np.max(work)):
        binary = np.full_like(work, 255 if work[0, 0] >= 128 else 0)
    else:
        _, binary = cv2.threshold(work, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)

    return cv2.copyMakeBorder(binary, 16, 16, 16, 16, cv2.BORDER_CONSTANT, value=255)


def preprocess_image(
    image: np.ndarray,
    source_dpi: int | float | None = None,
    target_dpi: int = 300,
) -> np.ndarray:
    """Run full grayscale -> denoise -> upscale -> deskew -> binarize pipeline returning 2D uint8."""
    gray = to_grayscale(image)
    gray = denoise(gray)
    gray = ensure_min_resolution(gray, source_dpi=source_dpi, target_dpi=target_dpi)
    gray, _ = deskew(gray)
    return binarize(gray)
