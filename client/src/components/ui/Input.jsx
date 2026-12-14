import React, { useId } from 'react';

export function Input({
  label,
  error,
  helperText,
  id,
  className = '',
  wrapperClassName = '',
  ...props
}) {
  // Always link the label, error and hint to the field, even when no id/name is passed
  const generatedId = useId();
  const inputId = id || props.name || generatedId;
  const errorId = `${inputId}-error`;
  const helperId = `${inputId}-hint`;
  const describedBy = error ? errorId : helperText ? helperId : undefined;

  return (
    <div className={`space-y-1.5 ${wrapperClassName}`}>
      {label && (
        <label htmlFor={inputId} className="block text-sm font-medium text-slate-700">
          {label}
        </label>
      )}
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={`w-full px-3.5 py-2 text-sm bg-white border rounded-lg shadow-sm placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-brand-600 focus:border-brand-600 transition-colors disabled:bg-slate-50 disabled:cursor-not-allowed ${
          error ? 'border-red-300 focus:ring-red-500 focus:border-red-500' : 'border-slate-300'
        } ${className}`}
        {...props}
      />
      {error && (
        <p id={errorId} className="text-xs text-red-700 mt-1">
          {error}
        </p>
      )}
      {!error && helperText && (
        <p id={helperId} className="text-xs text-slate-500 mt-1">
          {helperText}
        </p>
      )}
    </div>
  );
}
