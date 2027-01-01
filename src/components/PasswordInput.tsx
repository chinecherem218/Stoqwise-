import React, { forwardRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export interface PasswordInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  wrapperClassName?: string;
  toggleClassName?: string;
  leftIcon?: React.ReactNode;
}

/**
 * Reusable password input with reliable Eye / EyeOff visibility toggle.
 * Uses type="button" and prevents focus loss on press so Android, desktop,
 * and older browsers toggle instantly without submitting or clearing input.
 */
export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  function PasswordInput(
    {
      className = '',
      wrapperClassName = '',
      toggleClassName = '',
      leftIcon,
      disabled,
      ...inputProps
    },
    ref
  ) {
    const [visible, setVisible] = useState(false);

    const hasRightPadding = /\bpr-/.test(className);
    const mergedInputClass = hasRightPadding ? className : `${className} pr-11`;

    return (
      <div className={`relative ${wrapperClassName}`}>
        {leftIcon}
        <input
          {...inputProps}
          ref={ref}
          type={visible ? 'text' : 'password'}
          disabled={disabled}
          className={mergedInputClass}
        />
        <button
          type="button"
          disabled={disabled}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          title={visible ? 'Hide password' : 'Show password'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setVisible((prev) => !prev)}
          className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-500 hover:text-[#2457D6] hover:bg-[#DCE6FA]/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2457D6]/40 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${toggleClassName}`}
        >
          {visible ? (
            <EyeOff className="w-4 h-4" aria-hidden="true" />
          ) : (
            <Eye className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </div>
    );
  }
);
