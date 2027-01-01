import { z } from 'zod';

/** #284: pictures a run's tools returned, shared by the API, runner and web app. */
export const RUN_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGES_PER_RUN = 100;
export const RUN_IMAGES_MAX_BYTES = 50 * 1024 * 1024;
/** Carries the upload's metadata as `encodeURIComponent(JSON)`; the body is the picture itself. */
export const RUN_IMAGE_HEADER = 'x-crewfloor-run-image';

const caption = {
  /** The file name the agent gave it. */
  name: z.string().min(1).max(200).optional(),
  /** The address of the page it shows. */
  page: z.string().min(1).max(500).optional(),
};

export const runImageUploadSchema = z
  .object({
    toolCallId: z.string().min(1).max(200),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    ...caption,
  })
  .strict();
export type RunImageUpload = z.infer<typeof runImageUploadSchema>;

/** What a tool event keeps of a picture: where it is stored, or why it is not. */
export const runImageRefSchema = z.union([
  z.object({ id: z.guid(), ...caption }),
  z.object({ problem: z.string().min(1).max(300), ...caption }),
]);
export type RunImageRef = z.infer<typeof runImageRefSchema>;

export type RunImage = {
  id: string;
  name: string | null;
  page: string | null;
  mime: string;
  size: number;
  createdAt: string;
};
