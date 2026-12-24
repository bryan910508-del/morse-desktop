// #707: «신고하고 차단». The two go side by side, the block first: neither waits for the other's answer, so a report that is
// slow or refused does not leave the person unblocked. What has gone through is not sent again by another press.
export interface ReportProgress { reported: boolean; blocked: boolean }
export interface ReportOutcome extends ReportProgress { reportError: unknown; blockError: unknown }
export async function sendReport(done: ReportProgress, report: () => Promise<unknown>, block: (() => Promise<unknown>) | null): Promise<ReportOutcome> {
  const blocking = block && !done.blocked ? block() : null, reporting = done.reported ? null : report()
  const [blocked, reported] = await Promise.allSettled([blocking, reporting])
  return { blocked: done.blocked || (block !== null && blocked.status === 'fulfilled'), reported: reported.status === 'fulfilled',
    blockError: blocked.status === 'rejected' ? blocked.reason : null, reportError: reported.status === 'rejected' ? reported.reason : null }
}
