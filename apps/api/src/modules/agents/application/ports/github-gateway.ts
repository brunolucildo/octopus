import type { ReviewEvent } from '../../domain/github/review.js';
import type { PullRequestData } from '../../domain/github/pull-request-pages.js';

export type NewGithubIssue = { title: string; body: string; labels: readonly string[] };

export type GithubReviewComment = {
  path: string;
  line: number;
  side: 'LEFT' | 'RIGHT';
  startLine?: number;
  startSide?: 'LEFT' | 'RIGHT';
  body: string;
};

export type GithubReviewSubmission = {
  pullNumber: number;
  headSha: string;
  event: ReviewEvent;
  body: string;
  comments: readonly GithubReviewComment[];
};

/**
 * Acesso ao GitHub do repositório fixo (`GITHUB_REPOSITORY`). Toda falha vira `ToolExecutionError` legível, exceto
 * as duas que a tool de review trata como fallback: `GithubLineOutsideDiffError` e `GithubOwnPullRequestError`.
 */
export interface GithubGateway {
  createIssue(issue: NewGithubIssue, signal: AbortSignal): Promise<{ number: number; url: string }>;
  commentOnIssue(issueNumber: number, body: string, signal: AbortSignal): Promise<{ url: string }>;
  getPullRequest(pullNumber: number, signal: AbortSignal): Promise<PullRequestData>;
  submitReview(review: GithubReviewSubmission, signal: AbortSignal): Promise<{ url: string }>;
}
