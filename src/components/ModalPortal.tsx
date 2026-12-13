import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { setNativeSwipeRefreshLocked } from '../utils/formDraftStorage';

let openModalCount = 0;
let previousBodyOverflow = '';
let previousHtmlOverflow = '';
const closeStack: Array<{ close: () => void; allowEscape: boolean }> = [];

interface ModalPortalProps {
  children: React.ReactNode;
  onClose?: () => void;
  closeOnEscape?: boolean;
}

export const ModalPortal: React.FC<ModalPortalProps> = ({
  children,
  onClose,
  closeOnEscape = true,
}) => {
  const onCloseRef = useRef(onClose);
  const closeOnEscapeRef = useRef(closeOnEscape);
  onCloseRef.current = onClose;
  closeOnEscapeRef.current = closeOnEscape;

  useEffect(() => {
    if (openModalCount === 0) {
      previousBodyOverflow = document.body.style.overflow;
      previousHtmlOverflow = document.documentElement.style.overflow;
      document.body.style.overflow = 'hidden';
      document.documentElement.style.overflow = 'hidden';
      setNativeSwipeRefreshLocked(true);
    }
    openModalCount += 1;

    const entry = {
      close: () => onCloseRef.current?.(),
      allowEscape: closeOnEscapeRef.current,
    };
    closeStack.push(entry);

    const handleKeyDown = (e: KeyboardEvent) => {
      const top = closeStack[closeStack.length - 1];
      if (e.key === 'Escape' && top === entry && closeOnEscapeRef.current) {
        onCloseRef.current?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const idx = closeStack.lastIndexOf(entry);
      if (idx !== -1) {
        closeStack.splice(idx, 1);
      }
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) {
        document.body.style.overflow = previousBodyOverflow;
        document.documentElement.style.overflow = previousHtmlOverflow;
        setNativeSwipeRefreshLocked(false);
      }
    };
  }, []);

  if (typeof document === 'undefined') return null;
  return createPortal(children, document.body);
};
