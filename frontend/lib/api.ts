import type {
  AIAnalysisResult,
  Assessment,
  CandidateRepo,
  CandidateStartActionResult,
  CandidateStartAssessment,
  CandidateStartInvitation,
  CandidateStartSeed,
  CandidateSubmitResult,
  EmailTemplate,
  Invitation,
  InvitationStatus,
  OrgProfile,
  Seed,
  GitHubInstallation,
} from "./types";

const RAW_API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";
const API_BASE_URL = RAW_API_BASE.endsWith("/")
  ? RAW_API_BASE.slice(0, RAW_API_BASE.length - 1)
  : RAW_API_BASE;

export type ApiRequestOptions = RequestInit & { accessToken?: string };

async function fetchJson<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const { accessToken, headers, ...init } = options;
  const mergedHeaders = new Headers(headers ?? {});
  if (!mergedHeaders.has("Accept")) {
    mergedHeaders.set("Accept", "application/json");
  }
  if (accessToken) {
    mergedHeaders.set("Authorization", `Bearer ${accessToken}`);
  }

  const response = await fetch(`${API_BASE_URL}${normalizedPath}`, {
    ...init,
    headers: mergedHeaders,
  });

  if (!response.ok) {
    let detail: string;
    try {
      const json = await response.json();
      detail = json.detail || JSON.stringify(json);
    } catch {
      detail = await response.text();
    }
    const error = new Error(`Request failed: ${response.status} ${detail}`);
    (error as any).status = response.status;
    throw error;
  }

  return (await response.json()) as T;
}

export type AdminOverviewResponse<
  TAssessment,
  TInvitation,
  TSeed,
  TRepo,
  TComment,
  TTemplate,
  TUser,
  TOrg,
  TMembership,
  TInstallation = GitHubInstallation
> = {
  assessments: TAssessment[];
  invitations: TInvitation[];
  seeds: TSeed[];
  candidateRepos: TRepo[];
  reviewComments: TComment[];
  emailTemplates: TTemplate[];
  currentAdmin: TUser | null;
  org: TOrg | null;
  membership: TMembership | null;
  githubInstallation: TInstallation | null;
};

export async function fetchAdminOverview<
  TAssessment,
  TInvitation,
  TSeed,
  TRepo,
  TComment,
  TTemplate,
  TUser,
  TOrg,
  TMembership,
  TInstallation = GitHubInstallation
>(options: ApiRequestOptions = {}) {
  return fetchJson<
    AdminOverviewResponse<
      TAssessment,
      TInvitation,
      TSeed,
      TRepo,
      TComment,
      TTemplate,
      TUser,
      TOrg,
      TMembership,
      TInstallation
    >
  >("/api/admin/overview", { cache: "no-store", ...options });
}

export type SaveEmailTemplatePayload = {
  subject: string;
  body: string;
};

export async function saveEmailTemplate(
  templateKey: string,
  payload: SaveEmailTemplatePayload,
  options: ApiRequestOptions = {},
): Promise<EmailTemplate> {
  const { headers, ...init } = options;
  const mergedHeaders = new Headers(headers ?? {});
  if (!mergedHeaders.has("Content-Type")) {
    mergedHeaders.set("Content-Type", "application/json");
  }

  return fetchJson<EmailTemplate>(
    `/api/admin/email-templates/${encodeURIComponent(templateKey)}`,
    {
      ...init,
      method: "PUT",
      body: JSON.stringify(payload),
      headers: mergedHeaders,
    },
  );
}

export type CreateOrganizationPayload = {
  name: string;
};

export async function createOrganization(
  payload: CreateOrganizationPayload,
  options: ApiRequestOptions = {},
): Promise<OrgProfile> {
  const { headers, ...init } = options;
  const mergedHeaders = new Headers(headers ?? {});
  if (!mergedHeaders.has("Content-Type")) {
    mergedHeaders.set("Content-Type", "application/json");
  }

  return fetchJson<OrgProfile>("/api/orgs", {
    ...init,
    method: "POST",
    body: JSON.stringify(payload),
    headers: mergedHeaders,
  });
}

type CandidateStartInvitationResponse = {
  id: string;
  assessmentId: string;
  candidateEmail: string;
  candidateName?: string | null;
  status: InvitationStatus;
  startDeadline?: string | null;
  completeDeadline?: string | null;
  sentAt: string;
  startedAt?: string | null;
  submittedAt?: string | null;
};

type CandidateStartAssessmentResponse = {
  id: string;
  seedId: string;
  title: string;
  description?: string | null;
  instructions?: string | null;
  candidateEmailSubject?: string | null;
  candidateEmailBody?: string | null;
  timeToStartHours: number;
  timeToCompleteHours: number;
};

type CandidateStartSeedResponse = {
  id: string;
  seedRepo: string;
  seedRepoUrl: string;
  latestMainSha?: string | null;
  sourceRepoUrl: string;
};

type CandidateStartRepoResponse = {
  id: string;
  invitationId: string;
  repoFullName: string;
  repoHtmlUrl?: string | null;
  seedShaPinned: string;
  startedAt: string;
  lastCommitAt?: string | null;
};

type CandidateRepoReadResponse = {
  id: string;
  invitation_id: string;
  seed_sha_pinned: string;
  repo_full_name: string;
  repo_html_url?: string | null;
  github_repo_id?: number | null;
  active: boolean;
  archived: boolean;
  created_at: string;
};

type CandidateStartResponse = {
  invitation: CandidateStartInvitationResponse;
  assessment: CandidateStartAssessmentResponse;
  seed: CandidateStartSeedResponse;
  candidateRepo?: CandidateStartRepoResponse | null;
};

export type CandidateStartData = {
  invitation: CandidateStartInvitation;
  assessment: CandidateStartAssessment;
  seed: CandidateStartSeed;
  candidateRepo?: CandidateRepo;
};

type StartAssessmentResponse = {
  invitation_id: string;
  status: InvitationStatus;
  started_at: string;
  complete_deadline?: string | null;
  candidate_repo: CandidateRepoReadResponse;
  access_token: string;
  access_token_expires_at: string;
};

type SubmitAssessmentResponse = {
  invitation_id: string;
  submission_id: string;
  final_sha: string;
  submitted_at: string;
  status: InvitationStatus;
};

export async function fetchCandidateStart(
  token: string,
  options: ApiRequestOptions = {},
): Promise<CandidateStartData> {
  const response = await fetchJson<CandidateStartResponse>(
    `/api/start/${encodeURIComponent(token)}`,
    { cache: "no-store", ...options },
  );

  const invitation: CandidateStartInvitation = {
    id: response.invitation.id,
    assessmentId: response.invitation.assessmentId,
    candidateEmail: response.invitation.candidateEmail,
    candidateName:
      response.invitation.candidateName ?? response.invitation.candidateEmail,
    status: response.invitation.status,
    startDeadline: response.invitation.startDeadline ?? null,
    completeDeadline: response.invitation.completeDeadline ?? null,
    sentAt: response.invitation.sentAt,
    startedAt: response.invitation.startedAt ?? null,
    submittedAt: response.invitation.submittedAt ?? null,
  };

  const assessment: CandidateStartAssessment = {
    id: response.assessment.id,
    seedId: response.assessment.seedId,
    title: response.assessment.title,
    description: response.assessment.description ?? null,
    instructions: response.assessment.instructions ?? null,
    candidateEmailSubject: response.assessment.candidateEmailSubject ?? null,
    candidateEmailBody: response.assessment.candidateEmailBody ?? null,
    timeToStartHours: response.assessment.timeToStartHours,
    timeToCompleteHours: response.assessment.timeToCompleteHours,
  };

  const seed: CandidateStartSeed = {
    id: response.seed.id,
    seedRepo: response.seed.seedRepo,
    seedRepoUrl: response.seed.seedRepoUrl,
    latestMainSha: response.seed.latestMainSha ?? null,
    sourceRepoUrl: response.seed.sourceRepoUrl,
  };

  const candidateRepo: CandidateRepo | undefined = response.candidateRepo
    ? {
        id: response.candidateRepo.id,
        invitationId: response.candidateRepo.invitationId,
        repoFullName: response.candidateRepo.repoFullName,
        repoHtmlUrl: response.candidateRepo.repoHtmlUrl ?? null,
        seedShaPinned: response.candidateRepo.seedShaPinned,
        startedAt: response.candidateRepo.startedAt,
        lastCommitAt: response.candidateRepo.lastCommitAt ?? null,
      }
    : undefined;

  return {
    invitation,
    assessment,
    seed,
    candidateRepo,
  };
}

export async function startCandidateAssessment(
  token: string,
  options: ApiRequestOptions = {},
): Promise<CandidateStartActionResult> {
  const response = await fetchJson<StartAssessmentResponse>(
    `/api/start/${encodeURIComponent(token)}`,
    {
      method: "POST",
      ...options,
    },
  );

  const repo: CandidateRepo = {
    id: response.candidate_repo.id,
    invitationId: response.candidate_repo.invitation_id,
    repoFullName: response.candidate_repo.repo_full_name,
    repoHtmlUrl: response.candidate_repo.repo_html_url ?? null,
    seedShaPinned: response.candidate_repo.seed_sha_pinned,
    startedAt: response.candidate_repo.created_at,
    lastCommitAt: null,
  };

  return {
    invitationId: response.invitation_id,
    status: response.status,
    startedAt: response.started_at,
    completeDeadline: response.complete_deadline ?? null,
    candidateRepo: repo,
    accessToken: response.access_token,
    accessTokenExpiresAt: response.access_token_expires_at,
  };
}

export type SubmitCandidateAssessmentPayload = {
  finalSha?: string;
  repoHtmlUrl?: string;
};

export async function submitCandidateAssessment(
  token: string,
  payload: SubmitCandidateAssessmentPayload = {},
  options: ApiRequestOptions = {},
): Promise<CandidateSubmitResult> {
  const response = await fetchJson<SubmitAssessmentResponse>(
    `/api/submit/${encodeURIComponent(token)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        final_sha: payload.finalSha,
        repo_html_url: payload.repoHtmlUrl,
      }),
      ...options,
    },
  );

  return {
    invitationId: response.invitation_id,
    submissionId: response.submission_id,
    finalSha: response.final_sha,
    submittedAt: response.submitted_at,
    status: response.status,
  };
}

export type CreateSeedPayload = {
  orgId: string;
  sourceRepoUrl: string;
  defaultBranch?: string;
};

type SeedReadResponse = {
  id: string;
  org_id: string;
  source_repo_url: string;
  seed_repo_full_name: string;
  default_branch: string;
  latest_main_sha: string | null;
  created_at: string;
  seed_repo_url: string;
};

export async function createSeed(payload: CreateSeedPayload, options: ApiRequestOptions = {}) {
  const body = {
    org_id: payload.orgId,
    source_repo_url: payload.sourceRepoUrl,
    default_branch: payload.defaultBranch ?? "main",
  };

  const seed = await fetchJson<SeedReadResponse>("/api/seeds", {
    ...options,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
    body: JSON.stringify(body),
  });

  const normalized: Seed = {
    id: seed.id,
    sourceRepoUrl: seed.source_repo_url,
    seedRepo: seed.seed_repo_full_name,
    seedRepoUrl: seed.seed_repo_url ?? `https://github.com/${seed.seed_repo_full_name}`,
    defaultBranch: seed.default_branch,
    latestMainSha: seed.latest_main_sha,
    createdAt: seed.created_at,
  };

  return normalized;
}

type GitHubInstallationStartResponse = {
  installationUrl: string;
};

export type GitHubInstallationStartOptions = ApiRequestOptions & {
  redirectUrl?: string;
  returnPath?: string;
};

export async function startGitHubInstallation(
  orgId: string,
  options: GitHubInstallationStartOptions = {},
) {
  const { redirectUrl, returnPath, headers, ...requestOptions } = options;

  const response = await fetchJson<GitHubInstallationStartResponse>(
    "/api/github/installations/start",
    {
      ...requestOptions,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(headers ?? {}),
      },
      body: JSON.stringify({
        org_id: orgId,
        ...(redirectUrl ? { redirect_url: redirectUrl } : {}),
        ...(returnPath ? { return_path: returnPath } : {}),
      }),
    },
  );

  return response.installationUrl;
}

type GitHubInstallationCompleteResponse = {
  installation: GitHubInstallation;
  returnPath?: string | null;
};

export async function completeGitHubInstallation(
  state: string,
  installationId: number,
  options: ApiRequestOptions = {},
): Promise<GitHubInstallationCompleteResponse> {
  return fetchJson<GitHubInstallationCompleteResponse>("/api/github/installations/complete", {
    ...options,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
    body: JSON.stringify({ state, installation_id: installationId }),
  });
}

export type CreateAssessmentPayload = {
  orgId: string;
  seedId: string;
  title: string;
  description: string;
  instructions: string;
  candidateEmailSubject: string;
  candidateEmailBody: string;
  timeToStartHours: number;
  timeToCompleteHours: number;
  createdBy?: string | null;
  aiAnalysisPrompt?: string | null;
};

type AssessmentReadResponse = {
  id: string;
  org_id: string;
  seed_id: string;
  title: string;
  description: string | null;
  instructions: string | null;
  candidate_email_subject: string | null;
  candidate_email_body: string | null;
  time_to_start: number | string;
  time_to_complete: number | string;
  ai_analysis_prompt: string | null;
  created_by: string | null;
  created_at: string;
};

export async function createAssessment(
  payload: CreateAssessmentPayload,
  options: ApiRequestOptions = {},
) {
  const body = {
    org_id: payload.orgId,
    seed_id: payload.seedId,
    title: payload.title,
    description: payload.description || null,
    instructions: payload.instructions || null,
    candidate_email_subject: payload.candidateEmailSubject || null,
    candidate_email_body: payload.candidateEmailBody || null,
    ai_analysis_prompt: payload.aiAnalysisPrompt || null,
    time_to_start: payload.timeToStartHours * 3600,
    time_to_complete: payload.timeToCompleteHours * 3600,
    created_by: payload.createdBy ?? null,
  };

  const assessment = await fetchJson<AssessmentReadResponse>("/api/assessments", {
    ...options,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
    body: JSON.stringify(body),
  });

  const toHours = (value: number | string | null | undefined) => {
    if (typeof value === "number") {
      return Math.round(value / 3600);
    }
    if (typeof value === "string") {
      const numeric = Number(value);
      if (!Number.isNaN(numeric)) {
        return Math.round(numeric / 3600);
      }
    }
    return 0;
  };

  const normalized: Assessment = {
    id: assessment.id,
    orgId: assessment.org_id,
    seedId: assessment.seed_id,
    title: assessment.title,
    description: assessment.description,
    instructions: assessment.instructions,
    candidateEmailSubject: assessment.candidate_email_subject,
    candidateEmailBody: assessment.candidate_email_body,
    timeToStartHours: toHours(assessment.time_to_start),
    timeToCompleteHours: toHours(assessment.time_to_complete),
    createdBy: assessment.created_by,
    createdAt: assessment.created_at,
    aiAnalysisPrompt: assessment.ai_analysis_prompt ?? null,
  };

  return normalized;
}

type InvitationReadResponse = {
  id: string;
  assessment_id: string;
  candidate_email: string;
  candidate_name: string | null;
  status: string;
  start_deadline: string | null;
  complete_deadline: string | null;
  start_link_token: string;
  sent_at: string;
  started_at?: string | null;
  submitted_at?: string | null;
};

type AdminInvitationResponse = {
  id: string;
  assessment_id: string;
  candidate_email: string;
  candidate_name: string | null;
  status: string;
  start_deadline: string | null;
  complete_deadline: string | null;
  start_link_token?: string | null;
  sent_at: string;
  started_at?: string | null;
  submitted_at?: string | null;
};

export type CreateInvitationPayload = {
  candidateEmail: string;
  candidateName?: string;
};

export async function createInvitations(
  assessmentId: string,
  invitations: CreateInvitationPayload[],
  options: ApiRequestOptions = {},
) {
  const body = {
    assessment_id: assessmentId,
    invitations: invitations.map((invite) => ({
      candidate_email: invite.candidateEmail,
      candidate_name: invite.candidateName ?? invite.candidateEmail,
    })),
  };

  const created = await fetchJson<InvitationReadResponse[]>("/api/invitations", {
    ...options,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
    body: JSON.stringify(body),
  });

  return created.map<Invitation>((invite) => ({
    id: invite.id,
    assessmentId: invite.assessment_id,
    candidateEmail: invite.candidate_email,
    candidateName: invite.candidate_name ?? invite.candidate_email,
    status: invite.status as Invitation["status"],
    startDeadline: invite.start_deadline ?? null,
    completeDeadline: invite.complete_deadline ?? null,
    startLinkToken: invite.start_link_token,
    sentAt: invite.sent_at,
    startedAt: invite.started_at ?? null,
    submittedAt: invite.submitted_at ?? null,
  }));
}

export async function markInvitationSubmitted(
  invitationId: string,
  options: ApiRequestOptions = {},
): Promise<Invitation> {
  const response = await fetchJson<AdminInvitationResponse>(
    `/api/invitations/${encodeURIComponent(invitationId)}/mark-submitted`,
    {
      ...options,
      method: "POST",
    },
  );

  return {
    id: response.id,
    assessmentId: response.assessment_id,
    candidateEmail: response.candidate_email,
    candidateName: response.candidate_name ?? response.candidate_email,
    status: response.status as Invitation["status"],
    startDeadline: response.start_deadline ?? null,
    completeDeadline: response.complete_deadline ?? null,
    startLinkToken: response.start_link_token ?? null,
    sentAt: response.sent_at,
    startedAt: response.started_at ?? null,
    submittedAt: response.submitted_at ?? null,
  };
}

export type CommitInfo = {
  sha: string;
  message: string;
  authorName: string;
  authorEmail: string;
  date: string;
  url: string;
};

export type RepoCommitsResponse = {
  commits: CommitInfo[];
};

export async function fetchRepoCommits(
  repoId: string,
  options: ApiRequestOptions = {},
): Promise<RepoCommitsResponse> {
  return fetchJson<RepoCommitsResponse>(
    `/api/repos/${encodeURIComponent(repoId)}/commits`,
    { ...options },
  );
}

export type FileDiff = {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  patch?: string | null;
  blobUrl?: string | null;
  rawUrl?: string | null;
};

export type RepoDiffResponse = {
  baseSha: string;
  headSha: string;
  files: FileDiff[];
  totalCommits: number;
  aheadBy: number;
  behindBy: number;
  baseCommit?: CommitInfo | null;
  mergeBaseCommit?: CommitInfo | null;
};

export async function fetchRepoDiff(
  repoId: string,
  options: ApiRequestOptions = {},
): Promise<RepoDiffResponse> {
  return fetchJson<RepoDiffResponse>(
    `/api/repos/${encodeURIComponent(repoId)}/diff`,
    { ...options },
  );
}

export type CreateReviewCommentPayload = {
  path?: string | null;
  line?: number | null;
  body: string;
};

export type ReviewComment = {
  id: string;
  invitationId: string;
  author: string | null;
  body: string;
  createdAt: string;
};

export async function createReviewComment(
  repoId: string,
  payload: CreateReviewCommentPayload,
  options: ApiRequestOptions = {},
): Promise<ReviewComment> {
  const { headers, ...init } = options;
  const mergedHeaders = new Headers(headers ?? {});
  if (!mergedHeaders.has("Content-Type")) {
    mergedHeaders.set("Content-Type", "application/json");
  }

  return fetchJson<ReviewComment>(
    `/api/repos/${encodeURIComponent(repoId)}/comments`,
    {
      ...init,
      method: "POST",
      body: JSON.stringify(payload),
      headers: mergedHeaders,
    },
  );
}

export async function fetchAIAnalysis(
  invitationId: string,
  options: ApiRequestOptions = {},
): Promise<AIAnalysisResult> {
  return fetchJson<AIAnalysisResult>(
    `/api/invitations/${invitationId}/ai-analysis`,
    {
      cache: "no-store",
      ...options,
    },
  );
}

export async function autoRankCandidates(
  assessmentId: string,
  options: ApiRequestOptions = {},
): Promise<void> {
  return fetchJson<void>(
    `/api/assessments/${encodeURIComponent(assessmentId)}/rankings/auto-rank`,
    {
      method: "POST",
      ...options,
    },
  );
}

export async function moveCandidateRank(
  assessmentId: string,
  invitationId: string,
  direction: "up" | "down",
  options: ApiRequestOptions = {},
): Promise<void> {
  return fetchJson<void>(
    `/api/assessments/${encodeURIComponent(assessmentId)}/rankings/${encodeURIComponent(invitationId)}/move?direction=${direction}`,
    {
      method: "POST",
      ...options,
    },
  );
}

export async function triggerAIAnalysis(
  invitationId: string,
  options: ApiRequestOptions = {},
): Promise<AIAnalysisResult> {
  return fetchJson<AIAnalysisResult>(
    `/api/invitations/${invitationId}/ai-analysis`,
    {
      method: "POST",
      cache: "no-store",
      ...options,
    },
  );
}
