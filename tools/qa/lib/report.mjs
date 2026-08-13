/**
 * Finding collection and the compact console report.
 *
 * The whole point of this suite is that an agent reads the REPORT, never the
 * raw artifacts — so the output has a hard budget: one line per check when it
 * passes, and a short indented block per finding when it does not. Anything
 * longer than that gets written to `out/report.json` for a human or a follow-up
 * query, not printed.
 */

export const OK = 'ok';
export const WARN = 'warn';
export const FAIL = 'fail';

export class Report {
  constructor() {
    /** @type {{tier: string, check: string, status: string, summary: string, findings: any[]}[]} */
    this.sections = [];
    this.startedAt = new Date().toISOString();
  }

  add(tier, check, status, summary, findings = []) {
    this.sections.push({ tier, check, status, summary, findings });
    return this;
  }

  get worst() {
    if (this.sections.some((s) => s.status === FAIL)) return FAIL;
    if (this.sections.some((s) => s.status === WARN)) return WARN;
    return OK;
  }

  get counts() {
    return this.sections.reduce(
      (a, s) => ({ ...a, [s.status]: (a[s.status] ?? 0) + 1 }),
      { ok: 0, warn: 0, fail: 0 },
    );
  }

  /** Total findings across every section — what a caller should act on. */
  get findingCount() {
    return this.sections.reduce((n, s) => n + s.findings.length, 0);
  }

  toJSON() {
    return {
      startedAt: this.startedAt,
      finishedAt: new Date().toISOString(),
      status: this.worst,
      counts: this.counts,
      sections: this.sections,
    };
  }

  /**
   * @param {number} maxFindings per section, so one badly broken check cannot
   * flood the output and push the rest of the report out of view.
   */
  print(maxFindings = 6) {
    const tag = { ok: 'ok  ', warn: 'WARN', fail: 'FAIL' };
    let tier = null;
    for (const s of this.sections) {
      if (s.tier !== tier) {
        tier = s.tier;
        process.stdout.write(`\n${tier}\n`);
      }
      process.stdout.write(`  ${s.check.padEnd(14)} ${tag[s.status]}  ${s.summary}\n`);
      for (const f of s.findings.slice(0, maxFindings)) {
        process.stdout.write(`      - ${typeof f === 'string' ? f : f.message}\n`);
      }
      if (s.findings.length > maxFindings) {
        process.stdout.write(`      … ${s.findings.length - maxFindings} more (see report.json)\n`);
      }
    }
  }
}
