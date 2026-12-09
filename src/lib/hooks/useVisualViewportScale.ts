'use client';

import { useEffect, useState } from 'react';

/**
 * Tracks browser pinch-zoom (`window.visualViewport.scale`) with a short
 * debounce so PDF.js automatically re-rasterizes at crisp 1:1 hardware pixels
 * whenever a mobile user pinch-zooms into small text or math formulas.
 */
export function useVisualViewportScale(enabled: boolean): number {
  const [visualScale, setVisualScale] = useState(1);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !window.visualViewport) {
      setVisualScale(1);
      return;
    }

    const vv = window.visualViewport;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const handleResize = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const next = Math.min(3.0, Math.max(1.0, Number(vv.scale.toFixed(2))));
        setVisualScale((prev) => (Math.abs(prev - next) >= 0.12 ? next : prev));
      }, 160);
    };

    handleResize();
    vv.addEventListener('resize', handleResize);
    return () => {
      vv.removeEventListener('resize', handleResize);
      if (timer) clearTimeout(timer);
    };
  }, [enabled]);

  return visualScale;
}