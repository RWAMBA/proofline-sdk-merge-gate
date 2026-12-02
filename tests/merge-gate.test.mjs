import assert from "node:assert/strict";
import test from "node:test";
import * as sdk from "../dist/index.js";

const identity = {
  repositoryId: "00000000-0000-7000-8000-0000000000aa",
  pullRequestNumber: 42,
  headSha: "a".repeat(40),
};

const allowedGate = {
  id: "00000000-0000-7000-8000-0000000000bb",
  pull_request_number: 42,
  head_sha: identity.headSha,
  status: "ALLOWED",
  decision: "ALLOW",
  policy_version: "1",
  blocking_severity: "SERIOUS",
};

const review = {
  kind: "PULL_REQUEST",
  repository_id: identity.repositoryId,
  pull_request_number: 42,
  head_commit_sha: identity.headSha,
  merge_gate: allowedGate,
};

test("matches a recorded merge-gate allow for the expected identity", () => {
  assert.equal(typeof sdk.matchMergeGateDecision, "function");
  assert.deepEqual(
    sdk.matchMergeGateDecision(review, {
      ...identity,
      repositoryId: identity.repositoryId.toUpperCase(),
      headSha: identity.headSha.toUpperCase(),
    }),
    { status: "MATCHED", decision: "ALLOW", bypass: null },
  );
});

test("returns unavailable when an allow carries a bypass timestamp", () => {
  const conflictingGate = {
    ...allowedGate,
    bypassed_at: "2026-11-01T14:05:00Z",
  };
  assert.deepEqual(
    sdk.matchMergeGateDecision(
      { ...review, merge_gate: conflictingGate },
      identity,
    ),
    { status: "UNAVAILABLE" },
  );
});

test("matches a recorded block without a bypass", () => {
  const blockedGate = { ...allowedGate, status: "BLOCKED", decision: "BLOCK" };
  assert.deepEqual(
    sdk.matchMergeGateDecision(
      { ...review, merge_gate: blockedGate },
      identity,
    ),
    { status: "MATCHED", decision: "BLOCK", bypass: null },
  );
});

test("does not report an allow for another PR at the same SHA", () => {
  assert.deepEqual(
    sdk.matchMergeGateDecision(
      { ...review, pull_request_number: 57 },
      { ...identity, pullRequestNumber: 57 },
    ),
    { status: "MISMATCH", field: "pullRequestNumber" },
  );
});

test("distinguishes two PRs on the same SHA and preserves the bypass receipt", () => {
  const bypassedGate = {
    ...allowedGate,
    status: "BYPASSED",
    decision: "BLOCK",
    bypassed_at: "2026-11-01T14:05:00Z",
    merged_pull_request_number: 57,
    merged_by_github_user_id: 12345,
    merge_commit_sha: "b".repeat(40),
  };
  const captured = { ...review, merge_gate: bypassedGate };
  const otherReview = { ...captured, pull_request_number: 57 };

  assert.deepEqual(sdk.matchMergeGateDecision(captured, identity), {
    status: "MATCHED",
    decision: "BLOCK",
    bypass: {
      bypassedAt: "2026-11-01T14:05:00Z",
      mergedPullRequestNumber: 57,
      mergedByGithubUserId: 12345,
      mergeCommitSha: "b".repeat(40),
    },
  });
  assert.deepEqual(
    sdk.matchMergeGateDecision(otherReview, {
      ...identity,
      pullRequestNumber: 57,
    }),
    { status: "MISMATCH", field: "pullRequestNumber" },
  );
});

test("keeps unknown bypass details unset", () => {
  const bypassedGate = {
    ...allowedGate,
    status: "BYPASSED",
    decision: "BLOCK",
    bypassed_at: "2026-11-01T14:05:00Z",
  };

  assert.deepEqual(
    sdk.matchMergeGateDecision(
      { ...review, merge_gate: bypassedGate },
      identity,
    ),
    {
      status: "MATCHED",
      decision: "BLOCK",
      bypass: {
        bypassedAt: "2026-11-01T14:05:00Z",
        mergedPullRequestNumber: null,
        mergedByGithubUserId: null,
        mergeCommitSha: null,
      },
    },
  );
});

test("blank timestamps do not create bypass receipts", () => {
  const blockedGate = { ...allowedGate, status: "BLOCKED", decision: "BLOCK" };
  for (const gate of [allowedGate, blockedGate]) {
    for (const bypassed_at of ["", " \t\n"]) {
      const candidate = { ...review, merge_gate: { ...gate, bypassed_at } };
      assert.deepEqual(sdk.matchMergeGateDecision(candidate, identity), {
        status: "MATCHED",
        decision: gate.decision,
        bypass: null,
      });
    }
  }
});

test("an explicit bypass keeps its receipt when its timestamp is blank", () => {
  for (const bypassed_at of ["", " \t\n"]) {
    const bypassedGate = {
      ...allowedGate,
      status: "BYPASSED",
      decision: "BLOCK",
      bypassed_at,
      merged_pull_request_number: 57,
    };
    assert.deepEqual(
      sdk.matchMergeGateDecision(
        { ...review, merge_gate: bypassedGate },
        identity,
      ),
      {
        status: "MATCHED",
        decision: "BLOCK",
        bypass: {
          bypassedAt: null,
          mergedPullRequestNumber: 57,
          mergedByGithubUserId: null,
          mergeCommitSha: null,
        },
      },
    );
  }
});

test("refuses evidence from a different repository", () => {
  assert.deepEqual(
    sdk.matchMergeGateDecision(review, {
      ...identity,
      repositoryId: "00000000-0000-7000-8000-0000000000cc",
    }),
    { status: "MISMATCH", field: "repositoryId" },
  );
});

test("refuses an old gate SHA even if the review reports the new current head", () => {
  const newHead = "b".repeat(40);
  assert.deepEqual(
    sdk.matchMergeGateDecision(
      { ...review, current_head_commit_sha: newHead },
      { ...identity, headSha: newHead },
    ),
    { status: "MISMATCH", field: "headSha" },
  );
});

test("returns unavailable for missing or malformed identity evidence", () => {
  for (const candidate of [
    null,
    { ...review, kind: "DEPLOYMENT" },
    { ...review, repository_id: null },
    { ...review, merge_gate: null },
    { ...review, merge_gate: { ...allowedGate, pull_request_number: null } },
    { ...review, merge_gate: { ...allowedGate, head_sha: null } },
  ]) {
    assert.deepEqual(sdk.matchMergeGateDecision(candidate, identity), {
      status: "UNAVAILABLE",
    });
  }

  assert.deepEqual(
    sdk.matchMergeGateDecision(review, { ...identity, headSha: "aaaaaaa" }),
    { status: "UNAVAILABLE" },
  );
});

test("returns unavailable for pending, superseded or inconsistent decisions", () => {
  for (const gate of [
    { ...allowedGate, status: "EVALUATING", decision: null },
    { ...allowedGate, status: "EVALUATING" },
    { ...allowedGate, status: "SUPERSEDED" },
    { ...allowedGate, status: "BLOCKED" },
    { ...allowedGate, decision: null },
  ]) {
    assert.deepEqual(
      sdk.matchMergeGateDecision({ ...review, merge_gate: gate }, identity),
      { status: "UNAVAILABLE" },
    );
  }
});
