'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { useWorkspace } from './workspace';

/**
 * The classic manager.tsx dialog form: error alert, fields, Cancel and submit. `onSubmit`
 * runs inside `act`, so the dialog closes only after the request succeeded.
 */
export function FormDialog({
  open,
  onClose,
  title,
  description,
  submitLabel = 'Save',
  disabled = false,
  message = 'Saved',
  onSubmit,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** One line under the title; the dialog's generic line is used without it. */
  description?: string;
  submitLabel?: ReactNode;
  disabled?: boolean;
  message?: string;
  onSubmit: (form: FormData) => Promise<unknown>;
  children: ReactNode;
}) {
  const { act, error, loading } = useWorkspace();
  // Closed while a slow request ran: another dialog may be open by then, and it stays.
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => void (shown.current = false);
  }, []);
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && onClose()}
      title={title}
      description={description}
    >
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          // A dialog opened inside another form must not send that one too (React bubbles it).
          e.stopPropagation();
          const form = new FormData(e.currentTarget);
          void act(async () => {
            await onSubmit(form);
            if (shown.current) onClose();
          }, message);
        }}
      >
        {children}
        <div className="dialog-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={loading || disabled}>
            {loading ? <Loader2 size={15} className="spin" /> : submitLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
