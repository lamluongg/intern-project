"""Ranking endpoints for candidate stack ranking."""

from __future__ import annotations

import logging
import re
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from .. import models, schemas
from ..auth import SupabaseSession, require_roles
from ..database import get_session
from ..services.supabase_memberships import require_org_membership_role

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/assessments", tags=["rankings"])


async def _get_assessment_with_auth(
    session: AsyncSession,
    assessment_id: str,
    current_session: SupabaseSession,
) -> models.Assessment:
    """Get assessment and verify access."""
    try:
        assessment_uuid = uuid.UUID(assessment_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid assessment id") from exc

    result = await session.execute(
        select(models.Assessment).where(models.Assessment.id == assessment_uuid)
    )
    assessment = result.scalar_one_or_none()
    if assessment is None:
        raise HTTPException(status_code=404, detail="Assessment not found")

    await require_org_membership_role(
        session,
        assessment.org_id,
        current_session,
        allowed_roles=("owner", "admin", "viewer"),
    )

    return assessment




@router.post("/{assessment_id}/rankings/auto-rank")
async def auto_rank_candidates(
    assessment_id: str,
    session: AsyncSession = Depends(get_session),
    current_session: SupabaseSession = Depends(require_roles("authenticated", "service_role")),
):
    """Auto-rank all candidates by AI analysis score."""
    assessment = await _get_assessment_with_auth(session, assessment_id, current_session)

    invitations_result = await session.execute(
        select(models.Invitation)
        .where(models.Invitation.assessment_id == assessment.id)
        .options(selectinload(models.Invitation.ai_analysis_results))
    )
    invitations = list(invitations_result.scalars().all())

    if not invitations:
        return {"message": "No candidates to rank"}

    invitation_scores = []
    for invitation in invitations:
        analysis_result = (
            await session.execute(
                select(models.AIAnalysisResult)
                .where(models.AIAnalysisResult.invitation_id == invitation.id)
                .where(models.AIAnalysisResult.status == models.AIAnalysisStatus.completed)
                .order_by(models.AIAnalysisResult.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()

        score = 0.0
        if analysis_result and analysis_result.analysis_result:
            scores_start = analysis_result.analysis_result.find("SCORES_START")
            scores_end = analysis_result.analysis_result.find("SCORES_END")
            if scores_start != -1 and scores_end != -1:
                scores_section = analysis_result.analysis_result[scores_start + 11 : scores_end].strip()
                for line in scores_section.split("\n"):
                    if line.startswith("TOTAL:"):
                        match = re.match(r"TOTAL:\s*([\d.]+)\s*/\s*([\d.]+)", line)
                        if match:
                            earned = float(match.group(1))
                            total = float(match.group(2))
                            score = earned / total if total > 0 else 0.0
                            break

        invitation_scores.append((invitation, score))

    invitation_scores.sort(key=lambda x: x[1], reverse=True)

    for invitation in invitations:
        invitation.rank = None
    await session.flush()

    for rank, (invitation, _) in enumerate(invitation_scores, start=1):
        invitation.rank = rank

    await session.commit()
    return {"message": f"Ranked {len(invitations)} candidates"}


@router.post("/{assessment_id}/rankings/{invitation_id}/move")
async def move_candidate_rank(
    assessment_id: str,
    invitation_id: str,
    direction: str = Query(..., description="Direction to move: 'up' or 'down'"),
    session: AsyncSession = Depends(get_session),
    current_session: SupabaseSession = Depends(require_roles("authenticated", "service_role")),
):
    """Move candidate up or down in ranking."""
    if direction not in ("up", "down"):
        raise HTTPException(status_code=400, detail="Direction must be 'up' or 'down'")

    assessment = await _get_assessment_with_auth(session, assessment_id, current_session)

    try:
        invitation_uuid = uuid.UUID(invitation_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid invitation id") from exc

    result = await session.execute(
        select(models.Invitation).where(
            models.Invitation.id == invitation_uuid,
            models.Invitation.assessment_id == assessment.id,
        )
    )
    invitation = result.scalar_one_or_none()
    if invitation is None:
        raise HTTPException(status_code=404, detail="Invitation not found")

    if invitation.rank is None:
        raise HTTPException(status_code=400, detail="Candidate is not ranked")

    new_rank = invitation.rank - 1 if direction == "up" else invitation.rank + 1

    max_rank_result = await session.execute(
        select(func.max(models.Invitation.rank)).where(
            models.Invitation.assessment_id == assessment.id,
            models.Invitation.rank.isnot(None),
        )
    )
    max_rank = max_rank_result.scalar_one_or_none() or 0

    if direction == "up" and new_rank < 1:
        raise HTTPException(status_code=400, detail="Cannot move up: already at top")
    if direction == "down" and new_rank > max_rank:
        raise HTTPException(status_code=400, detail="Cannot move down: already at bottom")

    other_result = await session.execute(
        select(models.Invitation).where(
            models.Invitation.assessment_id == assessment.id,
            models.Invitation.rank == new_rank,
        )
    )
    other_invitation = other_result.scalar_one_or_none()
    if other_invitation is None:
        raise HTTPException(status_code=400, detail="Cannot move: no candidate at target rank")

    old_rank = invitation.rank
    new_rank = other_invitation.rank

    invitation.rank = None
    await session.flush()

    other_invitation.rank = old_rank
    await session.flush()

    invitation.rank = new_rank

    await session.commit()
    return {"message": f"Moved candidate {direction}"}

