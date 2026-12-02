// Loop policy helpers (2026-11-13, review of the Lydia Hallie talk, approved by tomiwu).
// Pure functions, plus one atomic status-file writer. Same file in every Sandcastle loop:
// e1003-firmware, automations, e1003-calendar and the project-blueprint template.
// Self-test: `npx tsx .sandcastle/loop-policy-test.mts`.
import { renameSync, writeFileSync } from "node:fs";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export type Phase =
  | "implementer"
  | "xtensa-fixer"
  | "reviewer"
  | "fixer"
  | "fixer-format"
  | "judge";

// ---------- 1. Limit-reset-aware wall-clock wait ----------

// The Claude subscription limit is shared by all Claude models (Opus, Sonnet, Fable).
// Text of a Claude limit: "You've hit your 5-hour limit · resets 6:30pm (UTC)".
// Only this real text is a limit (2026-11-27): a podman/crun error with an old "usage limit"
// line in the log tail paused the loop for 6 h. Other stall words get the short fixed pause.
export const CLAUDE_LIMIT = /hit your (?:[\w-]+ )?limit/i;

export const isClaudeLabel = (label: string) => /^Claude Code\b/.test(label);

// Offset (ms) of an IANA time zone at a UTC instant. Unknown zone: undefined.
function zoneOffsetMs(utcMs: number, zone: string): number | undefined {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(new Date(utcMs));
  } catch {
    return undefined;
  }
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return (
    Date.UTC(
      n("year"),
      n("month") - 1,
      n("day"),
      n("hour"),
      n("minute"),
      n("second"),
    ) -
    Math.floor(utcMs / 1000) * 1000
  );
}

// The next instant after nowMs when the wall clock in `zone` shows hour:minute.
function nextWallTime(
  nowMs: number,
  hour: number,
  minute: number,
  zone: string,
): number | undefined {
  const off = zoneOffsetMs(nowMs, zone);
  if (off === undefined) return undefined;
  const local = new Date(nowMs + off);
  let guess =
    Date.UTC(
      local.getUTCFullYear(),
      local.getUTCMonth(),
      local.getUTCDate(),
      hour,
      minute,
    ) - off;
  const off2 = zoneOffsetMs(guess, zone);
  if (off2 !== undefined && off2 !== off) guess += off - off2;
  // Past by more than 12 h: the clock went over midnight, so the reset is tomorrow
  // (23:00 now, "resets 3:30am"). Past by up to 12 h: stale text; return the past time,
  // do not roll it to tomorrow (limitWait then uses the short fixed pause).
  return guess < nowMs - 12 * 3600_000 ? guess + 24 * 3600_000 : guess;
}

// Parse the reset time from a limit message. Returns epoch ms, or undefined.
// Formats: "resets 6:30pm (UTC)", "resets 18:30 (Europe/Warsaw)", "resets 7pm", "resets in 2 hours".
export function parseResetAt(text: string, nowMs: number): number | undefined {
  const rel = text.match(/resets? in (\d+) ?(minute|min|hour|hr|day)s?\b/i);
  if (rel) {
    const unit = rel[2].toLowerCase();
    const ms = unit.startsWith("m")
      ? 60_000
      : unit.startsWith("d")
        ? 86_400_000
        : 3_600_000;
    return nowMs + Number(rel[1]) * ms;
  }
  const abs = text.match(
    /resets?(?: at)? (\d{1,2})(?::(\d{2}))?(?: ?(am|pm))?(?: \(([A-Za-z_]+(?:\/[A-Za-z_]+)*)\))?/i,
  );
  if (!abs) return undefined;
  let hour = Number(abs[1]);
  const minute = Number(abs[2] ?? "0");
  const ampm = abs[3]?.toLowerCase();
  if (!abs[2] && !ampm) return undefined;
  if (ampm === "pm" && hour < 12) hour += 12;
  if (ampm === "am" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return undefined;
  return nextWallTime(nowMs, hour, minute, abs[4] ?? "UTC");
}

export interface LimitWait {
  untilMs: number;
  reason: string;
}

// How long to wait after a Claude limit: until the parsed reset plus a margin, capped.
// No parsed reset: the fixed pause. Always a wall-clock deadline (a box pause does not freeze it).
export function limitWait(
  text: string,
  nowMs: number,
  pauseMinutes: number,
  maxHours = 6,
  marginMinutes = 2,
): LimitWait {
  let reset = parseResetAt(text, nowMs);
  // A weekly limit names only the hour of a later day ("resets 5am (UTC)" at 06:56 UTC).
  // A past hour then means a later day, not stale text (2026-11-29).
  if (
    reset !== undefined &&
    reset < nowMs - 60_000 &&
    /weekly limit/i.test(text)
  )
    reset += 24 * 3600_000;
  if (reset === undefined)
    return {
      untilMs: nowMs + pauseMinutes * 60_000,
      reason: `no reset time in the message, fixed pause ${pauseMinutes} min`,
    };
  if (reset < nowMs - 60_000)
    return {
      untilMs: nowMs + pauseMinutes * 60_000,
      reason: `reset time ${new Date(reset).toISOString()} is in the past (stale text), fixed pause ${pauseMinutes} min`,
    };
  const until = Math.min(
    Math.max(reset, nowMs) + marginMinutes * 60_000,
    nowMs + maxHours * 3600_000,
  );
  return {
    untilMs: until,
    reason: `limit resets ${new Date(reset).toISOString()}`,
  };
}

// Log text written after an attempt started. `start` is the newest phase log and its size
// at the start. A new file (or a shorter one) is new text in full.
export function freshLogText(
  file: string | undefined,
  text: string,
  start: { file?: string; size: number },
): string {
  if (!file) return "";
  if (file !== start.file || text.length < start.size) return text;
  return text.slice(start.size);
}

// Next agent after a stall. A Claude limit skips the other Claude agents (same shared limit).
// Returns -1 when no agent is left (the caller pauses).
export function nextAgentAfterStall(
  labels: string[],
  index: number,
  failureText: string,
): number {
  if (isClaudeLabel(labels[index]) && CLAUDE_LIMIT.test(failureText)) {
    for (let i = index + 1; i < labels.length; i++)
      if (!isClaudeLabel(labels[i])) return i;
    return -1;
  }
  return index + 1 < labels.length ? index + 1 : -1;
}

// Before a phase: go back to the first agent (Claude) when its limit has reset.
export function agentBeforePhase(
  labels: string[],
  index: number,
  claudeResetAtMs: number | undefined,
  nowMs: number,
): number {
  if (claudeResetAtMs === undefined || isClaudeLabel(labels[index]))
    return index;
  return nowMs >= claudeResetAtMs ? 0 : index;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Wall-clock sleep: poll Date.now(), so a suspended box does not extend the wait.
export async function sleepUntil(
  deadlineMs: number,
  pollMs = 5_000,
): Promise<void> {
  for (;;) {
    const left = deadlineMs - Date.now();
    if (left <= 0) return;
    await sleep(Math.min(pollMs, left));
  }
}

// ---------- 9. Effort for each phase ----------

// A check log with only format or clippy failures (no failed test, no compile error).
export function isFormatOnlyFailure(log: string): boolean {
  const formatOrLint =
    /^Diff in |rustfmt|prettier|biome format|clippy::|eslint|^warning: /m.test(
      log,
    );
  const hard =
    /test result: FAILED|panicked at|error\[E\d{4}\]|\bFAILED\b|AssertionError|failures?:|coverage .*(below|less)|CRAP/i.test(
      log,
    );
  return formatOrLint && !hard;
}

const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
// Effort per phase. Env overrides: EFFORT_IMPLEMENTER, EFFORT_REVIEWER, EFFORT_FIXER, EFFORT_FIXER_FORMAT.
export function effortFor(
  phase: Phase,
  env: Record<string, string | undefined> = process.env,
): Effort {
  const defaults: Record<Phase, Effort> = {
    implementer: "high",
    "xtensa-fixer": "medium",
    reviewer: "high",
    fixer: "medium",
    "fixer-format": "low",
    judge: "high",
  };
  const key = `EFFORT_${phase.toUpperCase().replace(/-/g, "_")}`;
  const v = env[key];
  return v && EFFORTS.has(v) ? (v as Effort) : defaults[phase];
}

export const phaseOfName = (name: string, checkLog = ""): Phase =>
  name === "implementer"
    ? "implementer"
    : name.startsWith("judge")
      ? "judge"
      : name === "reviewer"
        ? "reviewer"
        : name.startsWith("xtensa-fixer")
          ? "xtensa-fixer"
          : isFormatOnlyFailure(checkLog)
            ? "fixer-format"
            : "fixer";

// ---------- Status file (replaces the one-line model file, which stays for old scripts) ----------

export interface LoopStatus {
  phase: string;
  model: string;
  agent: string;
  issue: number | null;
  startedAt: string;
  lastOutputAt: string | null;
  pid: number;
  updatedAt?: string;
  note?: string;
}

// Atomic write (temp file + rename), mode 600. A failed write never stops the loop.
export function writeStatus(file: string, status: LoopStatus): void {
  try {
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(
      tmp,
      `${JSON.stringify({ ...status, updatedAt: new Date().toISOString() }, null, 2)}\n`,
      { mode: 0o600 },
    );
    renameSync(tmp, file);
  } catch (e) {
    console.log(
      `Cannot write the status file ${file}: ${`${e}`.slice(0, 200)}`,
    );
  }
}

export const modelOfLabel = (label: string) =>
  label.match(/\(([^)]+)\)/)?.[1] ?? label;

// ---------------------------------------------------------------------------
// Merge gate (cemetery-run-demo, 2026-11-26). Input: the "jobs" arrays of
// `gh run view <id> --json jobs` for every run on the PR head commit.
// Each required job must exist and have conclusion "success". A failure of a
// job with the same name in any run wins. "skipped" or missing blocks a merge.
// ---------------------------------------------------------------------------
export interface CiJob {
  name: string;
  conclusion: string | null;
}
export function jobGate(
  jobs: CiJob[],
  required: string[],
): { ok: boolean; note: string } {
  const seen = new Map<string, string>();
  for (const j of jobs) {
    const c = j.conclusion || "pending";
    if (seen.get(j.name) !== "failure") seen.set(j.name, c);
  }
  const bad = required.filter((r) => seen.get(r) !== "success");
  return {
    ok: bad.length === 0,
    note: bad.length
      ? `not success: ${bad.map((r) => `${r}=${seen.get(r) ?? "missing"}`).join(", ")}`
      : `all required jobs success: ${required.join(", ")}`,
  };
}

// One webhook event per state change. send() returns true only when the state
// key of the event differs from the last key sent for that event name.
// A repeat of the same state is sent again after `repeatMs` (default: never), so a loop
// that stays blocked reports it again (2026-11-29: blocked 14 h with one loop_idle).
export class EventDeduper {
  private last = new Map<string, { key: string; at: number }>();
  shouldSend(
    event: string,
    stateKey: string,
    nowMs = Date.now(),
    repeatMs = Number.POSITIVE_INFINITY,
  ): boolean {
    const prev = this.last.get(event);
    if (prev && prev.key === stateKey && nowMs - prev.at < repeatMs)
      return false;
    this.last.set(event, { key: stateKey, at: nowMs });
    return true;
  }
}

// A failed issue gets another try after `retryMs`, at most `maxTries` more times
// per loop run. Before (2026-11-28) a failed issue blocked all its dependents
// until a manual restart.
export function failedRetryDue(
  failedAtMs: number,
  tries: number,
  nowMs: number,
  retryMs: number,
  maxTries: number,
): boolean {
  return tries < maxTries && nowMs - failedAtMs >= retryMs;
}

// The newest remote branch of an earlier try for the issue (sandcastle/issue-N-<ms>).
// A new try continues on it, so the work of a stopped implementer is not lost.
export function earlierBranchFor(
  issue: number,
  branches: string[],
): string | undefined {
  const re = new RegExp(`^sandcastle/issue-${issue}-(\\d+)$`);
  return branches
    .map((b) => b.replace(/^refs\/heads\//, ""))
    .filter((b) => re.test(b))
    .sort((a, b) => Number(re.exec(b)![1]) - Number(re.exec(a)![1]))[0];
}

// ---------------------------------------------------------------------------
// Robustness (cemetery-run-demo, 2026-11-27). A transient network error of the
// agent (DNS, reset, timeout) is a stall with a short pause, not a crash.
// A container that podman cannot remove is removed by its name from the error.
// ---------------------------------------------------------------------------
export const NETWORK_ERROR =
  /EAI_AGAIN|ENOTFOUND|ECONNRESET|ETIMEDOUT|ECONNREFUSED|socket hang up|Can't reach the API server/i;

export function containerNameOf(text: string): string | undefined {
  return /sandcastle-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/.exec(
    text,
  )?.[0];
}

// ---------------------------------------------------------------------------
// Image check (cemetery-run-demo, 2026-11-27). Sandcastle reports ANY error of
// `podman image inspect` as "not found locally". A storage lock or a busy podman
// gives the same text. So: classify the inspect result, wait and retry, and
// rebuild only our own tag when the image is really gone after all retries.
// ---------------------------------------------------------------------------
export type ImageCheck = "ok" | "missing" | "transient";
export function classifyImageCheck(
  exitCode: number | null,
  stderr: string,
): ImageCheck {
  if (exitCode === 0) return "ok";
  if (/image not known|no such image|image not found/i.test(stderr))
    return "missing";
  return "transient";
}

export const IMAGE_CHECK_RETRIES = 5;
export type ImageStep = "use" | "wait" | "rebuild" | "give-up";
// attempt: 0-based number of the check. rebuilt: a rebuild was already tried.
export function imageRecoveryStep(
  check: ImageCheck,
  attempt: number,
  rebuilt: boolean,
): ImageStep {
  if (check === "ok") return "use";
  if (attempt + 1 < IMAGE_CHECK_RETRIES) return "wait";
  if (check === "missing" && !rebuilt) return "rebuild";
  return "give-up";
}

export const IMAGE_CREATE_ERROR =
  /not found locally|image not known|no such image/i;

// Store health (2026-12-02): after a box reboot, `podman image exists` can still
// succeed while a layer dir has leftover `diff1` and no `diff`. A later create
// then fails with "Stat .../overlay/.../diff: no such file". start-loop.sh
// inspects the image and runs a short `podman run --rm`. Any failure -> rebuild.
export type StoreHealth = "ok" | "rebuild";
export function classifyStoreHealth(
  inspectExit: number | null,
  runExit: number | null,
): StoreHealth {
  return inspectExit === 0 && runExit === 0 ? "ok" : "rebuild";
}

// Highest priority first, then lowest number. An issue with an open PR comes
// first, so a restart finishes in-progress work (2026-12-02: #32 is high and
// was started before the open PR #44 of #11).
export function compareReadyIssues(
  a: { number: number; priority: number },
  b: { number: number; priority: number },
  openPrIssues: ReadonlySet<number>,
): number {
  const ap = openPrIssues.has(a.number) ? 0 : 1;
  const bp = openPrIssues.has(b.number) ? 0 : 1;
  return ap - bp || a.priority - b.priority || a.number - b.number;
}

// Issue number from a Sandcastle branch name, or undefined.
export function issueFromBranch(name: string): number | undefined {
  const m = /(?:^|\/)sandcastle\/issue-(\d+)-\d+$/.exec(name);
  return m ? Number(m[1]) : undefined;
}

// ---------------------------------------------------------------------------
// Visual judge (Tomasz, 2026-11-27). A separate read-only agent (JUDGE_MODEL, a
// thinking model at high effort) compares Playwright screenshots with docs/targets
// and docs/ref and writes a verdict. The implementer does not judge its own look.
// ---------------------------------------------------------------------------
const UI_PATH =
  /^(src\/render\/|src\/ui\/|src\/.*\.css$|index\.html$|public\/)/;
export function needsVisualJudge(
  labels: readonly string[],
  body: string,
  changedFiles: readonly string[],
): boolean {
  if (labels.some((l) => /^(visual|ui)$/i.test(l))) return true;
  if (/visual match/i.test(body)) return true;
  return changedFiles.some((f) => UI_PATH.test(f.trim()));
}

export interface JudgeVerdict {
  verdict: "pass" | "fail" | "missing";
  gaps: string[];
}
// The judge writes `.sandcastle/context/judge.md` with a line `VERDICT: PASS` or
// `VERDICT: FAIL` and one line per gap: `gap: <what> -> <fix>`.
export function parseJudgeVerdict(text: string): JudgeVerdict {
  const m = /^\s*VERDICT:\s*(PASS|FAIL)\b/im.exec(text);
  const gaps = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^[-*]?\s*gap:/i.test(l))
    .map((l) => l.replace(/^[-*]?\s*gap:\s*/i, ""));
  if (!m) return { verdict: "missing", gaps };
  return { verdict: m[1].toUpperCase() === "PASS" ? "pass" : "fail", gaps };
}

export type JudgeStep = "pass" | "fix" | "give-up";
// round: 1-based judge round. A missing verdict counts as a fail (the judge must write it).
export function judgeNextStep(
  v: JudgeVerdict,
  round: number,
  maxRounds: number,
): JudgeStep {
  if (v.verdict === "pass") return "pass";
  return round < maxRounds ? "fix" : "give-up";
}

// Remove secrets from text before a log line: `-e KEY=value` of podman and GitHub tokens.
export function redactSecrets(text: string): string {
  return text
    .replace(/(-e\s+[A-Z][A-Z0-9_]*=)\S+/g, "$1***")
    .replace(/\b(github_pat_|gh[pousr]_)[A-Za-z0-9_]{10,}/g, "$1***")
    .replace(/(Bearer\s+)\S+/gi, "$1***");
}

// CI state of a PR head (2026-11-27). Right after a push, `gh pr view` can still return the
// old head, whose run failed; the loop then saw "failure" for a commit that CI had not run
// yet. With `expected` (the pushed SHA) an older head counts as pending.
export type CiState = "none" | "pending" | "success" | "failure";
export function ciStateOf(
  prHead: string,
  expected: string | undefined,
  runs: readonly { status: string; conclusion: string }[],
): CiState {
  if (expected && prHead !== expected) return "pending";
  if (runs.length === 0) return "none";
  if (runs.some((r) => r.status !== "completed")) return "pending";
  return runs.every(
    (r) => r.conclusion === "success" || r.conclusion === "skipped",
  )
    ? "success"
    : "failure";
}

// Resume of an open PR (2026-11-27). A PR with the label `visual-fail` must not be merged
// by the CI path. The loop gives it one new judge/fix run per loop start, then waits.
export type ResumeAction = "visual-retry" | "wait" | "ci";
export function resumeAction(
  labels: readonly string[],
  retriedThisRun: boolean,
): ResumeAction {
  if (!labels.includes("visual-fail")) return "ci";
  return retriedThisRun ? "wait" : "visual-retry";
}
