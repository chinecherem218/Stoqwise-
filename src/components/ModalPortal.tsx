import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

let openModalCount = 0;
let previousBodyOverflow = '';
let previousHtmlOverflow = '';
const closeStack: Array<() => void> = [];

interface ModalPortalProps {
  children: React.ReactNode;
  onClose?: () => void;
}

export const ModalPortal: React.FC<ModalPortalProps> = ({ children, onClose }) => {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (openModalCount === 0) {
      previousBodyOverflow = document.body.style.overflow;
      previousHtmlOverflow = document.documentElement.style.overflow;
      document.body.style.overflow = 'hidden';
      document.documentElement.style.overflow = 'hidden';
    }
    openModalCount += 1;

    const handler = () => {
      onCloseRef.current?.();
    };
    closeStack.push(handler);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && closeStack[closeStack.length - 1] === handler) {
        onCloseRef.current?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const idx = closeStack.lastIndexOf(handler);
      if (idx !== -1) {
        closeStack.splice(idx, 1);
      }
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) {
        document.body.style.overflow = previousBodyOverflow;
        document.documentElement.style.overflow = previousHtmlOverflow;
      }
    };
  }, []);

  if (typeof document === 'undefined') return null;
  return createPortal(children, document.body);
};
