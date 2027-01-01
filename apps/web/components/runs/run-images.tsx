'use client';
import { createContext, useContext, useMemo, useState } from 'react';
import type { RunImage, RunImageRef } from '@crewfloor/shared';
import { imageCaption, imageUrl, RunImageViewer } from './run-image-viewer';

const ViewerContext = createContext<(id: string) => void>(() => {});
/** Opens one of the run's pictures large (#284). */
export const useImageViewer = () => useContext(ViewerContext);

/** One run's pictures (#284): those below its steps and its result card open the same large view. */
export function RunImagesProvider({
  images,
  children,
}: {
  images?: RunImage[];
  children: React.ReactNode;
}) {
  const [shown, setShown] = useState<string | null>(null);
  const list = images ?? [];
  const index = list.findIndex((i) => i.id === shown);
  return (
    <ViewerContext.Provider value={setShown}>
      {children}
      <RunImageViewer
        images={list}
        index={index}
        onShow={(i) => setShown(list[i].id)}
        onClose={() => setShown(null)}
      />
    </ViewerContext.Provider>
  );
}

function Thumbnail({ image }: { image: Extract<RunImageRef, { id: string }> }) {
  const open = useImageViewer();
  const [gone, setGone] = useState(false);
  const caption = imageCaption(image);
  if (gone) return <p className="subtle">{caption}: this screenshot is no longer available.</p>;
  return (
    <button
      type="button"
      className="run-image"
      aria-label={`Open screenshot ${caption}`}
      onClick={() => open(image.id)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a private API file, not a static asset */}
      <img src={imageUrl(image.id)} alt="" loading="lazy" onError={() => setGone(true)} />
      <span title={caption}>{caption}</span>
    </button>
  );
}

/** The pictures a stretch of tool calls returned, in order, without opening the calls. */
export function RunImages({ images }: { images: RunImageRef[] }) {
  const { kept, lost } = useMemo(
    () => ({
      kept: images.flatMap((i) => ('id' in i ? [i] : [])),
      lost: images.flatMap((i) => ('problem' in i ? [i] : [])),
    }),
    [images],
  );
  if (!images.length) return null;
  return (
    <div className="run-images">
      {kept.map((i) => (
        <Thumbnail key={i.id} image={i} />
      ))}
      {lost.map((i, n) => (
        <p key={n} className="subtle">
          {imageCaption(i)} was not kept: {i.problem}.
        </p>
      ))}
    </div>
  );
}
