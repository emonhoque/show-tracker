// The command line's exit-code contract for `load` and `dry-run`, as pure functions of what runLoad (or a thrown failure) reported.
//
// Exit codes: 0 ok; 1 failed and rolled back, the rollback proved clean (a retry is safe); 4 COMMITTED but not independently verified
// (investigate); 5 the rollback left state behind; 6 the outcome is NOT established (do not retry, inspect the target first).
// 7 the outcome was established and is success (0) but its evidence could not be output or written (the outcome stands; keep the log).
// (2 and 3 are raised by the caller for a stop before any write and a refused target.)
//
// Handling is explicit and exhaustive per status. A status only counts as a success or a clean rollback when the rest of the result
// agrees with it (the committed flag, the verification, the rollback check, the independent post-commit check). A status the
// contract does not know, or one whose fields contradict it, fails closed: it is never exit 0, and it is reported as 4 when the
// result says a commit happened and as 6 (state not established, do not retry) otherwise.

export const EXIT = { OK: 0, ROLLED_BACK: 1, COMMITTED_NOT_VERIFIED: 4, ROLLBACK_NOT_CLEAN: 5, STATE_NOT_ESTABLISHED: 6, EVIDENCE_FAILED: 7 }

/** Every status runLoad can return. A test pins this list to the statuses the code actually produces. */
export const LOAD_STATUSES = [
  'committed-verified',
  'dry-run-ok-rolled-back',
  'dry-run-verification-failed-rolled-back',
  'rolled-back-verification-failed',
  'rolled-back-commit-rejected',
  'interrupted-rolled-back',
  'rollback-not-clean',
  'COMMIT-OUTCOME-UNCERTAIN',
  'interrupted-rollback-unconfirmed',
  'COMMITTED-UNEXPECTEDLY',
  'COMMITTED-POST-COMMIT-VERIFICATION-FAILED',
  'COMMITTED-POST-COMMIT-VERIFICATION-ERROR',
]

const MSG = {
  verificationFailed: 'Verification failed: the transaction was rolled back and nothing was committed.',
  commitRejected: 'The database rejected COMMIT: the transaction was rolled back and the target was proved unchanged. Nothing was committed.',
  interrupted: 'The database session ended before COMMIT; the target was proved unchanged. Nothing was committed.',
  notClean: 'The rollback left state behind, or the target was changed by something else. Do not use this target; inspect it.',
  uncertain: 'The connection ended while COMMIT was awaiting confirmation and the outcome could not be established. Do NOT retry. Run "verify" against the target, or inspect it, to learn the real state.',
  unconfirmed: 'The database session ended and the state of the target could not be confirmed. Do NOT retry until the target has been inspected.',
  committedBad: 'THE IMPORT IS COMMITTED and its independent verification failed or could not complete. Investigate before using this target.',
  inconsistent: 'The import reported an outcome that is unknown or contradicts itself, so it is treated as NOT established. Do NOT retry. Inspect the target (or run "verify") to learn the real state.',
  inconsistentCommitted: 'The import reported an inconsistent outcome that includes a commit. Treat the target as COMMITTED and investigate before using it.',
}

/** @returns {{ code: number, message: string|null, consistent: boolean }} */
export function exitForLoad(command, result) {
  const done = (code, message, consistent = true) => ({ code, message, consistent })
  const closed = () => (result?.committed === true ? done(EXIT.COMMITTED_NOT_VERIFIED, MSG.inconsistentCommitted, false) : done(EXIT.STATE_NOT_ESTABLISHED, MSG.inconsistent, false))
  if (!result || typeof result !== 'object' || (command !== 'load' && command !== 'dry-run')) return closed()
  const dry = command === 'dry-run'
  const verified = result.verification?.ok === true
  const failedVerification = !!result.verification && result.verification.ok !== true
  // A rollback is only reported as clean when the result also says nothing was committed and the rollback check proved it.
  const cleanRollback = result.committed === false && result.rollbackCheck?.ok === true
  const committedAndVerified = result.committed === true && result.postCommit?.ok === true && verified &&
    ['confirmed', 'recovered-after-connection-loss'].includes(result.commitConfirmation)

  switch (result.status) {
    case 'committed-verified':
      return !dry && committedAndVerified ? done(EXIT.OK, null) : closed()
    case 'dry-run-ok-rolled-back':
      return dry && cleanRollback && verified ? done(EXIT.OK, null) : closed()
    case 'dry-run-verification-failed-rolled-back':
      return dry && cleanRollback && failedVerification ? done(EXIT.ROLLED_BACK, MSG.verificationFailed) : closed()
    case 'rolled-back-verification-failed':
      return !dry && cleanRollback && failedVerification ? done(EXIT.ROLLED_BACK, MSG.verificationFailed) : closed()
    case 'rolled-back-commit-rejected':
      return !dry && cleanRollback && verified ? done(EXIT.ROLLED_BACK, MSG.commitRejected) : closed()
    case 'interrupted-rolled-back':
      return cleanRollback && result.retryAllowed === true ? done(EXIT.ROLLED_BACK, MSG.interrupted) : closed()
    case 'rollback-not-clean':
      return result.committed === false ? done(EXIT.ROLLBACK_NOT_CLEAN, MSG.notClean) : closed()
    case 'COMMIT-OUTCOME-UNCERTAIN':
      return done(EXIT.STATE_NOT_ESTABLISHED, MSG.uncertain)
    case 'interrupted-rollback-unconfirmed':
    case 'COMMITTED-UNEXPECTEDLY':
      return done(EXIT.STATE_NOT_ESTABLISHED, MSG.unconfirmed)
    case 'COMMITTED-POST-COMMIT-VERIFICATION-FAILED':
    case 'COMMITTED-POST-COMMIT-VERIFICATION-ERROR':
      return done(EXIT.COMMITTED_NOT_VERIFIED, MSG.committedBad)
    default:
      return closed()
  }
}

/**
 * The result was established but its evidence could not be printed or written. Every established code stays (a COMMIT that happened is
 * never reported as an ordinary failure); only a success is downgraded to 7, because a run without its evidence is not a finished run.
 */
export function exitAfterEvidenceFailure(outcome) {
  const code = outcome?.code === EXIT.OK ? EXIT.EVIDENCE_FAILED : (Number.isInteger(outcome?.code) ? outcome.code : EXIT.STATE_NOT_ESTABLISHED)
  return { code, message: code === EXIT.EVIDENCE_FAILED ? 'The run succeeded but its evidence could not be output or written. Keep this terminal log; do not rerun a committed load' : 'The evidence for this run could not be output or written' }
}

/**
 * An unexpected failure that carries a rollback check (runLoad attaches it after rolling back). A failed or unavailable check is never
 * an ordinary failure: a completed check that found state behind is 5; a check that could not be completed (or says nothing) is 6.
 * Returns null when there is no rollback check to act on, or it proved the rollback clean (the caller then reports the failure itself).
 */
export function exitForFailure(error) {
  const rc = error?.rollbackCheck
  if (rc === undefined || rc === null) return null
  if (rc.ok === true) return null
  if (rc.ok === false && !rc.error) return { code: EXIT.ROLLBACK_NOT_CLEAN, message: MSG.notClean }
  return { code: EXIT.STATE_NOT_ESTABLISHED, message: 'The import failed and the check that the rollback left the target unchanged could not be completed. Do NOT retry until the target has been inspected.' }
}
