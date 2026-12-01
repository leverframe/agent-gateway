/**
 * Shared agent-target parsing, platform-neutral.
 * Order: explicit "@agent" prefix → platform-specific resolver → default agent.
 * extraMentionResolver(content) returns a lowercase agent name or null.
 */
export function parseAgentTarget(content, router, { extraMentionResolver } = {}) {
  const { mentionPrefix } = router.config.routing;

  const textMatch = content.match(new RegExp(`^${mentionPrefix}(\\w+)`, 'i'));
  if (textMatch) {
    return textMatch[1].toLowerCase();
  }

  if (extraMentionResolver) {
    const resolved = extraMentionResolver(content);
    if (resolved) return resolved;
  }

  return router.defaultAgent;
}
