/**
 * Resets mobile browser viewport zoom (Safari auto-zoom on input focus or pinch zoom)
 * and restores clean horizontal alignment when navigating between pages, modals, or steps.
 */
export function resetMobileViewportZoom(options?: {scrollToTop?: boolean}): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const isZoomed = Boolean(
    window.visualViewport && window.visualViewport.scale > 1.01
  );
  const isMobileScreen = window.innerWidth < 768;
  if (!isMobileScreen && !isZoomed) return;

  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    (active.tagName === 'INPUT' ||
      active.tagName === 'TEXTAREA' ||
      active.tagName === 'SELECT')
  ) {
    active.blur();
  }

  const shouldScrollTop = options?.scrollToTop ?? true;
  if (shouldScrollTop) {
    window.scrollTo({top: 0, left: 0, behavior: 'auto'});
  } else if (window.scrollX !== 0) {
    window.scrollTo({top: window.scrollY, left: 0, behavior: 'auto'});
  }

  const viewportMeta = document.querySelector<HTMLMetaElement>(
    'meta[name="viewport"]'
  );
  if (viewportMeta) {
    const originalContent =
      viewportMeta.getAttribute('content') ||
      'width=device-width, initial-scale=1.0, viewport-fit=cover';
    viewportMeta.setAttribute(
      'content',
      'width=device-width, initial-scale=1.0, maximum-scale=1.0, viewport-fit=cover'
    );
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        viewportMeta.setAttribute('content', originalContent);
        if (shouldScrollTop) {
          window.scrollTo(0, 0);
        } else if (window.scrollX !== 0) {
          window.scrollTo(0, window.scrollY);
        }
      }, 60);
    });
  }
}
