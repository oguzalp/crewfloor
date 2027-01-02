import { z } from 'zod';

/** #285: the browser an agent works with: none, or a clean one of its own for each run. */
export const agentBrowserSchema = z
  .object({
    mode: z.enum(['off', 'own']).default('off'),
    /** The browser's own tools skip the approval inbox; see `browserCallAllowed` for the limits. */
    withoutAsking: z.boolean().default(true),
    /** The agent is told to add the screenshots that show its result to the task. */
    proof: z.boolean().default(false),
  })
  .strict();
export type AgentBrowser = z.infer<typeof agentBrowserSchema>;
export const noBrowser: AgentBrowser = { mode: 'off', withoutAsking: true, proof: false };

/** What a run carries: its agent has a browser, and whether that browser may act without asking. */
export type RunBrowser = { withoutAsking: boolean };

/** The plugin that gives Claude agents their browser, and the list it is installed from. */
export const BROWSER_PLUGIN = 'playwright';
export const BROWSER_PLUGIN_ID = `${BROWSER_PLUGIN}@anthropic-plugin-directory`;
/** The MCP server that gives the other runtimes the same browser. */
export const BROWSER_SERVER = 'browser';
/** Where Playwright keeps its files in a run's folder; it writes a `.gitignore` there itself. */
export const BROWSER_FILES = '.playwright-mcp';

/** A runner's `providers.browser`, as its heartbeat reports it. */
export const browserReportSchema = z.object({
  ready: z.boolean(),
  /** The command that installs the browser on that machine. */
  install: z.string().max(200),
});
export type BrowserReport = z.infer<typeof browserReportSchema>;

/** Follows the instructions of every agent with a browser; elsewhere the files end up in its diff. */
export const BROWSER_FILES_PROMPT =
  `Browser files: save screenshots and other files of the browser in ${BROWSER_FILES}/, which Git ` +
  `ignores, unless the task asks for them in the project.`;

/** Follows the agent's instructions when Add proof to the task is on. */
export const BROWSER_PROOF_PROMPT =
  `Proof: when your work has a result that a browser can show, take a screenshot of it at the end. ` +
  `Save it with the file name ${BROWSER_FILES}/<short-name>.png and hand that file over with the ` +
  `add_deliverable tool, with a title that says what it shows. One to three pictures are enough.`;

// Left out on purpose: browser_evaluate and browser_run_code_unsafe run free code, and
// browser_file_upload and browser_drop send files to a page. A tool Playwright adds later asks too.
const plainTools = new Set([
  'browser_click',
  'browser_close',
  'browser_console_messages',
  'browser_drag',
  'browser_emulate_media',
  'browser_fill_form',
  'browser_find',
  'browser_handle_dialog',
  'browser_hover',
  'browser_navigate',
  'browser_navigate_back',
  'browser_network_request',
  'browser_network_requests',
  'browser_press_key',
  'browser_resize',
  'browser_select_option',
  'browser_snapshot',
  'browser_tabs',
  'browser_take_screenshot',
  'browser_type',
  'browser_wait_for',
]);
const browserTool = new RegExp(
  `^mcp__(?:${BROWSER_SERVER}|plugin_${BROWSER_PLUGIN}_[A-Za-z0-9-]+)__(browser_\\w+)$`,
);
/** Those of them that can also save what they return as a file. */
const savingTools = /^browser_(console_messages|find|network_requests?|snapshot|take_screenshot)$/;
const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Playwright writes `filename` into the run's folder, so only its own folder is free to all. */
const ownFile = (file: string) => {
  const parts = file.replace(/^\.\//, '').split(/[/\\]/);
  return parts.length > 1 && parts[0] === BROWSER_FILES && !parts.includes('..');
};

/**
 * The browser tool a request names. OpenCode asks over ACP with `<server>_<tool>` as the title and
 * kind `other` (seen in 1.19.6), and leaves the input out.
 */
function toolOf(request: Record<string, unknown>) {
  if (request.method === 'session/request_permission')
    return request.kind === 'other'
      ? new RegExp(`^${BROWSER_SERVER}_(browser_\\w+)$`).exec(text(request.title))?.[1]
      : undefined;
  return browserTool.exec(text(request.toolName))?.[1];
}

/**
 * Whether Use the browser without asking covers this call. Everything it does not cover follows the
 * agent's permissions: free code, file uploads, and saving a file where only a writer may.
 */
export function browserCallAllowed(
  browser: RunBrowser | null | undefined,
  request: Record<string, unknown>,
  mayWrite: boolean,
) {
  if (!browser?.withoutAsking) return false;
  const tool = toolOf(request);
  if (!tool || !plainTools.has(tool)) return false;
  const input = (request.input ?? {}) as Record<string, unknown>;
  const hidden = !!request.method && savingTools.test(tool) && !Object.keys(input).length;
  if (hidden) return mayWrite;
  return input.filename === undefined || mayWrite || ownFile(text(input.filename));
}
