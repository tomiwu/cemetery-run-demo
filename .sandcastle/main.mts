// Sandcastle loop for cemetery-run-demo: implement -> review -> check -> PR -> CI -> squash merge.
// Generalized from the crap4s and automations loops.
//
// For each iteration, the host does these steps:
//   1. Select the open issue with the "Sandcastle" label that has no open
//      "Blocked by #N" issue. Take the highest priority label, then the lowest number.
//   2. Create a sandbox on the branch "sandcastle/issue-<N>-<time>".
//   3. Run the implementer agent, then the reviewer agent.
//   4. Run the checks from .sandcastle/checks.json in the sandbox.
//   5. If a check fails, run the fixer agent. Retry up to MAX_FIX_ATTEMPTS.
//   6. Push the branch, open a PR, wait for CI. Squash-merge (--match-head-commit) only when
//      every required CI job has conclusion "success" (Tomasz, t5u, 2026-11-26).
// See the policy block at the end of this file (idle polling, webhook events).
// The agent is always Claude Code on the local machine. Do not use cloud agents.
//
// Loop policy (tomiwu 2026-11-13, review of the Lydia Hallie talk; helpers in loop-policy.mts):
//  1. A Claude limit ("resets 6:30pm (UTC)"): skip the other Claude models (one shared limit),
//     pause until the parsed reset on the wall clock (a suspended box does not freeze the wait).
//  2. Claude Code reads the committed .claude/settings.json: a Stop hook (exit 2 until there is a
//     commit, a clean tree, a ## Verification section, and .claude/hooks/fast-checks.sh passes).
//     Active only with LOOP_STOP_GATE=1 (this loop sets it). One forced retry (stop_hook_active).
//  3. idleTimeoutSeconds 1800 for every agent run.
//  4. Optional early host check after the implementer, before the reviewer: "earlyHostCheck" in
//     .sandcastle/checks.json (for example a cross-compile that the sandbox image cannot run).
//  5. permissions.deny in .claude/settings.json (works with --dangerously-skip-permissions).
//  6. Short prompts: only facts that the code does not show; inline issue limit 15 KB.
//  7. The reviewer checks the acceptance criteria first and lists bugs. REVIEW_MODEL.
//  7b. Visual judge (UI issues: label visual/ui, "Visual match" in the issue, or a render/UI file
//      changed): a separate read-only agent (JUDGE_MODEL, EFFORT_JUDGE high) takes Playwright
//      screenshots, compares them with docs/targets and docs/ref and writes PASS/FAIL plus gaps.
//      FAIL: visual-fixer fixes the gaps, checks run, the judge looks again (JUDGE_ROUNDS).
//      Still FAIL: the PR opens with needs-validation and the loop does not merge it.
//  8. ## Verification = the command and the pasted tail of its real output; before/after numbers.
//  9. Effort per phase (EFFORT_<PHASE>; a format/lint-only fixer uses low).
//  Status file STATUS_FILE (JSON: phase, model, issue, startedAt, lastOutputAt).
//
// Usage:
//   MAX_ITERATIONS=10 npx tsx .sandcastle/main.mts
//   DRY_RUN=1 npx tsx .sandcastle/main.mts      (print the next issue, run no agent)
//   SKIP_ISSUES=12,14 npx tsx .sandcastle/main.mts

import * as sandcastle from "@ai-hero/sandcastle";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  type CiJob,
  CLAUDE_LIMIT,
  resumeAction,
  failedRetryDue,
  earlierBranchFor,
  ciStateOf,
  judgeNextStep,
  needsVisualJudge,
  parseJudgeVerdict,
  redactSecrets,
  IMAGE_CHECK_RETRIES,
  IMAGE_CREATE_ERROR,
  classifyImageCheck,
  compareReadyIssues,
  issueFromBranch,
  imageRecoveryStep,
  NETWORK_ERROR,
  containerNameOf,
  EventDeduper,
  jobGate,
  effortFor,
  limitWait,
  freshLogText,
  modelOfLabel,
  nextAgentAfterStall,
  phaseOfName,
  sleepUntil,
  writeStatus,
} from "./loop-policy.mts";

const MAX_ITERATIONS = Number(process.env.MAX_ITERATIONS ?? "10");
const MAX_FIX_ATTEMPTS = Number(process.env.MAX_FIX_ATTEMPTS ?? "3");
const CLAUDE_MODEL = process.env.CLAUDE_MODEL ?? "claude-sonnet-5-5";
const AUTO_MERGE = process.env.AUTO_MERGE === "1"; // 1: squash-merge a PR when all required CI jobs succeed
const IMAGE =
  process.env.SANDCASTLE_IMAGE ?? "localhost/sandcastle:cemetery-run-demo";
// The CI jobs that must all have conclusion "success" before a merge (branch protection uses the same names).
const REQUIRED_JOBS = (
  process.env.REQUIRED_JOBS ?? "format,lint,typecheck,test,build,e2e"
)
  .split(",")
  .filter(Boolean);
const BASE_BRANCH = process.env.BASE_BRANCH ?? "main";
// Optional second Claude model. A Claude limit skips it (the limit is shared).
const CLAUDE_FALLBACK_MODEL = process.env.CLAUDE_FALLBACK_MODEL ?? "";
const REVIEW_MODEL = process.env.REVIEW_MODEL ?? CLAUDE_MODEL;
// Visual judge (Tomasz, 2026-11-27): a separate read-only thinking model at high effort
// (EFFORT_JUDGE, default high). JUDGE_ROUNDS = judge runs per issue (fix between them).
const JUDGE_MODEL = process.env.JUDGE_MODEL ?? "claude-opus-5-5";
const JUDGE_ROUNDS = Number(process.env.JUDGE_ROUNDS ?? "3");
const PAUSE_MINUTES = Number(process.env.PAUSE_MINUTES ?? "30");
const MAX_PAUSES = Number(process.env.MAX_PAUSES ?? "12");
const LIMIT_MAX_HOURS = Number(process.env.LIMIT_MAX_HOURS ?? "6");
const NETWORK_PAUSE_MINUTES = Number(process.env.NETWORK_PAUSE_MINUTES ?? "3");

// Project-specific settings. Edit .sandcastle/checks.json, not this file.
interface Config {
  setup: string;
  checks: [string, string][];
  earlyHostCheck?: string;
}
const CONFIG: Config = JSON.parse(
  readFileSync(".sandcastle/checks.json", "utf8"),
);
const CHECK_NAMES = CONFIG.checks.map(([, cmd]) => `\`${cmd}\``).join(", ");

type RunOptions = Omit<Parameters<sandcastle.Sandbox["run"]>[0], "agent">;

const STALL =
  /usage limit|rate limit|limit reached|hit your (?:[\w-]+ )?limit|quota|credit balance|overloaded|not logged in|authentication required/i;
const MODELS = [
  CLAUDE_MODEL,
  ...(CLAUDE_FALLBACK_MODEL && CLAUDE_FALLBACK_MODEL !== CLAUDE_MODEL
    ? [CLAUDE_FALLBACK_MODEL]
    : []),
];
const LABELS = MODELS.map((m) => `Claude Code (${m})`);
let agentIndex = 0;
let pauses = 0;
let currentIssue: number | null = null;
const PROJECT_NAME =
  process.env.PROJECT ?? process.cwd().split("/").pop() ?? "project";
const STATUS_FILE =
  process.env.STATUS_FILE ?? `/tmp/${PROJECT_NAME}-loop.status.json`;

function newestLog(name?: string): string | undefined {
  try {
    const dir = ".sandcastle/logs";
    return readdirSync(dir)
      .filter((f) => name && f.endsWith(`-${name}.log`))
      .map((f) => join(dir, f))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  } catch {
    return undefined;
  }
}

interface LogMark {
  file?: string;
  size: number;
}

function logMark(name?: string): LogMark {
  const file = newestLog(name);
  try {
    return { file, size: file ? readFileSync(file, "utf8").length : 0 };
  } catch {
    return { file, size: 0 };
  }
}

// The last 4000 chars of the phase log, but only text written after `since`
// (an older retry's limit text must not classify this failure).
function logTail(name: string | undefined, since: LogMark): string {
  const f = newestLog(name);
  try {
    return f
      ? freshLogText(f, readFileSync(f, "utf8"), since).slice(-4000)
      : "";
  } catch {
    return "";
  }
}

function saveStatus(
  phase: string,
  note: string,
  startedAt: string,
  lastOutputAt: string | null,
): void {
  const label = LABELS[agentIndex];
  writeStatus(STATUS_FILE, {
    phase,
    model: modelOfLabel(label),
    agent: label,
    issue: currentIssue,
    startedAt,
    lastOutputAt,
    pid: process.pid,
    note,
  });
}

// Run one agent phase. A stall changes to the next model; a Claude limit skips the other Claude
// models and pauses until the parsed reset time on the wall clock, then retries.
async function runPhase(
  sandbox: sandcastle.Sandbox,
  options: RunOptions & { checkLog?: string },
) {
  const { checkLog = "", ...runOptions } = options;
  const name = options.name ?? "phase";
  const baseSha = (await sandbox.exec("git rev-parse HEAD")).stdout.trim();
  for (;;) {
    const effort = effortFor(phaseOfName(name, checkLog));
    const model =
      name === "reviewer"
        ? REVIEW_MODEL
        : name.startsWith("judge")
          ? JUDGE_MODEL
          : MODELS[agentIndex];
    const env = {
      LOOP_STOP_GATE: "1",
      LOOP_PHASE: name,
      LOOP_BASE_SHA: baseSha,
    };
    const startedAt = new Date().toISOString();
    saveStatus(name, `${model}, effort ${effort}`, startedAt, null);
    const beat = setInterval(() => {
      const f = newestLog(name);
      try {
        if (f)
          saveStatus(
            name,
            `${model}, effort ${effort}`,
            startedAt,
            new Date(statSync(f).mtimeMs).toISOString(),
          );
      } catch {
        /* next beat */
      }
    }, 30_000);
    let failure = "";
    const mark = logMark(name);
    try {
      const result = await sandbox.run({
        idleTimeoutSeconds: 1800,
        ...runOptions,
        agent: sandcastle.claudeCode(model, { effort, env }),
      });
      const tail = logTail(name, mark);
      if (
        result.commits.length ||
        !(STALL.test(tail) || NETWORK_ERROR.test(tail))
      )
        return result;
      failure = `stall text in the agent log: ${tail.slice(-300)}`;
    } catch (error) {
      failure = `${error} ${logTail(name, mark).slice(-600)}`;
      if (!STALL.test(failure) && !NETWORK_ERROR.test(failure)) throw error;
    } finally {
      clearInterval(beat);
    }
    console.log(
      `Claude Code (${model}) stalled in ${name}: ${failure.slice(0, 300)}`,
    );
    const next = nextAgentAfterStall(LABELS, agentIndex, failure);
    if (next >= 0) {
      agentIndex = next;
      continue;
    }
    if (pauses >= MAX_PAUSES)
      throw new Error(
        `All models stalled ${MAX_PAUSES + 1} times. Last error: ${failure.slice(0, 300)}`,
      );
    pauses++;
    const w = NETWORK_ERROR.test(failure)
      ? {
          untilMs: Date.now() + NETWORK_PAUSE_MINUTES * 60_000,
          reason: `network error, pause ${NETWORK_PAUSE_MINUTES} min`,
        }
      : CLAUDE_LIMIT.test(failure)
        ? limitWait(failure, Date.now(), PAUSE_MINUTES, LIMIT_MAX_HOURS)
        : {
            untilMs: Date.now() + PAUSE_MINUTES * 60_000,
            reason: `fixed pause ${PAUSE_MINUTES} min`,
          };
    console.log(
      `Pause until ${new Date(w.untilMs).toISOString()} on the wall clock (${w.reason}, pause ${pauses}/${MAX_PAUSES}).`,
    );
    saveStatus("pause", w.reason, new Date().toISOString(), null);
    await sleepUntil(w.untilMs);
    agentIndex = 0;
  }
}

// Close a sandbox. If podman cannot remove the container (PID 1 does not stop),
// kill that one container by its PID and remove it by name. Never throw: the loop goes on.
async function safeClose(box: sandcastle.Sandbox): Promise<void> {
  try {
    await box.close();
    return;
  } catch (error) {
    console.log(`Sandbox close failed: ${`${error}`.slice(0, 300)}`);
    const name = containerNameOf(`${error}`);
    if (!name) return;
    const pid = spawnSync(
      "podman",
      ["inspect", "--format", "{{.State.Pid}}", name],
      {
        encoding: "utf8",
      },
    ).stdout.trim();
    if (/^[1-9][0-9]*$/.test(pid)) spawnSync("kill", ["-9", pid]);
    await sleepUntil(Date.now() + 3_000);
    const rm = spawnSync("podman", ["rm", "-f", name], {
      encoding: "utf8",
      timeout: 60_000,
    });
    console.log(`Forced removal of ${name}: exit ${rm.status ?? "timeout"}.`);
  }
}

// Make sure our image exists before a sandbox starts. Retry a transient inspect
// error; rebuild ONLY our own tag (from .sandcastle/Containerfile) when it is really
// gone and the disk has room. Never touch other tags.
const IMAGE_WAIT_SECONDS = Number(process.env.IMAGE_WAIT_SECONDS ?? "30");
const REBUILD_MIN_FREE_GB = Number(process.env.REBUILD_MIN_FREE_GB ?? "6");
async function ensureImage(): Promise<void> {
  let rebuilt = false;
  for (let attempt = 0; ; attempt++) {
    const r = spawnSync(
      "podman",
      ["image", "inspect", "--format", "{{.Id}}", IMAGE],
      {
        encoding: "utf8",
        timeout: 120_000,
      },
    );
    const check = classifyImageCheck(
      r.status,
      `${r.stderr ?? ""}${r.error ?? ""}`,
    );
    const step = imageRecoveryStep(
      check,
      attempt % IMAGE_CHECK_RETRIES,
      rebuilt,
    );
    if (step === "use") return;
    console.log(
      `Image ${IMAGE}: ${check} (check ${attempt + 1}): ${`${r.stderr ?? ""}`.trim().slice(0, 200)}`,
    );
    if (step === "wait") {
      await sleepUntil(Date.now() + IMAGE_WAIT_SECONDS * 1000);
      continue;
    }
    if (step === "rebuild") {
      const freeGb = Number(
        spawnSync("df", ["-BG", "--output=avail", "/"], { encoding: "utf8" })
          .stdout.replace(/[^0-9\n]/g, "")
          .trim()
          .split("\n")
          .pop() ?? "0",
      );
      if (freeGb < REBUILD_MIN_FREE_GB) {
        throw new Error(
          `Image ${IMAGE} is missing and only ${freeGb} GB is free. No rebuild.`,
        );
      }
      console.log(
        `Rebuild ${IMAGE} from .sandcastle/Containerfile (${freeGb} GB free).`,
      );
      const b = spawnSync(
        "podman",
        [
          "build",
          "-t",
          IMAGE,
          "-f",
          ".sandcastle/Containerfile",
          ".sandcastle",
        ],
        { stdio: "inherit", timeout: 60 * 60_000 },
      );
      rebuilt = true;
      console.log(`Rebuild exit ${b.status ?? "timeout"}.`);
      attempt = -1; // check again from the start
      continue;
    }
    throw new Error(
      `Image ${IMAGE} is not usable after ${attempt + 1} checks (${check}).`,
    );
  }
}

// Create a sandbox. An "image not found" create error (also a transient podman error)
// gets an image check and one more try, not a crash.
async function createBox(
  create: () => Promise<sandcastle.Sandbox>,
): Promise<sandcastle.Sandbox> {
  await ensureImage();
  try {
    return await create();
  } catch (error) {
    if (!IMAGE_CREATE_ERROR.test(`${error}`)) throw error;
    console.log(
      `Sandbox create failed (image): ${`${error}`.slice(0, 200)}. Check the image and try again.`,
    );
    await sleepUntil(Date.now() + IMAGE_WAIT_SECONDS * 1000);
    await ensureImage();
    return await create();
  }
}

// Visual judge: a separate read-only agent. It takes screenshots, compares them with the
// targets and writes test-results/judge/verdict.md (git-ignored). A judge commit is removed.
async function runJudge(
  sandbox: sandcastle.Sandbox,
  args: Record<string, string>,
  round: number,
) {
  const before = (await sandbox.exec("git rev-parse HEAD")).stdout.trim();
  await sandbox.exec(
    "mkdir -p test-results/judge && rm -f test-results/judge/verdict.md .sandcastle/context/judge.md",
  );
  await runPhase(sandbox, {
    name: `judge-${round}`,
    maxIterations: 1,
    promptFile: "./.sandcastle/judge-prompt.md",
    promptArgs: { ...args, ROUND: String(round) },
  });
  const after = (await sandbox.exec("git rev-parse HEAD")).stdout.trim();
  if (after !== before) {
    console.log(`The judge made a commit. Remove it (the judge is read-only).`);
    await sandbox.exec(`git reset --hard ${before}`);
  }
  // The judge writes test-results/judge/verdict.md (.claude/settings.json blocks writes in .sandcastle/).
  const text = (
    await sandbox.exec(
      "cat test-results/judge/verdict.md 2>/dev/null || cat .sandcastle/context/judge.md 2>/dev/null || true",
    )
  ).stdout;
  const verdict = parseJudgeVerdict(text);
  if (currentIssue)
    spawnSync(
      "gh",
      [
        "issue",
        "comment",
        String(currentIssue),
        "--body",
        `Visual judge round ${round} (${JUDGE_MODEL}, effort ${effortFor("judge")}): **${verdict.verdict.toUpperCase()}**\n\n${verdict.gaps.map((g) => `- ${g}`).join("\n") || "(no gaps)"}`,
      ],
      { stdio: "inherit" },
    );
  return verdict;
}

// Local checks with fixer runs (MAX_FIX_ATTEMPTS).
async function checksWithFixes(
  sandbox: sandcastle.Sandbox,
  args: Record<string, string>,
  issueNumber: number,
  tag: string,
): Promise<boolean> {
  for (let attempt = 0; attempt <= MAX_FIX_ATTEMPTS; attempt++) {
    const result = await runChecks(sandbox);
    if (result.ok) return true;
    console.log(`Checks failed for #${issueNumber} (attempt ${attempt}).`);
    if (attempt === MAX_FIX_ATTEMPTS) return false;
    await runPhase(sandbox, {
      name: `fixer-${tag}${attempt + 1}`,
      maxIterations: 1,
      promptFile: "./.sandcastle/fix-prompt.md",
      promptArgs: { ...args, CHECK_LOG: result.log.slice(-12000) },
      checkLog: result.log.slice(-12000),
    });
  }
  return false;
}

// Judge rounds with visual fixes in between. gaps = [] means PASS.
async function visualRounds(
  sandbox: sandcastle.Sandbox,
  args: Record<string, string>,
  issueNumber: number,
): Promise<{ passed: boolean; gaps: string[] }> {
  for (let round = 1; ; round++) {
    const verdict = await runJudge(sandbox, args, round);
    const step = judgeNextStep(verdict, round, JUDGE_ROUNDS);
    console.log(
      `Visual judge round ${round}: ${verdict.verdict}, ${verdict.gaps.length} gaps -> ${step}.`,
    );
    if (step === "pass") return { passed: true, gaps: [] };
    if (step === "give-up")
      return {
        passed: true,
        gaps: verdict.gaps.length
          ? verdict.gaps
          : ["the judge wrote no gap list"],
      };
    await runPhase(sandbox, {
      name: `visual-fixer-${round}`,
      maxIterations: 1,
      promptFile: "./.sandcastle/visual-fix-prompt.md",
      promptArgs: {
        ...args,
        GAPS: verdict.gaps.map((g) => `- ${g}`).join("\n"),
      },
    });
    if (!(await checksWithFixes(sandbox, args, issueNumber, `v${round}-`)))
      return { passed: false, gaps: verdict.gaps };
  }
}

// Visual FAIL: labels needs-validation + visual-fail, the gap list as a PR comment, no merge.
function markVisualFail(url: string, gaps: string[]): void {
  spawnSync(
    "gh",
    [
      "pr",
      "edit",
      url,
      "--add-label",
      "needs-validation",
      "--add-label",
      "visual-fail",
    ],
    {
      stdio: "inherit",
    },
  );
  spawnSync(
    "gh",
    [
      "pr",
      "comment",
      url,
      "--body",
      `Visual judge (${JUDGE_MODEL}, effort ${effortFor("judge")}): FAIL after ${JUDGE_ROUNDS} rounds. The loop does not merge this PR (label visual-fail). A loop restart gives it one more judge and fix run.\n\n${gaps.map((g) => `- ${g}`).join("\n")}`,
    ],
    { stdio: "inherit" },
  );
}

// Optional host check after the implementer (rule 4). Empty: no check.
function earlyHostCheck(worktree: string): { ok: boolean; log: string } {
  if (!CONFIG.earlyHostCheck) return { ok: true, log: "" };
  const r = spawnSync(
    "bash",
    [
      "-c",
      `${CONFIG.earlyHostCheck} 2>&1 | tail -n 120; exit \${PIPESTATUS[0]}`,
    ],
    {
      cwd: worktree,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      timeout: 45 * 60_000,
    },
  );
  console.log(`Early host check: exit ${r.status ?? "none"}.`);
  return {
    ok: r.status === 0,
    log: `## early host check (\`${CONFIG.earlyHostCheck}\`)\n${r.stdout ?? ""}${r.stderr ?? ""}`,
  };
}

// Rule 8: without a Verification section with a command and its real output, add a visible note.
function withVerification(log: string): string {
  return log.includes("## Verification")
    ? log
    : `${log}\n\n## Verification\n\n**Missing: no commit has a Verification section with a command and its real output. A reviewer must add it before the merge.**`;
}

const LABEL = "Sandcastle";
// Issues to skip, for example issues that must change .github/ (GH_TOKEN has no Workflows permission).
const SKIP = new Set(
  (process.env.SKIP_ISSUES ?? "").split(",").filter(Boolean).map(Number),
);

const hooks = {
  sandbox: {
    onSandboxReady: [{ command: `${CONFIG.setup} || true` }],
  },
};

function sh(cmd: string, args: string[]): string {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();
}

interface Issue {
  number: number;
  title: string;
  body: string;
  labels: { name: string }[];
}

// Priority from labels. An issue without a priority label is medium.
const PRIORITY: Record<string, number> = {
  "priority: critical": 0,
  "priority: high": 1,
  "priority: medium": 2,
  "priority: low": 3,
};
function priority(issue: Issue): number {
  const values = issue.labels
    .map((l) => PRIORITY[l.name])
    .filter((v) => v !== undefined);
  return values.length ? Math.min(...values) : PRIORITY["priority: medium"];
}

function nextIssue(merged: Set<number>): Issue | undefined {
  const open: Issue[] = JSON.parse(
    sh("gh", [
      "issue",
      "list",
      "--state",
      "open",
      "--label",
      LABEL,
      "--limit",
      "100",
      "--json",
      "number,title,body,labels",
    ]),
  );
  const openNumbers = new Set(
    open.map((i) => i.number).filter((n) => !merged.has(n)),
  );
  open.splice(
    0,
    open.length,
    ...open.filter((i) => !merged.has(i.number) && !SKIP.has(i.number)),
  );
  const ready = open.filter((i) => {
    const blockers = [
      ...i.body.matchAll(/Blocked by\s+((?:#\d+[\s,and]*)+)/gi),
    ].flatMap((m) => [...m[1].matchAll(/#(\d+)/g)].map((n) => Number(n[1])));
    return blockers.every((b) => !openNumbers.has(b));
  });
  // Open Sandcastle PRs first (finish in-progress work), then highest priority, then lowest number.
  const openPrIssues = new Set<number>(
    JSON.parse(
      sh("gh", ["pr", "list", "--state", "open", "--json", "headRefName"]),
    )
      .map((p: { headRefName: string }) => issueFromBranch(p.headRefName))
      .filter((n: number | undefined): n is number => n !== undefined),
  );
  ready.sort((a, b) =>
    compareReadyIssues(
      { number: a.number, priority: priority(a) },
      { number: b.number, priority: priority(b) },
      openPrIssues,
    ),
  );
  if (open.length && !ready.length) console.log("All open issues are blocked.");
  // The issue list can be stale just after a merge. Check the state of the issue again.
  return ready.find(
    (i) =>
      sh("gh", [
        "issue",
        "view",
        String(i.number),
        "--json",
        "state",
        "--jq",
        ".state",
      ]) === "OPEN",
  );
}

// Collect the last lines of the log of each failed CI job of a PR.
function failedCiLog(url: string): string {
  const sha = spawnSync(
    "gh",
    ["pr", "view", url, "--json", "headRefOid", "--jq", ".headRefOid"],
    { encoding: "utf8" },
  ).stdout.trim();
  const ids = spawnSync(
    "gh",
    [
      "run",
      "list",
      "--commit",
      sha,
      "--json",
      "databaseId,conclusion",
      "--jq",
      '.[] | select(.conclusion == "failure") | .databaseId',
    ],
    { encoding: "utf8" },
  )
    .stdout.trim()
    .split("\n")
    .filter(Boolean);
  return ids
    .map((id) => {
      const raw = spawnSync("gh", ["run", "view", id, "--log-failed"], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      }).stdout;
      const clean = raw.replace(/\x1b\[[0-9;]*m/g, "").split("\n");
      return `## CI run ${id}\n${clean.slice(-150).join("\n")}`;
    })
    .join("\n");
}

const CHECKS = CONFIG.checks;
const PROJECT =
  process.env.PROJECT ?? process.cwd().split("/").pop() ?? "project";

async function runChecks(
  sandbox: sandcastle.Sandbox,
): Promise<{ ok: boolean; log: string }> {
  let log = "";
  for (const [name, cmd] of CHECKS) {
    const r = await sandbox.exec(
      `(${cmd}) > /tmp/check.log 2>&1; rc=$?; tail -n 150 /tmp/check.log; exit $rc`,
    );
    log += `## ${name} (\`${cmd}\`)\n${r.stdout}\n`;
    if (r.exitCode !== 0) return { ok: false, log };
  }
  return { ok: true, log };
}

if (process.env.DRY_RUN) {
  const issue = nextIssue(new Set());
  console.log(
    issue ? `Next issue: #${issue.number} ${issue.title}` : "No ready issue.",
  );
  process.exit(0);
}

// The token cannot read check rollups. Read the GitHub Actions runs for the PR head commit.
function ciState(url: string, expected?: string): ReturnType<typeof ciStateOf> {
  const sha = spawnSync(
    "gh",
    ["pr", "view", url, "--json", "headRefOid", "--jq", ".headRefOid"],
    { encoding: "utf8" },
  ).stdout.trim();
  if (expected && sha !== expected) return "pending";
  const out = spawnSync(
    "gh",
    ["run", "list", "--commit", sha, "--json", "status,conclusion"],
    { encoding: "utf8" },
  ).stdout;
  try {
    return ciStateOf(sha, expected, JSON.parse(out || "[]"));
  } catch {
    return "pending";
  }
}
async function waitCi(url: string, expected?: string): Promise<boolean> {
  for (let i = 0; i < 120; i++) {
    const st = ciState(url, expected);
    if (st === "success") return true;
    if (st === "failure") return false;
    await sleepUntil(Date.now() + 15_000);
  }
  return false;
}
// ---------------------------------------------------------------------------
// cemetery-run-demo policy (2026-11-26):
// - Merge rule (Tomasz, t5u): with AUTO_MERGE=1 the loop squash-merges a PR with
//   --match-head-commit ONLY when every job in REQUIRED_JOBS has conclusion "success"
//   on the PR head commit. Otherwise the PR stays open with label needs-validation.
// - Events go to LOOP_WEBHOOK_URL with "Authorization: Bearer LOOP_WEBHOOK_KEY".
//   A failed POST never stops the loop.
// - When no issue is ready, the loop posts loop_idle one time and polls again.
//   When no open Sandcastle issue is left, it posts done and stops.
// ---------------------------------------------------------------------------
const WEBHOOK_URL = process.env.LOOP_WEBHOOK_URL ?? "";
const WEBHOOK_KEY = process.env.LOOP_WEBHOOK_KEY ?? "";
const IDLE_POLL_MINUTES = Number(process.env.IDLE_POLL_MINUTES ?? "10");
// A blocked loop sends loop_idle again after this time, and a failed issue gets one more try.
const BLOCKED_REPEAT_HOURS = Number(process.env.BLOCKED_REPEAT_HOURS ?? "2");
const FAILED_RETRY_HOURS = Number(process.env.FAILED_RETRY_HOURS ?? "2");
const FAILED_RETRIES = Number(process.env.FAILED_RETRIES ?? "1");
type LoopEvent =
  "pr_opened" | "ci_failed" | "loop_idle" | "loop_crashed" | "done";

// One event per state change: a repeat of the same event with the same state key is not sent.
const deduper = new EventDeduper();
// Issues whose visual-fail PR got its one retry in this loop run.
const visualRetried = new Set<number>();

async function postEvent(
  event: LoopEvent,
  extra: { issue?: number; pr?: string; reason?: string } = {},
  stateKey?: string,
  repeatMs?: number,
): Promise<void> {
  if (
    stateKey !== undefined &&
    !deduper.shouldSend(event, stateKey, Date.now(), repeatMs)
  ) {
    console.log(`Event ${event} not sent again: same state (${stateKey}).`);
    return;
  }
  if (!WEBHOOK_URL || !WEBHOOK_KEY) {
    console.log(`Webhook values are missing. Event ${event} is not sent.`);
    return;
  }
  try {
    const res = await fetch(WEBHOOK_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${WEBHOOK_KEY}`,
      },
      body: JSON.stringify({
        source: "sandcastle-loop",
        project: PROJECT,
        event,
        ...extra,
        at: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    console.log(`Event ${event} sent: HTTP ${res.status}.`);
  } catch (e) {
    console.log(`Event ${event} not sent: ${`${e}`.slice(0, 200)}`);
  }
}

function idleStatus(note: string): void {
  const now = new Date().toISOString();
  currentIssue = null;
  saveStatus("idle", note, now, now);
}

function openSandcastleCount(): number {
  return JSON.parse(
    sh("gh", [
      "issue",
      "list",
      "--state",
      "open",
      "--label",
      LABEL,
      "--limit",
      "100",
      "--json",
      "number",
    ]),
  ).length;
}

function headSha(url: string): string {
  return spawnSync(
    "gh",
    ["pr", "view", url, "--json", "headRefOid", "--jq", ".headRefOid"],
    { encoding: "utf8" },
  ).stdout.trim();
}

// Read the jobs of every GitHub Actions run on the head commit (gh --json, parsed in JS).
// Each required job must exist and have conclusion "success" (rule in jobGate).
function requiredJobsOk(sha: string): { ok: boolean; note: string } {
  const runs = JSON.parse(
    spawnSync("gh", ["run", "list", "--commit", sha, "--json", "databaseId"], {
      encoding: "utf8",
    }).stdout || "[]",
  ) as { databaseId: number }[];
  const jobs: CiJob[] = [];
  for (const run of runs) {
    const out = spawnSync(
      "gh",
      ["run", "view", String(run.databaseId), "--json", "jobs"],
      { encoding: "utf8" },
    ).stdout;
    try {
      jobs.push(...(JSON.parse(out) as { jobs: CiJob[] }).jobs);
    } catch {
      /* a run without readable jobs counts as missing jobs */
    }
  }
  return jobGate(jobs, REQUIRED_JOBS);
}

// Green CI: merge when AUTO_MERGE=1 and every required job succeeded. Returns true on a merge.
function mergeOrWait(
  url: string,
  issueNumber: number,
  comment: boolean,
): boolean {
  const sha = headSha(url);
  const gate = requiredJobsOk(sha);
  console.log(`Merge gate for ${url} at ${sha.slice(0, 7)}: ${gate.note}.`);
  if (AUTO_MERGE && gate.ok) {
    const r = spawnSync(
      "gh",
      [
        "pr",
        "merge",
        url,
        "--squash",
        "--delete-branch",
        "--match-head-commit",
        sha,
      ],
      { stdio: "inherit" },
    );
    if (r.status === 0) {
      console.log(`Merged ${url} (squash, head ${sha.slice(0, 7)}).`);
      return true;
    }
    console.log(`The squash-merge of ${url} failed (exit ${r.status}).`);
  }
  spawnSync("gh", ["pr", "edit", url, "--add-label", "needs-validation"], {
    stdio: "inherit",
  });
  if (
    comment &&
    deduper.shouldSend("pr_comment", `${issueNumber}:${sha}:${gate.note}`)
  )
    spawnSync(
      "gh",
      [
        "pr",
        "comment",
        url,
        "--body",
        `Sandcastle did not merge this PR. Merge gate: ${gate.note}. AUTO_MERGE=${AUTO_MERGE ? "1" : "0"}. Tomasz or the owner bot must check it.`,
      ],
      { stdio: "inherit" },
    );
  console.log(`PR ${url} for #${issueNumber} waits for a check.`);
  return false;
}

// waiting: PR is green and waits for Tomasz. failed: the loop cannot finish it.
// Both sets are skipped, but their issues stay open and still block dependents.
const waiting = new Set<number>();
// failed: issue -> time of the give-up. failedTries: extra tries used in this loop run.
const failed = new Map<number, number>();
const failedTries = new Map<number, number>();

async function waitCiWithFixes(
  url: string,
  branch: string,
  issueNumber: number,
  expectedHead?: string,
): Promise<boolean> {
  const args = { PROJECT, ISSUE: String(issueNumber), BRANCH: branch };
  let pushed: string | undefined = expectedHead;
  for (let attempt = 0; attempt <= MAX_FIX_ATTEMPTS; attempt++) {
    if (await waitCi(url, pushed)) return true;
    if (attempt === MAX_FIX_ATTEMPTS) break;
    console.log(`CI failed for ${url}. Fixer attempt ${attempt + 1}.`);
    spawnSync("git", ["fetch", "origin", branch]);
    spawnSync("git", ["branch", "-f", branch, `origin/${branch}`]);
    const fixBox = await createBox(() =>
      sandcastle.createSandbox({
        branch,
        baseBranch: `origin/${BASE_BRANCH}`,
        sandbox: podman({ imageName: IMAGE }),
        hooks,
      }),
    );
    try {
      await runPhase(fixBox, {
        name: `ci-fixer-${attempt + 1}`,
        maxIterations: 1,
        promptFile: "./.sandcastle/fix-prompt.md",
        promptArgs: { ...args, CHECK_LOG: failedCiLog(url).slice(-12000) },
      });
    } finally {
      await safeClose(fixBox);
    }
    sh("git", ["push", "-f", "origin", branch]);
    pushed = sh("git", ["rev-parse", branch]).trim();
  }
  return false;
}

// The implementer can stop before its commit (2026-11-28, #8: it ended its turn while it
// waited for a background check). Commit its uncommitted work on the host, so the reviewer
// and the checks continue with it. Returns 1 when a commit was made.
function savedWork(worktree: string, issueNumber: number): number {
  const dirty = spawnSync("git", ["-C", worktree, "status", "--porcelain"], {
    encoding: "utf8",
  }).stdout.trim();
  if (!dirty) return 0;
  spawnSync("git", ["-C", worktree, "add", "-A"]);
  const r = spawnSync("git", [
    "-C",
    worktree,
    "commit",
    "-q",
    "-m",
    `RALPH: #${issueNumber} work saved by the loop\n\nThe implementer stopped before its commit. The reviewer and the checks continue with this work.`,
  ]);
  console.log(
    r.status === 0
      ? `Saved the uncommitted work of the implementer for #${issueNumber}.`
      : `Could not save the uncommitted work for #${issueNumber}.`,
  );
  return r.status === 0 ? 1 : 0;
}

function aheadOfBase(branch: string): number {
  const r = spawnSync(
    "git",
    ["rev-list", "--count", `origin/${BASE_BRANCH}..${branch}`],
    { encoding: "utf8" },
  );
  return Number(r.stdout.trim()) || 0;
}

async function giveUp(issueNumber: number, text: string, pr?: string) {
  failed.set(issueNumber, Date.now());
  spawnSync("gh", ["issue", "comment", String(issueNumber), "--body", text], {
    stdio: "inherit",
  });
  await postEvent(
    "ci_failed",
    { issue: issueNumber, ...(pr ? { pr } : {}) },
    `${issueNumber}:${pr ? headSha(pr) : "local"}:${failedTries.get(issueNumber) ?? 0}`,
  );
}

async function mainLoop(): Promise<void> {
  console.log(`Agent: Claude Code (${CLAUDE_MODEL})`);
  console.log(`Review model: ${REVIEW_MODEL}`);
  console.log(
    `Visual judge: ${JUDGE_MODEL}, effort ${effortFor("judge")}, ${JUDGE_ROUNDS} rounds.`,
  );
  console.log(`Base branch: ${BASE_BRANCH}`);
  console.log(
    `AUTO_MERGE=${AUTO_MERGE ? "1" : "0"}. Required jobs: ${REQUIRED_JOBS.join(", ")}. Image: ${IMAGE}.`,
  );
  let iteration = 0;
  while (iteration < MAX_ITERATIONS) {
    sh("git", ["fetch", "origin", BASE_BRANCH]);
    sh("git", ["checkout", "--detach", `origin/${BASE_BRANCH}`]);
    for (const [n, at] of failed) {
      const tries = failedTries.get(n) ?? 0;
      if (
        failedRetryDue(
          at,
          tries,
          Date.now(),
          FAILED_RETRY_HOURS * 3600_000,
          FAILED_RETRIES,
        )
      ) {
        console.log(
          `Issue #${n} failed ${FAILED_RETRY_HOURS} h ago or more: one more try (${tries + 1}/${FAILED_RETRIES}).`,
        );
        failedTries.set(n, tries + 1);
        failed.delete(n);
      }
    }
    const blocked = [...failed.keys()];
    const skip = new Set<number>([...waiting, ...blocked]);
    // nextIssue() treats numbers in its argument as closed. Pass an empty set, filter here,
    // so that waiting and failed issues still block their dependents.
    const issue = nextIssueSkipping(skip);
    if (!issue) {
      if (openSandcastleCount() === 0) {
        console.log("No open Sandcastle issue. Done.");
        currentIssue = null;
        const now = new Date().toISOString();
        saveStatus("done", "no open Sandcastle issue", now, now);
        await postEvent("done");
        return;
      }
      const idleKey = `open=${openSandcastleCount()};waiting=${[...waiting].sort().join(",")};failed=${blocked.sort().join(",")}`;
      console.log(`No ready issue (${idleKey}).`);
      await postEvent(
        "loop_idle",
        { reason: `no ready issue (${idleKey})` },
        idleKey,
        BLOCKED_REPEAT_HOURS * 3600_000,
      );
      // Tomasz can merge a PR or close an issue at any time. Forget the sets and look again.
      waiting.clear();
      idleStatus(`no ready issue; poll every ${IDLE_POLL_MINUTES} min`);
      await sleepUntil(Date.now() + IDLE_POLL_MINUTES * 60_000);
      // A failed issue gets FAILED_RETRIES more tries after FAILED_RETRY_HOURS (see above).
      continue;
    }
    currentIssue = issue.number;

    const existing = JSON.parse(
      sh("gh", [
        "pr",
        "list",
        "--state",
        "open",
        "--json",
        "url,headRefName,labels",
      ]),
    ).find((p: { headRefName: string }) =>
      p.headRefName.startsWith(`sandcastle/issue-${issue.number}-`),
    );
    // No PR: continue on the branch of an earlier try (it has the work of a stopped run).
    const earlier = existing
      ? undefined
      : earlierBranchFor(
          issue.number,
          sh("git", [
            "ls-remote",
            "--heads",
            "origin",
            `sandcastle/issue-${issue.number}-*`,
          ])
            .split("\n")
            .map((l) => l.split("\t")[1] ?? ""),
        );
    if (earlier) {
      console.log(
        `Issue #${issue.number}: continue on the earlier branch ${earlier}.`,
      );
      spawnSync("git", ["fetch", "origin", earlier]);
      spawnSync("git", ["branch", "-f", earlier, `origin/${earlier}`]);
    }
    const branch: string =
      existing?.headRefName ??
      earlier ??
      `sandcastle/issue-${issue.number}-${Date.now()}`;
    const args = { PROJECT, ISSUE: String(issue.number), BRANCH: branch };

    if (existing) {
      console.log(
        `Issue #${issue.number}: resume the open PR ${existing.url}.`,
      );
      const prLabels: string[] = (existing.labels ?? []).map(
        (l: { name: string }) => l.name,
      );
      const action = resumeAction(prLabels, visualRetried.has(issue.number));
      let pushed: string | undefined;
      if (action === "wait") {
        console.log(
          `PR ${existing.url} has visual-fail; it waits for a human or a loop restart.`,
        );
        waiting.add(issue.number);
        continue;
      }
      if (action === "visual-retry") {
        visualRetried.add(issue.number);
        console.log(
          `PR ${existing.url} has visual-fail: one more judge and fix run.`,
        );
        spawnSync("git", ["fetch", "origin", branch]);
        spawnSync("git", ["branch", "-f", branch, `origin/${branch}`]);
        const box = await createBox(() =>
          sandcastle.createSandbox({
            branch,
            baseBranch: `origin/${BASE_BRANCH}`,
            sandbox: podman({ imageName: IMAGE }),
            hooks,
          }),
        );
        let v: { passed: boolean; gaps: string[] };
        try {
          v = await visualRounds(box, args, issue.number);
        } finally {
          await safeClose(box);
        }
        sh("git", ["push", "-f", "origin", branch]);
        pushed = sh("git", ["rev-parse", branch]).trim();
        if (!v.passed || v.gaps.length) {
          markVisualFail(
            existing.url,
            v.passed
              ? v.gaps
              : ["the local checks fail after the visual fixes"],
          );
          waiting.add(issue.number);
          continue;
        }
        spawnSync(
          "gh",
          [
            "pr",
            "edit",
            existing.url,
            "--remove-label",
            "visual-fail",
            "--remove-label",
            "needs-validation",
          ],
          { stdio: "inherit" },
        );
        spawnSync(
          "gh",
          [
            "pr",
            "comment",
            existing.url,
            "--body",
            `Visual judge (${JUDGE_MODEL}): PASS on the retry.`,
          ],
          {
            stdio: "inherit",
          },
        );
      }
      if (await waitCiWithFixes(existing.url, branch, issue.number, pushed)) {
        if (!mergeOrWait(existing.url, issue.number, true)) {
          waiting.add(issue.number);
          await postEvent(
            "ci_failed",
            { issue: issue.number, pr: existing.url },
            `${issue.number}:${headSha(existing.url)}`,
          );
        }
      } else {
        await giveUp(
          issue.number,
          `Sandcastle stopped work on this issue. CI fails after ${MAX_FIX_ATTEMPTS} fix attempts. PR: ${existing.url}`,
          existing.url,
        );
      }
      continue;
    }

    iteration++;
    console.log(
      `\n=== Iteration ${iteration}/${MAX_ITERATIONS}: issue #${issue.number} ${issue.title} ===\n`,
    );
    let passed = false;
    let commits = 0;
    let visualGaps: string[] = [];
    const sandbox = await createBox(() =>
      sandcastle.createSandbox({
        branch,
        baseBranch: `origin/${BASE_BRANCH}`,
        sandbox: podman({ imageName: IMAGE }),
        hooks,
      }),
    );
    try {
      const implement = await runPhase(sandbox, {
        name: "implementer",
        maxIterations: 1,
        promptFile: "./.sandcastle/implement-prompt.md",
        promptArgs: args,
      });
      commits = implement.commits.length;
      if (!commits) commits = savedWork(sandbox.worktreePath, issue.number);
      if (!commits && earlier) commits = aheadOfBase(branch);
      if (commits) {
        await runPhase(sandbox, {
          name: "reviewer",
          maxIterations: 1,
          promptFile: "./.sandcastle/review-prompt.md",
          promptArgs: args,
        });
        passed = await checksWithFixes(sandbox, args, issue.number, "");
        const changed = (
          await sandbox.exec(
            `git diff --name-only origin/${BASE_BRANCH}...HEAD`,
          )
        ).stdout.split("\n");
        const labels = issue.labels.map((l) => l.name);
        if (passed && needsVisualJudge(labels, issue.body ?? "", changed)) {
          const v = await visualRounds(sandbox, args, issue.number);
          passed = v.passed;
          visualGaps = v.gaps;
        }
      }
    } finally {
      await safeClose(sandbox);
    }

    if (!commits) {
      await giveUp(
        issue.number,
        "Sandcastle stopped work on this issue. The implementer made no commit. Read the issue comments for the reason.",
      );
      continue;
    }
    if (!passed) {
      sh("git", ["push", "-f", "origin", branch]);
      await giveUp(
        issue.number,
        `Sandcastle stopped work on this issue. The local checks fail after ${MAX_FIX_ATTEMPTS} fix attempts. Branch: \`${branch}\`.`,
      );
      continue;
    }

    sh("git", ["push", "-f", "origin", branch]);
    const url = sh("gh", [
      "pr",
      "create",
      "--base",
      BASE_BRANCH,
      "--head",
      branch,
      "--title",
      `#${issue.number}: ${issue.title}`,
      "--body",
      `This PR implements #${issue.number}.\n\n${withVerification(sh("git", ["log", "--reverse", "--format=%B", `origin/${BASE_BRANCH}..${branch}`]))}\n\nThe local checks pass: ${CHECK_NAMES}.\n\nThe loop squash-merges this PR only when all required CI jobs (${REQUIRED_JOBS.join(", ")}) have conclusion success.\n\nCloses #${issue.number}`,
    ]);
    console.log(`Opened ${url}.`);
    await postEvent("pr_opened", { issue: issue.number, pr: url });
    if (visualGaps.length) {
      // The judge did not pass the look after JUDGE_ROUNDS: no auto-merge, a human decides.
      markVisualFail(url, visualGaps);
      waiting.add(issue.number);
      await postEvent(
        "ci_failed",
        { issue: issue.number, pr: url, reason: "visual judge fail" },
        `${issue.number}:visual:${headSha(url)}`,
      );
      continue;
    }
    if (await waitCiWithFixes(url, branch, issue.number)) {
      if (!mergeOrWait(url, issue.number, true)) {
        waiting.add(issue.number);
        await postEvent(
          "ci_failed",
          { issue: issue.number, pr: url },
          `${issue.number}:${headSha(url)}`,
        );
      }
    } else {
      await giveUp(
        issue.number,
        `Sandcastle stopped work on this issue. CI fails after ${MAX_FIX_ATTEMPTS} fix attempts. PR: ${url}`,
        url,
      );
    }
  }
  console.log(`MAX_ITERATIONS (${MAX_ITERATIONS}) reached. Stopping.`);
  await postEvent("loop_idle");
}

function nextIssueSkipping(skip: Set<number>): Issue | undefined {
  const saved = [...SKIP];
  for (const n of skip) SKIP.add(n);
  try {
    return nextIssue(new Set());
  } finally {
    SKIP.clear();
    for (const n of saved) SKIP.add(n);
  }
}

try {
  await mainLoop();
} catch (e) {
  console.log(`Loop crashed: ${redactSecrets(`${e}`).slice(0, 1500)}`);
  await postEvent("loop_crashed", currentIssue ? { issue: currentIssue } : {});
  process.exitCode = 1;
}
