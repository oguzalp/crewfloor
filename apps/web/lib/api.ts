/** A zod issue from a 400 response; `path[0]` names the request field. */
export type ApiIssue = { path: (string | number)[]; message: string };

// Verbatim from classic/manager.tsx: keeps the launch/continue/retry Idempotency-Key stable
// across an uncertain response and a reload (the am-intent-<sha256> sessionStorage key).
// Chat messages are runs too, so they share it.
export async function request(
  url: string,
  body?: unknown,
  method?: string,
  init?: { signal?: AbortSignal },
) {
  const encoded = body === undefined ? undefined : JSON.stringify(body);
  const isLaunch =
    body !== undefined &&
    /^\/(?:runs(?:\/[^/]+\/(?:continue|retry|review))?|conversations(?:\/[^/]+\/messages)?)$/.test(
      url,
    );
  let intentKey: string | undefined;
  let id: string = crypto.randomUUID();
  if (isLaunch) {
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(url + '\n' + encoded),
    );
    intentKey =
      'am-intent-' +
      Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    id = sessionStorage.getItem(intentKey) || id;
    sessionStorage.setItem(intentKey, id);
  }
  const response = await fetch('/api/v1' + url, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': id },
    ...(encoded !== undefined ? { body: encoded } : {}),
    ...(init?.signal ? { signal: init.signal } : {}),
  });
  // A proxy or a crashed server can answer with HTML or nothing; say what happened instead of
  // surfacing a JSON parse error.
  const text = await response.text();
  const data = parseReply(text, response);
  if (intentKey && (response.ok || response.status < 500)) sessionStorage.removeItem(intentKey);
  if (!response.ok)
    throw Object.assign(new Error(data.error || 'Request failed'), {
      status: response.status,
      issues: data.issues as ApiIssue[] | undefined,
    });
  return data;
}

/**
 * The reply as JSON. A proxy or a crashed server can answer with HTML or nothing: an error reply
 * then names the status, and an OK one that cannot be read throws, instead of a JSON parse error.
 */
function parseReply(text: string, response: Response): any {
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    if (response.ok)
      throw Object.assign(new Error('The server sent an unreadable reply'), {
        status: response.status,
      });
    return { error: `The server answered ${response.status} ${response.statusText}`.trim() };
  }
}
