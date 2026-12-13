import cv2
import numpy as np

from app import preprocess


def _make_skewed_text_image(angle_deg: float = 5.0, noisy: bool = True) -> np.ndarray:
    canvas = np.full((900, 1300), 255, dtype=np.uint8)
    for y in range(140, 780, 90):
        cv2.putText(
            canvas,
            "CONG HOA XA HOI CHU NGHIA VIET NAM - DOCUMENT SCAN TEST",
            (80, y),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.95,
            0,
            2,
            cv2.LINE_AA,
        )
    h, w = canvas.shape[:2]
    matrix = cv2.getRotationMatrix2D((w / 2, h / 2), angle_deg, 1.0)
    rotated = cv2.warpAffine(
        canvas,
        matrix,
        (w, h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=255,
    )
    if noisy:
        rng = np.random.default_rng(42)
        noise = rng.normal(0, 12, rotated.shape)
        rotated = np.clip(rotated.astype(np.float32) + noise, 0, 255).astype(np.uint8)
    return rotated


def test_deskew_recovers_applied_tilt_angle_on_noisy_scan():
    skewed = _make_skewed_text_image(angle_deg=5.0, noisy=True)

    rotated, estimated_angle = preprocess.deskew(skewed)

    # cv2.getRotationMatrix2D rotates counter-clockwise for +5 deg, so the text baseline tilts by -5 deg
    assert abs(abs(estimated_angle) - 5.0) <= 1.5
    assert rotated.dtype == np.uint8
    assert rotated.ndim == 2
    assert rotated.shape[0] >= skewed.shape[0]
    assert rotated.shape[1] >= skewed.shape[1]

    # After straightening, residual skew should be near zero
    residual = preprocess.estimate_skew_angle(rotated)
    assert abs(residual) <= 1.5


def test_preprocess_image_handles_gray_bgr_rgba_and_upscales_small_inputs():
    small_gray = _make_skewed_text_image(angle_deg=0.0, noisy=False)[:400, :600]
    small_bgr = cv2.cvtColor(small_gray, cv2.COLOR_GRAY2BGR)
    small_bgra = cv2.cvtColor(small_gray, cv2.COLOR_GRAY2BGRA)
    small_bgra[:20, :20, 3] = 0  # transparent corner should composite to white

    for variant in (small_gray, small_bgr, small_bgra):
        out = preprocess.preprocess_image(variant, target_dpi=300)
        assert out.ndim == 2
        assert out.dtype == np.uint8
        # Upscales small inputs toward >=1200px width/height + adds 16px border
        assert max(out.shape) >= 1200
        # Top-left border pixel should be white (255)
        assert out[0, 0] == 255
