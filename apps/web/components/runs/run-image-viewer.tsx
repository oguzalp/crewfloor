'use client';
import { useRef } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import type { RunImage } from '@crewfloor/shared';
import { Button } from '../ui/button';

export const imageUrl = (id: string) => `/api/v1/run-images/${encodeURIComponent(id)}/content`;
export const imageCaption = (i: { name?: string | null; page?: string | null }) =>
  i.name || i.page || 'Screenshot';
const extension = (mime: string) => mime.replace('image/', '').replace('jpeg', 'jpg');
function fileName(image: RunImage) {
  const name = image.name ?? 'screenshot';
  return /\.(png|jpe?g|gif|webp)$/i.test(name) ? name : `${name}.${extension(image.mime)}`;
}

/** One picture large (#284), with the others of the run one key away; `index` -1 = closed. */
export function RunImageViewer({
  images,
  index,
  onShow,
  onClose,
}: {
  images: RunImage[];
  index: number;
  onShow: (index: number) => void;
  onClose: () => void;
}) {
  const image = images[index];
  // The viewer has no trigger of its own, so it remembers what had the focus.
  const from = useRef<HTMLElement | null>(null);
  const move = (by: number) => images[index + by] && onShow(index + by);
  return (
    <DialogPrimitive.Root open={!!image} onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-overlay" />
        {image && (
          <DialogPrimitive.Content
            className="dialog-content run-image-viewer"
            aria-describedby={undefined}
            onOpenAutoFocus={() => (from.current = document.activeElement as HTMLElement | null)}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              from.current?.focus();
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') move(-1);
              if (e.key === 'ArrowRight') move(1);
            }}
          >
            <header>
              <div className="min-w-0 flex-1">
                <DialogPrimitive.Title className="truncate">
                  {imageCaption(image)}
                </DialogPrimitive.Title>
                {image.name && image.page && (
                  <p className="truncate font-mono text-xs text-muted">{image.page}</p>
                )}
              </div>
              <Button size="sm" variant="outline" asChild>
                <a href={imageUrl(image.id)} download={fileName(image)}>
                  <Download size={14} /> Download
                </a>
              </Button>
              <DialogPrimitive.Close className="icon-button" aria-label="Close screenshot">
                <X size={18} />
              </DialogPrimitive.Close>
            </header>
            {/* eslint-disable-next-line @next/next/no-img-element -- a private API file, not a static asset */}
            <img key={image.id} src={imageUrl(image.id)} alt={imageCaption(image)} />
            {images.length > 1 && (
              <footer>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label="Previous screenshot"
                  aria-disabled={index === 0}
                  onClick={() => move(-1)}
                >
                  <ChevronLeft size={14} /> Previous
                </Button>
                <span role="status" className="text-sm text-muted">
                  {index + 1} of {images.length}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label="Next screenshot"
                  aria-disabled={index === images.length - 1}
                  onClick={() => move(1)}
                >
                  Next <ChevronRight size={14} />
                </Button>
              </footer>
            )}
          </DialogPrimitive.Content>
        )}
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
