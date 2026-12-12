import {Download, Loader2, ZoomIn, ZoomOut} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import React, {useEffect, useRef, useState} from 'react';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfCanvasViewerProps {
  pdfBytes: Uint8Array;
  fallbackUrl?: string | null;
  title?: string;
}

export const PdfCanvasViewer: React.FC<PdfCanvasViewerProps> = ({
  pdfBytes,
  fallbackUrl,
  title,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [rendering, setRendering] = useState<boolean>(true);
  const [renderError, setRenderError] = useState<string>('');
  const [zoom, setZoom] = useState<number>(1);
  const [containerWidth, setContainerWidth] = useState<number>(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const next = el.clientWidth;
      if (next > 0) {
        setContainerWidth((prev) =>
          Math.abs(prev - next) > 8 ? next : prev || next
        );
      }
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  useEffect(() => {
    const host = containerRef.current;
    if (!host || pdfBytes.byteLength === 0) return;
    const measuredWidth = containerWidth || host.clientWidth;
    if (!measuredWidth) return;

    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    const activeTasks: Array<{cancel: () => void}> = [];

    async function renderPdf() {
      setRendering(true);
      setRenderError('');
      try {
        loadingTask = pdfjsLib.getDocument({
          data: pdfBytes.slice(),
          useSystemFonts: true,
        });
        const loadedDoc = await loadingTask.promise;
        if (cancelled) {
          await loadingTask.destroy().catch(() => {});
          return;
        }
        setNumPages(loadedDoc.numPages);

        if (!host) return;
        host.innerHTML = '';

        const availWidth = Math.max(260, measuredWidth - 16);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        for (let pageNum = 1; pageNum <= loadedDoc.numPages; pageNum++) {
          if (cancelled) break;
          const page = await loadedDoc.getPage(pageNum);
          if (cancelled) break;

          const baseViewport = page.getViewport({scale: 1});
          const fitScale = availWidth / baseViewport.width;
          const displayScale = Math.max(0.4, fitScale * zoom);
          const displayViewport = page.getViewport({scale: displayScale});
          const renderViewport = page.getViewport({scale: displayScale * dpr});

          const pageWrap = document.createElement('div');
          pageWrap.className =
            'mx-auto overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xs dark:border-slate-800';
          pageWrap.style.width = `${Math.floor(displayViewport.width)}px`;

          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(renderViewport.width);
          canvas.height = Math.floor(renderViewport.height);
          canvas.style.width = `${Math.floor(displayViewport.width)}px`;
          canvas.style.height = `${Math.floor(displayViewport.height)}px`;
          canvas.style.display = 'block';

          pageWrap.appendChild(canvas);
          host.appendChild(pageWrap);

          const task = page.render({
            canvas,
            viewport: renderViewport,
          });
          activeTasks.push(task);
          await task.promise;
        }
      } catch (err) {
        if (!cancelled) {
          setRenderError(
            err instanceof Error
              ? err.message
              : 'Nepavyko atvaizduoti PDF dokumento.'
          );
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    }

    renderPdf();

    return () => {
      cancelled = true;
      for (const task of activeTasks) {
        try {
          task.cancel();
        } catch {
          // ignore
        }
      }
      if (loadingTask) {
        loadingTask.destroy().catch(() => {});
      }
    };
  }, [pdfBytes, zoom, containerWidth]);

  if (renderError && fallbackUrl) {
    return (
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
          <span>
            PDF peržiūra atidaryta standartiniu režimu ({renderError}).
          </span>
          <a
            href={fallbackUrl}
            download={title || 'dokumentas.pdf'}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md bg-teal-700 px-3 font-semibold text-white hover:bg-teal-800"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Atsisiųsti PDF</span>
          </a>
        </div>
        <iframe
          src={fallbackUrl}
          title={title || 'PDF dokumentas'}
          className="h-[58dvh] w-full rounded-lg border border-slate-200 bg-white dark:border-slate-800"
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {/* Compact Toolbar */}
      <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900">
        <span className="font-mono text-slate-600 dark:text-slate-300">
          {numPages > 0 ? `${numPages} psl.` : 'PDF dokumentas'}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.75, +(z - 0.25).toFixed(2)))}
            aria-label="Sumažinti"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="min-h-[28px] rounded px-2 font-mono font-semibold text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.25, +(z + 0.25).toFixed(2)))}
            aria-label="Padidinti"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Scrollable Canvas Stack */}
      <div className="relative max-h-[60dvh] min-h-[260px] overflow-auto rounded-lg bg-slate-200/70 p-2 dark:bg-slate-900/60">
        {rendering && (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-600 dark:text-slate-300">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Atvaizduojamas PDF dokumentas…</span>
          </div>
        )}
        <div
          ref={containerRef}
          className="flex flex-col items-center gap-3"
        />
      </div>
    </div>
  );
};
