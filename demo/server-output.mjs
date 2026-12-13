// Demo server output review (TD-01b, FC-050 O-1). The blocking patterns of the update procedure's "Server output review"
// (docs: planning/td01b-public-demo/UPDATE-PROCEDURE.md), applied to the output `demo:check --full` captures from its
// servers. A finding fails the check; the captured logs stay in the run's folder for review.

/** Each pattern names what a matching line means. Keep in step with UPDATE-PROCEDURE "Server output review". */
export const BLOCKING_PATTERNS = [
  { pattern: /failed to get redirect response|failed to forward action response/i, meaning: 'Next could not stream a server action\'s result (PRA-008)' },
  { pattern: /Network access is disabled in Demo Mode/, meaning: 'an integration reached out without handling the refusal; it should report "not connected"' },
  { pattern: /Demo snapshot format is not supported/, meaning: 'the snapshot does not match this build' },
  { pattern: /Demo journal:|DEMO_SESSION_SECRET is not configured|The demo database is not part of this build/, meaning: 'a journal or Demo Mode configuration error' },
  { pattern: /unhandled ?rejection|uncaught ?exception/i, meaning: 'an unhandled rejection or exception' },
  { pattern: /^\s*⨯ /, meaning: 'a server error reported by Next' },
  { pattern: /^\s{2,}at \S/, meaning: 'a stack trace' },
  { pattern: /\b5\d\d (Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout)\b/i, meaning: 'a 5xx response' },
]

/** Expected and harmless (UPDATE-PROCEDURE): never a finding, even if a later pattern would match. */
export const EXPECTED_PATTERNS = [/metadataBase/, /outputFileTracingRoot/]

/** Returns one finding per line of `text` that matches a blocking pattern: `{ line, text, meaning }` (line counted from 1). */
export function reviewServerOutput(text) {
  const findings = []
  text.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim() || EXPECTED_PATTERNS.some((pattern) => pattern.test(line))) return
    const match = BLOCKING_PATTERNS.find(({ pattern }) => pattern.test(line))
    if (match) findings.push({ line: index + 1, text: line.trim(), meaning: match.meaning })
  })
  return findings
}
