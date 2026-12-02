import type { components } from "./schema.js";

type MergeGateReview = Pick<
  components["schemas"]["CustomerReviewDetail"],
  "kind" | "repository_id" | "merge_gate"
>;

export interface MergeGateIdentity {
  /** The repository UUID assigned by Proofline. */
  repositoryId: string;
  pullRequestNumber: number;
  /** The full pull request head SHA the caller expects. */
  headSha: string;
}

interface MergeGateBypass {
  bypassedAt: string | null;
  mergedPullRequestNumber: number | null;
  mergedByGithubUserId: number | null;
  mergeCommitSha: string | null;
}

export type MergeGateDecisionMatch =
  | {
      status: "MATCHED";
      decision: components["schemas"]["Outcome"];
      bypass: MergeGateBypass | null;
    }
  | { status: "MISMATCH"; field: keyof MergeGateIdentity }
  | { status: "UNAVAILABLE" };

/**
 * Match the recorded decision to the repository, capturing PR and gate head.
 * A match reports historical policy evidence only.
 */
export function matchMergeGateDecision(
  review: MergeGateReview | null | undefined,
  expected: MergeGateIdentity,
): MergeGateDecisionMatch {
  const gate = review?.merge_gate;
  const repositoryId = review?.repository_id;
  if (
    review?.kind !== "PULL_REQUEST" ||
    !gate ||
    !isRepositoryId(repositoryId) ||
    !isRepositoryId(expected?.repositoryId) ||
    !isPositiveInteger(gate.pull_request_number) ||
    !isPositiveInteger(expected.pullRequestNumber) ||
    !isHeadSha(gate.head_sha) ||
    !isHeadSha(expected.headSha)
  ) {
    return { status: "UNAVAILABLE" };
  }

  if (repositoryId.toLowerCase() !== expected.repositoryId.toLowerCase())
    return { status: "MISMATCH", field: "repositoryId" };
  if (gate.pull_request_number !== expected.pullRequestNumber)
    return { status: "MISMATCH", field: "pullRequestNumber" };
  if (gate.head_sha.toLowerCase() !== expected.headSha.toLowerCase())
    return { status: "MISMATCH", field: "headSha" };

  const { decision, status } = gate;
  if (
    (decision !== "ALLOW" && decision !== "BLOCK") ||
    (decision === "ALLOW"
      ? status !== "ALLOWED"
      : status !== "BLOCKED" && status !== "BYPASSED")
  ) {
    return { status: "UNAVAILABLE" };
  }

  const bypassedAt =
    typeof gate.bypassed_at === "string" && gate.bypassed_at.trim().length > 0
      ? gate.bypassed_at
      : null;
  if (decision === "ALLOW" && bypassedAt !== null)
    return { status: "UNAVAILABLE" };

  const bypass =
    status === "BYPASSED" || bypassedAt
      ? {
          bypassedAt,
          mergedPullRequestNumber: isPositiveInteger(
            gate.merged_pull_request_number,
          )
            ? gate.merged_pull_request_number
            : null,
          mergedByGithubUserId: isPositiveInteger(gate.merged_by_github_user_id)
            ? gate.merged_by_github_user_id
            : null,
          mergeCommitSha: isHeadSha(gate.merge_commit_sha)
            ? gate.merge_commit_sha
            : null,
        }
      : null;
  return { status: "MATCHED", decision, bypass };
}

function isRepositoryId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)
  );
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isHeadSha(value: unknown): value is string {
  return (
    typeof value === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(value)
  );
}
