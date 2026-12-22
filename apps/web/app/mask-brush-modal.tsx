'use client';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { usePlaygroundAuthority } from './playground-authority';
import {
  revokeLocalPreviewUrl,
  uploadFileToWorkspaceAssets,
  type UploadedReference,
} from './reference-upload';
import { RequestError } from './sign-in-expired';
import styles from './media-widgets.module.css';

export const DEFAULT_MASK_SIZE = 1024;
export const MIN_BRUSH_SIZE = 4;
export const MAX_BRUSH_SIZE = 96;
export const CORS_MASK_NOTICE =
  'External image host blocks pixel export (CORS); upload a local image to paint a matching-size mask.';

const MAX_UNDO_STEPS = 20;

export function isCanvasSecurityError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = 'name' in error ? String((error as { name?: unknown }).name) : '';
  const message = 'message' in error ? String((error as { message?: unknown }).message) : '';
  return (
    name === 'SecurityError' ||
    /securityerror/i.test(message) ||
    /tainted canvases may not be exported/i.test(message)
  );
}

/**
 * Converts painted stroke RGBA pixels into an OpenAI/fal-compatible RGBA mask:
 * - Opaque (`alpha = 255`) marks preserved pixels.
 * - Transparent (`alpha = 0`) marks painted/edited pixels (flipped when `inverted` is true).
 */
export function createMaskRgbaPixels(
  strokeRgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: { inverted?: boolean } = {},
): Uint8ClampedArray {
  const inverted = Boolean(options.inverted);
  const pixelCount = Math.max(0, width * height);
  const output = new Uint8ClampedArray(pixelCount * 4);
  for (let i = 0; i < pixelCount; i += 1) {
    const offset = i * 4;
    const strokeAlpha = strokeRgba[offset + 3] ?? 0;
    const painted = strokeAlpha >= 128;
    const edited = inverted ? !painted : painted;
    if (edited) {
      output[offset] = 0;
      output[offset + 1] = 0;
      output[offset + 2] = 0;
      output[offset + 3] = 0;
    } else {
      output[offset] = 255;
      output[offset + 1] = 255;
      output[offset + 2] = 255;
      output[offset + 3] = 255;
    }
  }
  return output;
}

export function MaskBrushModal({
  open,
  referencePreviewUrl,
  onComplete,
  onClose,
}: {
  open: boolean;
  referencePreviewUrl?: string;
  onComplete: (uploaded: UploadedReference) => void;
  onClose: () => void;
}) {
  const authority = usePlaygroundAuthority();
  const authorityKey = JSON.stringify(authority);
  const titleId = useId();
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const undoStackRef = useRef<ImageData[]>([]);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const activeRef = useRef(true);
  const saveAbortRef = useRef<AbortController | null>(null);
  const saveAttemptRef = useRef(0);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [dimensions, setDimensions] = useState<{ width: number; height: number }>({
    width: DEFAULT_MASK_SIZE,
    height: DEFAULT_MASK_SIZE,
  });
  const [tool, setTool] = useState<'brush' | 'eraser'>('brush');
  const [brushSize, setBrushSize] = useState(28);
  const [inverted, setInverted] = useState(false);
  const invertedRef = useRef(inverted);
  invertedRef.current = inverted;
  const [undoCount, setUndoCount] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [corsNotice, setCorsNotice] = useState('');
  const [referenceFailed, setReferenceFailed] = useState(false);

  const renderPreview = useCallback((nextInverted = invertedRef.current) => {
    const display = displayCanvasRef.current;
    const stroke = strokeCanvasRef.current;
    if (!display || !stroke) return;
    const ctx = display.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, display.width, display.height);
    if (nextInverted) {
      ctx.save();
      ctx.fillStyle = 'rgba(216, 23, 87, 0.55)';
      ctx.fillRect(0, 0, display.width, display.height);
      ctx.globalCompositeOperation = 'destination-out';
      ctx.drawImage(stroke, 0, 0);
      ctx.restore();
    } else {
      ctx.save();
      ctx.drawImage(stroke, 0, 0);
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = 'rgba(216, 23, 87, 0.55)';
      ctx.fillRect(0, 0, display.width, display.height);
      ctx.restore();
    }
  }, []);

  const initCanvases = useCallback(
    (width: number, height: number) => {
      const display = displayCanvasRef.current;
      if (display) {
        display.width = width;
        display.height = height;
      }
      if (typeof document !== 'undefined') {
        const stroke = strokeCanvasRef.current ?? document.createElement('canvas');
        stroke.width = width;
        stroke.height = height;
        const sctx = stroke.getContext('2d');
        sctx?.clearRect(0, 0, width, height);
        strokeCanvasRef.current = stroke;
      }
      undoStackRef.current = [];
      setUndoCount(0);
      renderPreview(invertedRef.current);
    },
    [renderPreview],
  );

  useEffect(() => {
    if (!open) return;
    setError('');
    setCorsNotice('');
    setReferenceFailed(false);
    invertedRef.current = false;
    setInverted(false);
    setTool('brush');
    setDimensions({ width: DEFAULT_MASK_SIZE, height: DEFAULT_MASK_SIZE });
    initCanvases(DEFAULT_MASK_SIZE, DEFAULT_MASK_SIZE);
  }, [open, referencePreviewUrl, initCanvases]);

  useEffect(() => {
    if (!open) return;
    renderPreview(inverted);
  }, [open, inverted, renderPreview]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  function pushUndoSnapshot() {
    const stroke = strokeCanvasRef.current;
    const ctx = stroke?.getContext('2d');
    if (!stroke || !ctx) return;
    try {
      const snapshot = ctx.getImageData(0, 0, stroke.width, stroke.height);
      const next = [...undoStackRef.current, snapshot];
      if (next.length > MAX_UNDO_STEPS) next.shift();
      undoStackRef.current = next;
      setUndoCount(next.length);
    } catch (cause) {
      if (isCanvasSecurityError(cause)) {
        setCorsNotice(CORS_MASK_NOTICE);
      }
    }
  }

  function canvasPoint(event: ReactPointerEvent<HTMLCanvasElement>): {
    x: number;
    y: number;
    scale: number;
  } | null {
    const canvas = displayCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scale = rect.width > 0 ? canvas.width / rect.width : 1;
    const x = rect.width > 0 ? ((event.clientX - rect.left) / rect.width) * canvas.width : 0;
    const y = rect.height > 0 ? ((event.clientY - rect.top) / rect.height) * canvas.height : 0;
    return { x, y, scale };
  }

  function paintSegment(
    from: { x: number; y: number },
    to: { x: number; y: number },
    scale: number,
  ) {
    const stroke = strokeCanvasRef.current;
    const ctx = stroke?.getContext('2d');
    if (!stroke || !ctx) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1, brushSize * scale);
    if (tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0, 0, 0, 1)';
      ctx.fillStyle = 'rgba(0, 0, 0, 1)';
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = 'rgba(255, 255, 255, 1)';
      ctx.fillStyle = 'rgba(255, 255, 255, 1)';
    }
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(to.x, to.y, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    renderPreview();
  }

  function handleUndo() {
    const stroke = strokeCanvasRef.current;
    const ctx = stroke?.getContext('2d');
    const previous = undoStackRef.current.pop();
    if (!stroke || !ctx || !previous) return;
    ctx.putImageData(previous, 0, 0);
    setUndoCount(undoStackRef.current.length);
    renderPreview();
  }

  function handleClear() {
    const stroke = strokeCanvasRef.current;
    const ctx = stroke?.getContext('2d');
    if (!stroke || !ctx) return;
    pushUndoSnapshot();
    ctx.clearRect(0, 0, stroke.width, stroke.height);
    invertedRef.current = false;
    setInverted(false);
    renderPreview(false);
  }

  useEffect(() => {
    activeRef.current = open;
    return () => {
      activeRef.current = false;
      saveAttemptRef.current += 1;
      saveAbortRef.current?.abort();
      saveAbortRef.current = null;
    };
  }, [open, authorityKey]);

  async function handleSave() {
    const stroke = strokeCanvasRef.current;
    if (!stroke || saving) return;
    const controller = new AbortController();
    saveAbortRef.current?.abort();
    saveAbortRef.current = controller;
    const attempt = ++saveAttemptRef.current;
    const isStale = () =>
      !activeRef.current || controller.signal.aborted || saveAttemptRef.current !== attempt;
    setError('');
    setSaving(true);
    try {
      const strokeCtx = stroke.getContext('2d');
      if (!strokeCtx) throw new Error('Mask canvas is unavailable.');
      const strokeData = strokeCtx.getImageData(0, 0, stroke.width, stroke.height);
      const exportPixels = createMaskRgbaPixels(strokeData.data, stroke.width, stroke.height, {
        inverted,
      });
      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = stroke.width;
      exportCanvas.height = stroke.height;
      const exportCtx = exportCanvas.getContext('2d');
      if (!exportCtx) throw new Error('Mask export canvas is unavailable.');
      const exportImageData = exportCtx.createImageData(stroke.width, stroke.height);
      exportImageData.data.set(exportPixels);
      exportCtx.putImageData(exportImageData, 0, 0);

      const blob = await new Promise<Blob>((resolve, reject) => {
        exportCanvas.toBlob((result) => {
          if (result) resolve(result);
          else reject(new Error('Could not encode mask PNG.'));
        }, 'image/png');
      });
      if (isStale()) return;
      const file = new File([blob], 'mask.png', { type: 'image/png' });
      const uploaded = await uploadFileToWorkspaceAssets(file, {
        signal: controller.signal,
        authority,
        expectedMedia: 'image',
      });
      if (isStale()) {
        revokeLocalPreviewUrl(uploaded.previewUrl);
        return;
      }
      onCompleteRef.current(uploaded);
      onCloseRef.current();
    } catch (cause) {
      if (isStale()) return;
      if (isCanvasSecurityError(cause)) {
        setCorsNotice(CORS_MASK_NOTICE);
      } else {
        setError(cause instanceof Error ? cause.message : 'Could not save mask.');
      }
    } finally {
      if (activeRef.current && saveAttemptRef.current === attempt) {
        if (saveAbortRef.current === controller) saveAbortRef.current = null;
        setSaving(false);
      }
    }
  }

  if (!open) return null;

  return (
    <div
      className={styles.modalBackdrop}
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div className={styles.modalDialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className={styles.modalHeader}>
          <div className={styles.modalTitleWrap}>
            <h2 id={titleId} className={styles.modalTitle}>
              Create mask
            </h2>
            <p className={styles.modalSubtitle}>
              Paint over areas to edit ({dimensions.width} × {dimensions.height} RGBA PNG).
            </p>
          </div>
          <button
            type="button"
            className={styles.modalClose}
            disabled={saving}
            aria-label="Close mask editor"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        <div className={styles.modalBody}>
          <div className={styles.maskToolbar} role="toolbar" aria-label="Mask brush tools">
            <div className={styles.maskToolGroup}>
              <button
                type="button"
                className={styles.secondaryBtn}
                aria-pressed={tool === 'brush'}
                onClick={() => setTool('brush')}
              >
                Brush
              </button>
              <button
                type="button"
                className={styles.secondaryBtn}
                aria-pressed={tool === 'eraser'}
                onClick={() => setTool('eraser')}
              >
                Eraser
              </button>
            </div>

            <label className={styles.maskSliderLabel}>
              <span>Brush size</span>
              <input
                type="range"
                min={MIN_BRUSH_SIZE}
                max={MAX_BRUSH_SIZE}
                value={brushSize}
                aria-label="Brush size"
                onChange={(event) => setBrushSize(Number(event.target.value))}
              />
              <span>{brushSize}px</span>
            </label>

            <div className={styles.maskToolGroup}>
              <button
                type="button"
                className={styles.secondaryBtn}
                aria-pressed={inverted}
                onClick={() => setInverted((value) => !value)}
              >
                Invert mask
              </button>
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={undoCount === 0 || saving}
                onClick={handleUndo}
              >
                Undo
              </button>
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={saving}
                onClick={handleClear}
              >
                Clear
              </button>
            </div>
          </div>

          {corsNotice && (
            <p className={styles.noticeBanner} role="status">
              {corsNotice}
            </p>
          )}
          {error && (
            <p className={styles.errorBanner} role="alert">
              <RequestError text={error} />
            </p>
          )}

          <div className={styles.maskStage}>
            <div className={styles.maskCheckerboard}>
              {referencePreviewUrl && !referenceFailed && (
                <img
                  className={styles.maskReferenceImg}
                  src={referencePreviewUrl}
                  crossOrigin="anonymous"
                  alt="Mask reference"
                  onLoad={(event) => {
                    const img = event.currentTarget;
                    const width = img.naturalWidth || DEFAULT_MASK_SIZE;
                    const height = img.naturalHeight || DEFAULT_MASK_SIZE;
                    setDimensions({ width, height });
                    initCanvases(width, height);
                  }}
                  onError={() => {
                    setReferenceFailed(true);
                    setCorsNotice(CORS_MASK_NOTICE);
                    setDimensions({ width: DEFAULT_MASK_SIZE, height: DEFAULT_MASK_SIZE });
                    initCanvases(DEFAULT_MASK_SIZE, DEFAULT_MASK_SIZE);
                  }}
                />
              )}
              <canvas
                ref={displayCanvasRef}
                width={dimensions.width}
                height={dimensions.height}
                aria-label="Mask painting canvas"
                className={[
                  styles.maskCanvas,
                  referencePreviewUrl && !referenceFailed ? styles.maskCanvasOverlay : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onPointerDown={(event) => {
                  const pt = canvasPoint(event);
                  if (!pt) return;
                  event.currentTarget.setPointerCapture?.(event.pointerId);
                  pushUndoSnapshot();
                  drawingRef.current = true;
                  lastPointRef.current = { x: pt.x, y: pt.y };
                  paintSegment(pt, pt, pt.scale);
                }}
                onPointerMove={(event) => {
                  if (!drawingRef.current) return;
                  const pt = canvasPoint(event);
                  if (!pt) return;
                  const prev = lastPointRef.current ?? { x: pt.x, y: pt.y };
                  paintSegment(prev, pt, pt.scale);
                  lastPointRef.current = { x: pt.x, y: pt.y };
                }}
                onPointerUp={(event) => {
                  drawingRef.current = false;
                  lastPointRef.current = null;
                  if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  }
                }}
                onPointerCancel={() => {
                  drawingRef.current = false;
                  lastPointRef.current = null;
                }}
              />
            </div>
          </div>
        </div>

        <div className={styles.modalFooter}>
          <span className={styles.modalSubtitle}>
            Painted highlight becomes transparent (edited); unpainted stays opaque (preserved).
          </span>
          <div className={styles.modalActions}>
            <button
              type="button"
              className={styles.secondaryBtn}
              disabled={saving}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={saving}
              onClick={() => void handleSave()}
            >
              {saving ? 'Saving mask…' : 'Save mask'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
