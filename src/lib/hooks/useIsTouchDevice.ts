'use client';

import { useEffect, useState } from 'react';

/**
 * Detects touch / coarse-pointer devices (Android phones, iPhones, iPads)
 * safely after hydration so touch UI never auto-tucks or collides with OS popups.
 */
export function useIsTouchDevice(): boolean {
  const [isTouch, setIsTouch] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(pointer: coarse)');
    const update = () => {
      setIsTouch(mq.matches || navigator.maxTouchPoints > 0);
    };
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  return isTouch;
}
