"""Repository endpoints for fetching commits and diff data."""

from __future__ import annotations

import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from .. import models, schemas
from ..auth import SupabaseSession, require_roles
from ..database import get_session
from ..github_app import GitHubAppError
from ..services.github_installations import require_github_installation_client
from ..services.supabase_memberships import require_org_membership_role

router = APIRouter(prefix="/api/repos", tags=["repos"])


async def _get_candidate_repo(
    session: AsyncSession,
    repo_id: str,
    current_session: SupabaseSession,
) -> tuple[models.CandidateRepo, models.Assessment]:
    """Get candidate repo and verify access."""
    try:
        repo_uuid = uuid.UUID(repo_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid repo id") from exc

    result = await session.execute(
        select(models.CandidateRepo)
        .options(
            selectinload(models.CandidateRepo.invitation).selectinload(
                models.Invitation.assessment
            )
        )
        .where(models.CandidateRepo.id == repo_uuid)
    )
    repo = result.scalar_one_or_none()
    if repo is None:
        raise HTTPException(status_code=404, detail="Repository not found")

    invitation = repo.invitation
    if invitation is None:
        raise HTTPException(status_code=404, detail="Invitation not found")

    assessment = invitation.assessment
    if assessment is None:
        raise HTTPException(status_code=404, detail="Assessment not found")

    await require_org_membership_role(
        session,
        assessment.org_id,
        current_session,
        allowed_roles=("owner", "admin", "viewer"),
    )

    return repo, assessment


@router.get("/{repo_id}/commits")
async def get_repo_commits(
    repo_id: str,
    session: AsyncSession = Depends(get_session),
    current_session: SupabaseSession = Depends(
        require_roles("authenticated", "service_role")
    ),
) -> schemas.RepoCommitsResponse:
    """Fetch commits from the candidate repository."""
    repo, assessment = await _get_candidate_repo(session, repo_id, current_session)

    github = await require_github_installation_client(session, assessment.org_id)

    try:
        commits = await github.fetch_commits(repo.repo_full_name, branch="main")
    except GitHubAppError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    # Transform commits to our schema format
    commit_list = []
    for commit in commits:
        commit_data = commit.get("commit", {})
        author = commit_data.get("author", {})
        commit_list.append(
            schemas.CommitInfo(
                sha=commit.get("sha", ""),
                message=commit_data.get("message", ""),
                author_name=author.get("name", ""),
                author_email=author.get("email", ""),
                date=author.get("date", ""),
                url=commit.get("html_url", ""),
            )
        )

    return schemas.RepoCommitsResponse(commits=commit_list)


@router.get("/{repo_id}/diff")
async def get_repo_diff(
    repo_id: str,
    session: AsyncSession = Depends(get_session),
    current_session: SupabaseSession = Depends(
        require_roles("authenticated", "service_role")
    ),
) -> schemas.RepoDiffResponse:
    """Fetch diff between seed SHA and final SHA (or main branch)."""
    repo, assessment = await _get_candidate_repo(session, repo_id, current_session)

    invitation = repo.invitation
    if invitation is None:
        raise HTTPException(status_code=404, detail="Invitation not found")

    github = await require_github_installation_client(session, assessment.org_id)

    # Get all commits to find the initial commit (which should match the seed)
    try:
        all_commits = await github.fetch_commits(repo.repo_full_name, branch="main")
    except GitHubAppError as exc:
        raise HTTPException(status_code=502, detail=f"Failed to fetch commits: {exc}") from exc

    if not all_commits:
        # No commits yet
        return schemas.RepoDiffResponse(
            base_sha=repo.seed_sha_pinned,
            head_sha=repo.seed_sha_pinned,
            files=[],
            total_commits=0,
            ahead_by=0,
            behind_by=0,
            base_commit=None,
            merge_base_commit=None,
        )

    # Get the current HEAD SHA (first commit in the list)
    head_sha = all_commits[0].get("sha", "")
    if not head_sha:
        raise HTTPException(status_code=502, detail="Failed to get HEAD commit SHA")

    # Find the initial commit (last commit in the list, which is the oldest)
    # This should be the commit that corresponds to the seed
    base_sha = all_commits[-1].get("sha", "")
    if not base_sha:
        raise HTTPException(status_code=502, detail="Failed to get base commit SHA")

    # If head_sha equals base_sha, there are no changes (only one commit)
    if head_sha == base_sha or len(all_commits) == 1:
        # Return empty diff response
        return schemas.RepoDiffResponse(
            base_sha=base_sha,
            head_sha=head_sha,
            files=[],
            total_commits=0,
            ahead_by=0,
            behind_by=0,
            base_commit=None,
            merge_base_commit=None,
        )

    try:
        compare_data = await github.fetch_compare(
            repo.repo_full_name,
            base=base_sha,
            head=head_sha,
        )
    except GitHubAppError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    # Transform file changes to our schema format
    files = []
    for file_data in compare_data.get("files", []):
        files.append(
            schemas.FileDiff(
                filename=file_data.get("filename", ""),
                status=file_data.get("status", ""),
                additions=file_data.get("additions", 0),
                deletions=file_data.get("deletions", 0),
                changes=file_data.get("changes", 0),
                patch=file_data.get("patch", ""),
                blob_url=file_data.get("blob_url", ""),
                raw_url=file_data.get("raw_url", ""),
            )
        )

    base_commit_data = compare_data.get("base_commit")
    base_commit_info = None
    if base_commit_data and isinstance(base_commit_data, dict):
        commit_data = base_commit_data.get("commit", {})
        author_data = commit_data.get("author", {})
        base_commit_info = schemas.CommitInfo(
            sha=base_commit_data.get("sha", ""),
            message=commit_data.get("message", ""),
            author_name=author_data.get("name", ""),
            author_email=author_data.get("email", ""),
            date=author_data.get("date", ""),
            url=base_commit_data.get("html_url", ""),
        )

    merge_base_data = compare_data.get("merge_base_commit")
    merge_base_info = None
    if merge_base_data and isinstance(merge_base_data, dict):
        commit_data = merge_base_data.get("commit", {})
        author_data = commit_data.get("author", {})
        merge_base_info = schemas.CommitInfo(
            sha=merge_base_data.get("sha", ""),
            message=commit_data.get("message", ""),
            author_name=author_data.get("name", ""),
            author_email=author_data.get("email", ""),
            date=author_data.get("date", ""),
            url=merge_base_data.get("html_url", ""),
        )

    return schemas.RepoDiffResponse(
        base_sha=base_sha,
        head_sha=head_sha,
        files=files,
        total_commits=compare_data.get("total_commits", 0),
        ahead_by=compare_data.get("ahead_by", 0),
        behind_by=compare_data.get("behind_by", 0),
        base_commit=base_commit_info,
        merge_base_commit=merge_base_info,
    )


@router.post("/{repo_id}/comments", response_model=schemas.AdminReviewComment)
async def create_review_comment(
    repo_id: str,
    payload: schemas.ReviewCommentCreate,
    session: AsyncSession = Depends(get_session),
    current_session: SupabaseSession = Depends(
        require_roles("authenticated", "service_role")
    ),
) -> schemas.AdminReviewComment:
    """Create an inline review comment on a specific file and line."""
    repo, assessment = await _get_candidate_repo(session, repo_id, current_session)

    invitation = repo.invitation
    if invitation is None:
        raise HTTPException(status_code=404, detail="Invitation not found")

    # Get current user info
    user_id = current_session.user.id if current_session.user else None
    author_name = current_session.user.name if current_session.user else None
    if not author_name:
        author_name = current_session.user.email if current_session.user else "Anonymous"

    try:
        comment = models.ReviewComment(
            invitation_id=invitation.id,
            path=payload.path,
            line=payload.line,
            body=payload.body,
            created_by=user_id,
        )
        session.add(comment)
        await session.commit()
        await session.refresh(comment)
    except Exception as e:
        await session.rollback()
        raise HTTPException(status_code=500, detail=f"Failed to create comment: {str(e)}") from e

    return schemas.AdminReviewComment(
        id=str(comment.id),
        invitation_id=str(comment.invitation_id),
        author=author_name,
        body=comment.body,
        created_at=comment.created_at,
        path=comment.path,
        line=comment.line,
    )

