/**
 * #24: the tracker's own id for a task (`ALP-93`, `#12`, `ENG-4`), read from its link so every
 * tracker shows the id people use; null for local tasks and links without one.
 */
export function taskKey(task: { externalUrl?: string | null }): string | null {
  const url = task.externalUrl;
  if (!url) return null;
  const linear = /linear\.app\/[^/]+\/issue\/([a-z0-9]+-\d+)/i.exec(url);
  if (linear) return linear[1].toUpperCase();
  const github = /github\.com\/[^/]+\/[^/]+\/issues\/(\d+)/.exec(url);
  if (github) return `#${github[1]}`;
  const jira = /\/browse\/([A-Z][A-Z0-9_]*-\d+)/.exec(url);
  if (jira) return jira[1];
  return null;
}

/** #226: the number a task shows everywhere: the tracker's own, else the start of its id. */
export const taskCode = (task: Record<string, any>) =>
  taskKey(task) ?? `TASK · ${task.id.slice(0, 8)}`;
