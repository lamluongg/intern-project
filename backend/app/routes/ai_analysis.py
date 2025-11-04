"""Code analysis endpoints for candidate submissions."""

from __future__ import annotations

import logging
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
from ..services.ai_analysis import analyze_code_with_gemini
from ..services.github_installations import require_github_installation_client

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/invitations", tags=["ai-analysis"])


async def _get_invitation_with_repo(
    session: AsyncSession,
    invitation_id: str,
    current_session: SupabaseSession,
) -> tuple[models.Invitation, models.Assessment, Optional[models.CandidateRepo]]:
    """Get invitation and verify access."""
    try:
        invitation_uuid = uuid.UUID(invitation_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid invitation id") from exc

    result = await session.execute(
        select(models.Invitation)
        .options(
            selectinload(models.Invitation.assessment),
            selectinload(models.Invitation.candidate_repo),
        )
        .where(models.Invitation.id == invitation_uuid)
    )
    invitation = result.scalar_one_or_none()
    if invitation is None:
        raise HTTPException(status_code=404, detail="Invitation not found")

    assessment = invitation.assessment
    if assessment is None:
        raise HTTPException(status_code=404, detail="Assessment not found")

    from ..services.supabase_memberships import require_org_membership_role
    await require_org_membership_role(
        session,
        assessment.org_id,
        current_session,
        allowed_roles=("owner", "admin", "viewer"),
    )

    repo = invitation.candidate_repo
    return invitation, assessment, repo


@router.get("/{invitation_id}/ai-analysis", response_model=schemas.AIAnalysisResult)
async def get_ai_analysis(
    invitation_id: str,
    session: AsyncSession = Depends(get_session),
    current_session: SupabaseSession = Depends(
        require_roles("authenticated", "service_role")
    ),
) -> schemas.AIAnalysisResult:
    """Get existing analysis result for an invitation."""
    invitation, assessment, repo = await _get_invitation_with_repo(
        session, invitation_id, current_session
    )

    result = await session.execute(
        select(models.AIAnalysisResult)
        .where(models.AIAnalysisResult.invitation_id == invitation.id)
        .order_by(models.AIAnalysisResult.created_at.desc())
        .limit(1)
    )
    analysis = result.scalar_one_or_none()

    if analysis is None:
        raise HTTPException(status_code=404, detail="No analysis found for this invitation")

    return schemas.AIAnalysisResult(
        id=str(analysis.id),
        invitationId=str(analysis.invitation_id),
        assessmentId=str(analysis.assessment_id),
        promptUsed=analysis.prompt_used,
        analysisResult=analysis.analysis_result,
        status=analysis.status.value,
        errorMessage=analysis.error_message,
        createdAt=analysis.created_at,
    )


@router.post("/{invitation_id}/ai-analysis", response_model=schemas.AIAnalysisResult)
async def trigger_ai_analysis(
    invitation_id: str,
    session: AsyncSession = Depends(get_session),
    current_session: SupabaseSession = Depends(
        require_roles("authenticated", "service_role")
    ),
) -> schemas.AIAnalysisResult:
    """Trigger code analysis for an invitation."""
    invitation, assessment, repo = await _get_invitation_with_repo(
        session, invitation_id, current_session
    )

    analysis_prompt = assessment.ai_analysis_prompt if assessment.ai_analysis_prompt else None

    if repo is None:
        raise HTTPException(
            status_code=404, detail="Candidate repository not found. Candidate must start the assessment."
        )

    prompt_to_use = (
        assessment.ai_analysis_prompt
        if assessment.ai_analysis_prompt
        else "Default analysis (no custom rubric)"
    )
    analysis = models.AIAnalysisResult(
        invitation_id=invitation.id,
        assessment_id=assessment.id,
        prompt_used=prompt_to_use,
        status=models.AIAnalysisStatus.pending,
    )
    session.add(analysis)
    await session.commit()
    await session.refresh(analysis)

    try:
        github_client = await require_github_installation_client(
            session, assessment.org_id
        )

        candidate_repo = repo
        
        commits = await github_client.fetch_commits(candidate_repo.repo_full_name, branch="main")
        if not commits:
            raise HTTPException(status_code=404, detail="No commits found in repository")
        
        oldest_sha = commits[-1]["sha"]
        newest_sha = commits[0]["sha"]
        
        compare_data = await github_client.fetch_compare(
            candidate_repo.repo_full_name,
            base=oldest_sha,
            head=newest_sha,
        )
        
        diff_parts = []
        for file in compare_data.get("files", []):
            diff_parts.append(f"--- a/{file.get('filename', '')}")
            diff_parts.append(f"+++ b/{file.get('filename', '')}")
            diff_parts.append(file.get("patch", ""))
        diff = "\n".join(diff_parts)

        repo_files = await github_client.fetch_repo_contents(
            candidate_repo.repo_full_name,
            branch="main",
            max_size=100 * 1024,
        )

        analysis_result = await analyze_code_with_gemini(
            prompt=analysis_prompt,
            diff=diff,
            repo_files=repo_files,
            instructions=assessment.instructions,
        )

        analysis.analysis_result = analysis_result
        analysis.status = models.AIAnalysisStatus.completed
        analysis.error_message = None

    except Exception as e:
        analysis.status = models.AIAnalysisStatus.failed
        analysis.error_message = str(e)
        await session.commit()
        await session.refresh(analysis)
        logger.error(f"Analysis failed for invitation {invitation_id}: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Analysis failed: {str(e)}") from e

    await session.commit()
    await session.refresh(analysis)

    return schemas.AIAnalysisResult(
        id=str(analysis.id),
        invitationId=str(analysis.invitation_id),
        assessmentId=str(analysis.assessment_id),
        promptUsed=analysis.prompt_used,
        analysisResult=analysis.analysis_result,
        status=analysis.status.value,
        errorMessage=analysis.error_message,
        createdAt=analysis.created_at,
    )
