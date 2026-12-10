/**
 * Full names of the agents the browser specs create, so teardown can archive leftovers and leave
 * every other agent alone. Suffixes are `Date.now().toString(36)` (8 chars) or its last 6 or 5; requiring a digit
 * keeps real names like "Gate keeper" out and may leave a rare all-letter fixture behind.
 * Keep in step with the specs: a new spec agent name needs a pattern here.
 */
export const fixtureAgentPatterns = [
  /^(Desk|Sender|Target|Team [123]) (?=[a-z]*\d)[0-9a-z]{6}$/, // office
  /^(Dev|Pin|Hold|Launch|Panel) (?=[a-z]*\d)[0-9a-z]{6}$/, // agents
  /^Gate (?=[a-z]*\d)[0-9a-z]{6}$/, // approvals
  /^(Sup|Lead|Copy) (?=[a-z]*\d)[0-9a-z]{5}$/, // hire
  /^Cal (?=[a-z]*\d)[0-9a-z]{8}$/, // calendar
  /^Ctx (?=[a-z]*\d)[0-9a-z]{8}$/, // lean-defaults
  /^Chat(?=[a-z]*\d)[0-9a-z]{8}$/, // chat
  /^Ceo(?=[a-z]*\d)[0-9a-z]{8}$/, // ceo
  /^Wf(?=[a-z]*\d)[0-9a-z]{8}$/, // workflows
  /^Voice\d{8}$/, // voice
];

export const isFixtureAgent = (name: string) =>
  fixtureAgentPatterns.some((pattern) => pattern.test(name));
