import { useEffect, useRef, useState } from 'react';

/** Форма или предупреждение на мястото на бутона, който я отваря; след затварянето му фокусът се връща на бутона. */
export function useInPlace() {
  const [isOpen, setIsOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !isOpen) {
      openerRef.current?.focus();
    }
    wasOpen.current = isOpen;
  }, [isOpen]);
  return {
    isOpen,
    openerRef,
    open: () => setIsOpen(true),
    close: () => setIsOpen(false),
  };
}
