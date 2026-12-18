'use client';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { ResizeHandle, useSavedWidth } from './resize-handle';
import { drawerBounds } from './resize-width';
import { cn } from './utils';

export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  children,
  container,
  size = 'md',
  resizeKey,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  /** Render inside this node instead of document.body (the /design page scopes a theme to it). */
  container?: HTMLElement | null;
  /** Default width (#130): md for short forms, lg for editors and long content. */
  size?: 'md' | 'lg';
  /** When set, the drawer gets a drag handle and remembers its width under this key. */
  resizeKey?: string;
}) {
  const saved = useSavedWidth(resizeKey);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal container={container ?? undefined}>
        <DialogPrimitive.Overlay className="dialog-overlay" />
        <DialogPrimitive.Content
          className={cn('drawer-content', size === 'lg' && 'drawer-lg')}
          style={saved ? { width: `min(${saved}px, 100vw)` } : undefined}
        >
          {resizeKey && (
            <ResizeHandle
              resizeKey={resizeKey}
              label="Resize drawer"
              bounds={() => drawerBounds(window.innerWidth)}
            />
          )}
          <div className="drawer-scroll">
            <div className="dialog-heading">
              <div>
                <DialogPrimitive.Title>{title}</DialogPrimitive.Title>
                {description && (
                  <DialogPrimitive.Description>{description}</DialogPrimitive.Description>
                )}
              </div>
              <DialogPrimitive.Close className="icon-button" aria-label="Close drawer">
                <X size={18} />
              </DialogPrimitive.Close>
            </div>
            {children}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
