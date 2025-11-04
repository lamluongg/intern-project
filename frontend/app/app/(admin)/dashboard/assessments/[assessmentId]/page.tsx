"use client";

import { useParams, useRouter } from "next/navigation";
import { useAdminData } from "@/providers/admin-data-provider";
import { useSupabaseAuth } from "@/providers/supabase-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Markdown } from "@/components/ui/markdown";
import Link from "next/link";
import { format } from "date-fns";
import { useEffect, useState, useCallback, useRef } from "react";
import { buildCandidateStartLink, candidateBaseFromEnv } from "@/lib/invite-links";
import { autoRankCandidates, moveCandidateRank, fetchAIAnalysis } from "@/lib/api";
import type { AIAnalysisResult } from "@/lib/types";

interface InvitationWithScore {
  id: string;
  candidateName: string;
  candidateEmail: string;
  status: string;
  sentAt: string;
  startLinkToken?: string | null;
  rank?: number | null;
  score: number | null;
  scoreLoading: boolean;
}

function parseScoreFromAnalysis(analysisResult: string | null): number | null {
  if (!analysisResult) return null;

  const scoresStart = analysisResult.indexOf("SCORES_START");
  const scoresEnd = analysisResult.indexOf("SCORES_END");
  if (scoresStart === -1 || scoresEnd === -1) return null;

  const scoresSection = analysisResult.substring(scoresStart + 11, scoresEnd).trim();
  for (const line of scoresSection.split("\n")) {
    if (line.startsWith("TOTAL:")) {
      const match = line.match(/TOTAL:\s*([\d.]+)\s*\/\s*([\d.]+)/);
      if (match) {
        const earned = parseFloat(match[1]);
        const total = parseFloat(match[2]);
        return total > 0 ? earned / total : 0;
      }
    }
  }
  return null;
}

export default function AssessmentDetailPage() {
  const params = useParams<{ assessmentId: string }>();
  const { state, dispatch } = useAdminData();
  const { accessToken } = useSupabaseAuth();
  const router = useRouter();

  const assessment = state.assessments.find((item) => item.id === params.assessmentId);
  const [runtimeOrigin, setRuntimeOrigin] = useState<string | null>(candidateBaseFromEnv);
  const [copyStates, setCopyStates] = useState<Record<string, "copied" | "error">>({});
  const [invitationsWithScores, setInvitationsWithScores] = useState<InvitationWithScore[]>([]);
  const [autoRanking, setAutoRanking] = useState(false);
  const [movingCandidate, setMovingCandidate] = useState<string | null>(null);
  const loadingScoresRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!assessment) {
      router.back();
    }
  }, [assessment, router]);

  useEffect(() => {
    if (!candidateBaseFromEnv && typeof window !== "undefined") {
      setRuntimeOrigin(window.location.origin);
    }
  }, []);

  const loadScores = useCallback(async () => {
    if (!assessment || !accessToken) return;

    const invites = state.invitations.filter((invite) => invite.assessmentId === assessment.id);
    const sortedInvites = [...invites].sort((a, b) => {
      if (a.rank === null && b.rank === null) return 0;
      if (a.rank === null) return 1;
      if (b.rank === null) return -1;
      return a.rank - b.rank;
    });

    setInvitationsWithScores((prev) => {
      const existingMap = new Map(prev.map((inv) => [inv.id, inv]));
      return sortedInvites.map((invite) => {
        const existing = existingMap.get(invite.id);
        const hasExistingScore = existing?.score !== null && existing?.score !== undefined;
        
        return {
          id: invite.id,
          candidateName: invite.candidateName,
          candidateEmail: invite.candidateEmail,
          status: invite.status,
          sentAt: invite.sentAt,
          startLinkToken: invite.startLinkToken,
          rank: invite.rank ?? null,
          score: hasExistingScore ? existing!.score : null,
          scoreLoading: !hasExistingScore,
        };
      });
    });
  }, [assessment, state.invitations, accessToken]);

  useEffect(() => {
    const loadMissingScores = async () => {
      if (!accessToken) return;
      
      const needsLoading = invitationsWithScores.filter(
        (inv) => inv.scoreLoading && inv.score === null && !loadingScoresRef.current.has(inv.id),
      );
      
      for (const invite of needsLoading) {
        loadingScoresRef.current.add(invite.id);
        try {
          const analysis = await fetchAIAnalysis(invite.id, { accessToken });
          if (analysis.analysisResult && analysis.status === "completed") {
            const score = parseScoreFromAnalysis(analysis.analysisResult);
            setInvitationsWithScores((current) => {
              return current.map((inv) =>
                inv.id === invite.id ? { ...inv, score, scoreLoading: false } : inv,
              );
            });
          } else {
            setInvitationsWithScores((current) => {
              return current.map((inv) =>
                inv.id === invite.id ? { ...inv, scoreLoading: false } : inv,
              );
            });
          }
        } catch (err) {
          setInvitationsWithScores((current) => {
            return current.map((inv) =>
              inv.id === invite.id ? { ...inv, scoreLoading: false } : inv,
            );
          });
        } finally {
          loadingScoresRef.current.delete(invite.id);
        }
      }
    };

    if (invitationsWithScores.length > 0 && accessToken) {
      loadMissingScores();
    }
  }, [invitationsWithScores.length, accessToken]);

  useEffect(() => {
    loadScores();
  }, [loadScores]);

  const handleAutoRank = async () => {
    if (!assessment || !accessToken) return;

    setAutoRanking(true);
    try {
      await autoRankCandidates(assessment.id, { accessToken });
      await loadScores();
      window.location.reload();
    } catch (err) {
      console.error("Failed to auto-rank candidates", err);
      alert("Failed to auto-rank candidates. Please try again.");
    } finally {
      setAutoRanking(false);
    }
  };

  const handleMoveRank = async (invitationId: string, direction: "up" | "down") => {
    if (!assessment || !accessToken) return;

    const currentInvite = invitationsWithScores.find((inv) => inv.id === invitationId);
    if (!currentInvite || currentInvite.rank === null) return;

    const currentRank = currentInvite.rank;
    
    if (direction === "up" && currentRank <= 1) {
      return;
    }
    
    const newRank = direction === "up" ? currentRank - 1 : currentRank + 1;
    const otherInvite = invitationsWithScores.find((inv) => inv.rank === newRank);

    if (!otherInvite) return;

    setMovingCandidate(invitationId);

    const currentScore = currentInvite.score;
    const otherScore = otherInvite.score;

    const updatedInvites = invitationsWithScores.map((inv) => {
      if (inv.id === invitationId) {
        return { ...inv, rank: newRank };
      }
      if (inv.id === otherInvite.id) {
        return { ...inv, rank: currentRank };
      }
      return inv;
    });

    setInvitationsWithScores(updatedInvites);
    dispatch({
      type: "swapInvitationRanks",
      payload: { invitationId1: invitationId, invitationId2: otherInvite.id },
    });

    try {
      await moveCandidateRank(assessment.id, invitationId, direction, { accessToken });
      
      setInvitationsWithScores((prev) => {
        return prev.map((inv) => {
          if (inv.id === invitationId) {
            return { ...inv, score: currentScore ?? null };
          }
          if (inv.id === otherInvite.id) {
            return { ...inv, score: otherScore ?? null };
          }
          return inv;
        });
      });
      await loadScores();
    } catch (err) {
      console.error("Failed to move candidate", err);
      await loadScores();
      alert("Failed to move candidate. Please try again.");
      setMovingCandidate(null);
      return;
    }

    setMovingCandidate(null);
  };

  if (!assessment) {
    return null;
  }

  const seed = state.seeds.find((item) => item.id === assessment.seedId);

  function scheduleReset(inviteId: string) {
    setTimeout(() => {
      setCopyStates((prev) => {
        if (!(inviteId in prev)) {
          return prev;
        }
        const { [inviteId]: _, ...rest } = prev;
        return rest;
      });
    }, 2000);
  }

  async function handleCopyInvite(inviteId: string, startLinkToken?: string | null) {
    const inviteLink = buildCandidateStartLink(startLinkToken, runtimeOrigin);
    if (!inviteLink) {
      setCopyStates((prev) => ({ ...prev, [inviteId]: "error" }));
      scheduleReset(inviteId);
      return;
    }

    try {
      if (!navigator.clipboard) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(inviteLink);
      setCopyStates((prev) => ({ ...prev, [inviteId]: "copied" }));
      scheduleReset(inviteId);
    } catch (copyError) {
      console.error("Failed to copy invite link", copyError);
      setCopyStates((prev) => ({ ...prev, [inviteId]: "error" }));
      scheduleReset(inviteId);
    }
  }

  const sortedInvites = [...invitationsWithScores].sort((a, b) => {
    if (a.rank === null && b.rank === null) return 0;
    if (a.rank === null) return 1;
    if (b.rank === null) return -1;
    return a.rank - b.rank;
  });

  const hasRankedCandidates = sortedInvites.some((inv) => inv.rank !== null);
  const rankedInvites = sortedInvites.filter((inv) => inv.rank !== null);
  const minRank = rankedInvites.length > 0 ? Math.min(...rankedInvites.map((inv) => inv.rank!)) : null;
  const maxRank = rankedInvites.length > 0 ? Math.max(...rankedInvites.map((inv) => inv.rank!)) : null;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm text-zinc-500">Seed: {seed?.seedRepo}</p>
          <h1 className="mt-1 text-2xl font-semibold text-zinc-900">{assessment.title}</h1>
          <p className="mt-2 max-w-2xl text-sm text-zinc-500">
            {assessment.description ?? "No description provided yet."}
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild>
            <Link href={`/app/dashboard/assessments/${assessment.id}/invites`}>Manage invites</Link>
          </Button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Candidate instructions</CardTitle>
            <CardDescription>Rendered Markdown shown on the candidate start page.</CardDescription>
          </CardHeader>
          <CardContent>
            <Markdown className="prose prose-zinc max-w-none">
              {assessment.instructions ?? ""}
            </Markdown>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Time windows</CardTitle>
            <CardDescription>Deadlines are calculated when invites are sent and started.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm text-zinc-600">
            <div>
              <p className="text-xs uppercase tracking-wide text-zinc-400">Time to start</p>
              <p className="text-lg font-semibold text-zinc-900">{assessment.timeToStartHours} hours</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-zinc-400">Time to complete</p>
              <p className="text-lg font-semibold text-zinc-900">{assessment.timeToCompleteHours} hours</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-zinc-400">Created</p>
              <p>{format(new Date(assessment.createdAt), "MMM d, yyyy")}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-zinc-400">Seed SHA</p>
              <p className="font-mono text-sm">{seed?.latestMainSha}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base">Candidate Rankings</CardTitle>
            <CardDescription>Candidates ranked by code analysis score</CardDescription>
          </div>
          <Button
            onClick={handleAutoRank}
            disabled={autoRanking || !accessToken}
            variant="outline"
            size="sm"
          >
            {autoRanking ? "Ranking..." : "Auto-rank by Score"}
          </Button>
        </CardHeader>
        <CardContent className="divide-y divide-zinc-100">
          {sortedInvites.length === 0 ? (
            <p className="py-6 text-sm text-zinc-500">No invites yet.</p>
          ) : (
            sortedInvites.map((invite, index) => {
              const isTop = invite.rank === minRank;
              const isBottom = invite.rank === maxRank;
              const isMoving = movingCandidate === invite.id;
              const canMoveUp = hasRankedCandidates && !isTop && invite.rank !== null;
              const canMoveDown = hasRankedCandidates && !isBottom && invite.rank !== null;

              return (
                <div
                  key={invite.id}
                  className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-center gap-4">
                    {invite.rank !== null ? (
                      <div className="flex h-8 w-8 items-center justify-center rounded-md bg-zinc-100 text-sm font-semibold text-zinc-900">
                        {invite.rank}
                      </div>
                    ) : (
                      <div className="flex h-8 w-8 items-center justify-center rounded-md bg-zinc-50 text-xs text-zinc-400">
                        —
                      </div>
                    )}
                    <div>
                      <p className="font-medium text-zinc-900">{invite.candidateName}</p>
                      <p className="text-sm text-zinc-500">{invite.candidateEmail}</p>
                    </div>
                  </div>
                  <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
                    <div className="flex items-center gap-3">
                      <Badge className="capitalize">{invite.status}</Badge>
                      {invite.scoreLoading ? (
                        <span className="text-xs text-zinc-400">Loading score...</span>
                      ) : invite.score !== null ? (
                        <span className="text-xs font-medium text-zinc-700">
                          Score: {(invite.score * 100).toFixed(1)}%
                        </span>
                      ) : (
                        <span className="text-xs text-zinc-400">Not analyzed</span>
                      )}
                      <p className="text-xs text-zinc-500">
                        Sent {format(new Date(invite.sentAt), "MMM d, yyyy")}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {hasRankedCandidates && invite.rank !== null && (
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 w-7 p-0"
                            onClick={() => handleMoveRank(invite.id, "up")}
                            disabled={!canMoveUp || isMoving}
                            title="Move up"
                          >
                            ↑
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 w-7 p-0"
                            onClick={() => handleMoveRank(invite.id, "down")}
                            disabled={!canMoveDown || isMoving}
                            title="Move down"
                          >
                            ↓
                          </Button>
                        </div>
                      )}
                      <Button asChild size="sm" variant="outline">
                        <Link href={`/app/review/${invite.id}`}>Review</Link>
                      </Button>
                      {invite.startLinkToken ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleCopyInvite(invite.id, invite.startLinkToken)}
                        >
                          {copyStates[invite.id] === "copied"
                            ? "Copied!"
                            : copyStates[invite.id] === "error"
                              ? "Copy failed"
                              : "Copy invite link"}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}
