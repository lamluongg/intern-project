"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { fetchAIAnalysis, triggerAIAnalysis } from "@/lib/api";
import { Markdown } from "@/components/ui/markdown";
import type { ApiRequestOptions } from "@/lib/api";
import type { AIAnalysisResult } from "@/lib/types";

interface AIAnalysisProps {
  invitationId: string;
  accessToken: string | null;
  submittedAt: string | null;
}

interface ScoreBreakdown {
  label: string;
  earned: number;
  total: number;
}

function parseScores(analysisText: string): { scores: ScoreBreakdown[]; total: { earned: number; total: number } } | null {
  const scoresStart = analysisText.indexOf("SCORES_START");
  const scoresEnd = analysisText.indexOf("SCORES_END");
  
  if (scoresStart === -1 || scoresEnd === -1) {
    return null;
  }
  
  const scoresSection = analysisText.substring(scoresStart + 11, scoresEnd).trim();
  const lines = scoresSection.split("\n");
  
  const scores: ScoreBreakdown[] = [];
  let totalEarned = 0;
  let totalMax = 0;
  
  for (const line of lines) {
    if (line.startsWith("TOTAL:")) {
      const totalMatch = line.match(/TOTAL:\s*([\d.]+)\s*\/\s*([\d.]+)/);
      if (totalMatch) {
        totalEarned = parseFloat(totalMatch[1]);
        totalMax = parseFloat(totalMatch[2]);
      }
    } else {
      const match = line.match(/^(.+?):\s*([\d.]+)\s*\/\s*([\d.]+)$/);
      if (match) {
        const label = match[1].trim();
        const earned = parseFloat(match[2]);
        const total = parseFloat(match[3]);
        scores.push({ label, earned, total });
      }
    }
  }
  
  return { scores, total: { earned: totalEarned, total: totalMax } };
}

function formatAnalysisText(text: string): string {
  // Remove the scores section from the display text
  const scoresStart = text.indexOf("SCORES_START");
  const scoresEnd = text.indexOf("SCORES_END");
  
  if (scoresStart !== -1 && scoresEnd !== -1) {
    return text.substring(0, scoresStart) + text.substring(scoresEnd + 10);
  }
  
  return text;
}

function parseAnalysisSections(text: string): { title: string; content: string }[] {
  const sections: { title: string; content: string }[] = [];
  const lines = text.split("\n");
  
  let currentSection: { title: string; content: string } | null = null;
  let currentContent: string[] = [];
  
  for (const line of lines) {
    // Check if this is a level 2 heading (##)
    if (line.startsWith("## ")) {
      // Save previous section if it exists
      if (currentSection && currentContent.length > 0) {
        sections.push({
          title: currentSection.title,
          content: currentContent.join("\n").trim(),
        });
      }
      
      // Start new section
      currentSection = { title: line.replace(/^##\s+/, ""), content: "" };
      currentContent = [];
    } else if (currentSection) {
      currentContent.push(line);
    }
  }
  
  // Save last section
  if (currentSection && currentContent.length > 0) {
    sections.push({
      title: currentSection.title,
      content: currentContent.join("\n").trim(),
    });
  }
  
  return sections;
}

export function AIAnalysis({ invitationId, accessToken, submittedAt }: AIAnalysisProps) {
  const [analysis, setAnalysis] = useState<AIAnalysisResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [triggering, setTriggering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasAutoTriggered = useRef(false);

  const loadAnalysis = useCallback(async () => {
    if (!accessToken) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const options: ApiRequestOptions = { accessToken };
      const result = await fetchAIAnalysis(invitationId, options);
      setAnalysis(result);
    } catch (err) {
      if (err instanceof Error && ((err as any).status === 404 || err.message.includes("404"))) {
        // No analysis exists yet - this is fine
        setAnalysis(null);
        setError(null);
      } else {
        const message = err instanceof Error ? err.message : "Failed to load analysis";
        setError(message);
      }
    } finally {
      setLoading(false);
    }
  }, [invitationId, accessToken]);

  useEffect(() => {
    loadAnalysis();
  }, [loadAnalysis]);

  const handleTriggerAnalysis = useCallback(async () => {
    if (!accessToken) {
      setError("Sign in to trigger analysis");
      return;
    }

    setTriggering(true);
    setError(null);
    try {
      const options: ApiRequestOptions = { accessToken };
      const result = await triggerAIAnalysis(invitationId, options);
      setAnalysis(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to trigger analysis";
      setError(message);
      // If analysis was created but failed, try to load it to show the error state
      try {
        await loadAnalysis();
      } catch {
        // Ignore errors when loading
      }
    } finally {
      setTriggering(false);
    }
  }, [invitationId, accessToken, loadAnalysis]);

  // Auto-trigger analysis if candidate submitted and no analysis exists
  useEffect(() => {
    if (submittedAt && !analysis && !loading && !triggering && accessToken && !hasAutoTriggered.current) {
      hasAutoTriggered.current = true;
      handleTriggerAnalysis();
    }
  }, [submittedAt, analysis, loading, triggering, accessToken, handleTriggerAnalysis]);

  if (loading && !analysis) {
    return (
      <div className="space-y-6">
        <div className="text-center py-8 text-zinc-500">Loading analysis...</div>
      </div>
    );
  }

  if (error && !analysis) {
    return (
      <div className="space-y-6">
        <div className="text-center py-8 text-red-600">{error}</div>
      </div>
    );
  }

  if (!analysis) {
    return (
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Code Analysis</CardTitle>
            <CardDescription>Generate automated analysis of the candidate's code submission</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-zinc-600 mb-4">
              No analysis has been generated yet. Click the button below to generate an analysis of
              the candidate's code.
            </p>
            <Button onClick={handleTriggerAnalysis} disabled={triggering || !accessToken}>
              {triggering ? "Analyzing..." : "Generate Analysis"}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (analysis.status === "pending") {
    return (
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Code Analysis</CardTitle>
            <CardDescription>Analysis in progress</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-zinc-600 mb-4">Analysis is in progress...</p>
            <Button onClick={loadAnalysis} disabled={loading}>
              {loading ? "Refreshing..." : "Refresh"}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (analysis.status === "failed") {
    return (
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Code Analysis</CardTitle>
            <CardDescription>Analysis failed</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-sm text-red-600 mb-4">
              <p className="font-semibold mb-1">Analysis failed:</p>
              <p>{analysis.errorMessage || "Unknown error"}</p>
            </div>
            <Button onClick={handleTriggerAnalysis} disabled={triggering || !accessToken}>
              {triggering ? "Retrying..." : "Retry Analysis"}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const scoreData = analysis.analysisResult ? parseScores(analysis.analysisResult) : null;
  const displayText = analysis.analysisResult ? formatAnalysisText(analysis.analysisResult) : "";
  const sections = displayText ? parseAnalysisSections(displayText) : [];

  // Filter out "Scoring Breakdown" section since it's shown on the right
  const filteredSections = sections.filter((s) => s.title.toLowerCase() !== "scoring breakdown");

  return (
    <div className="space-y-6">
      <div className="flex flex-row items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-zinc-900">Code Analysis</h2>
          <p className="text-sm text-zinc-500">Automated code review and scoring</p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={loadAnalysis}
            disabled={loading}
          >
            {loading ? "Refreshing..." : "Refresh"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleTriggerAnalysis}
            disabled={triggering || !accessToken}
          >
            {triggering ? "Regenerating..." : "Regenerate"}
          </Button>
        </div>
      </div>

      {analysis.analysisResult ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left Panel - Analysis Details */}
          <div className="lg:col-span-2 space-y-4">
            {filteredSections.length > 0 ? (
              filteredSections.map((section, index) => {
                // Special styling for Executive Summary
                if (section.title === "Executive Summary") {
                  return (
                    <Card key={index} className="border-zinc-200">
                      <CardContent className="pt-6">
                        <h3 className="text-base font-semibold text-zinc-900 mb-3">
                          {section.title}
                        </h3>
                        <div className="prose prose-sm max-w-none text-zinc-700 leading-relaxed">
                          <Markdown>{section.content}</Markdown>
                        </div>
                      </CardContent>
                    </Card>
                  );
                }

                // Special styling for Code Quality Assessment
                if (section.title === "Code Quality Assessment") {
                  return (
                    <Card key={index} className="border-zinc-200">
                      <CardContent className="pt-6">
                        <h3 className="text-base font-semibold text-zinc-900 mb-4">
                          {section.title}
                        </h3>
                        <div className="space-y-4">
                          <div className="prose prose-sm max-w-none text-zinc-700">
                            <Markdown>{section.content}</Markdown>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  );
                }

                // Special styling for Feature Completion
                if (section.title === "Feature Completion") {
                  return (
                    <Card key={index} className="border-zinc-200">
                      <CardContent className="pt-6">
                        <h3 className="text-base font-semibold text-zinc-900 mb-4">
                          {section.title}
                        </h3>
                        <div className="prose prose-sm max-w-none text-zinc-700">
                          <Markdown>{section.content}</Markdown>
                        </div>
                      </CardContent>
                    </Card>
                  );
                }

                // Default styling for other sections
                return (
                  <Card key={index} className="border-zinc-200">
                    <CardContent className="pt-6">
                      <h3 className="text-base font-semibold text-zinc-900 mb-4">
                        {section.title}
                      </h3>
                      <div className="prose prose-sm max-w-none text-zinc-700 leading-relaxed">
                        <Markdown>{section.content}</Markdown>
                      </div>
                    </CardContent>
                  </Card>
                );
              })
            ) : (
              // Fallback to raw markdown if parsing fails
              <Card className="border-zinc-200">
                <CardContent className="pt-6">
                  <div className="prose prose-sm max-w-none text-zinc-700 leading-relaxed">
                    <Markdown>{displayText}</Markdown>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>

          {/* Right Panel - Score Summary */}
          <div className="lg:col-span-1">
            <Card className="border-zinc-200">
              <CardHeader>
                <CardTitle className="text-base">Score Summary</CardTitle>
                <CardDescription>Calculated score based on analysis</CardDescription>
              </CardHeader>
              <CardContent>
                {scoreData ? (
                  <div className="space-y-4">
                    <div className="space-y-1">
                      <div className="flex items-baseline justify-between">
                        <span className="text-sm font-medium text-zinc-700">SCORE</span>
                      </div>
                      <div className="flex items-baseline gap-2">
                        <span className="text-2xl font-semibold text-zinc-900">
                          {scoreData.total.earned.toFixed(2)}
                        </span>
                        <span className="text-lg text-zinc-500">/ {scoreData.total.total.toFixed(2)}</span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-baseline justify-between">
                        <span className="text-sm font-medium text-zinc-700">PERCENTAGE</span>
                      </div>
                      <div>
                        <span className="text-2xl font-semibold text-zinc-900">
                          {((scoreData.total.earned / scoreData.total.total) * 100).toFixed(1)}%
                        </span>
                      </div>
                    </div>

                    <div className="border-t border-zinc-200 pt-4 mt-4">
                      <div className="text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-3">
                        BREAKDOWN
                      </div>
                      <div className="space-y-3">
                        {scoreData.scores.map((score, index) => {
                          const percentage = (score.earned / score.total) * 100;
                          const isComplete = percentage === 100;
                          
                          return (
                            <div key={index} className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                {isComplete && (
                                  <span className="text-green-600 text-sm">✓</span>
                                )}
                                <span className="text-sm text-zinc-700">{score.label}</span>
                              </div>
                              <div className="flex items-baseline gap-1">
                                <span className={`text-sm font-medium ${isComplete ? 'text-zinc-900' : 'text-zinc-600'}`}>
                                  {score.earned.toFixed(2)}
                                </span>
                                <span className="text-sm text-zinc-400">/ {score.total.toFixed(2)}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-sm text-zinc-500">
                    <p>No scoring breakdown available.</p>
                    <p className="mt-2">Score information will appear here once the analysis is complete.</p>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      ) : (
        <Card>
          <CardContent className="py-8 text-center text-zinc-500">
            No analysis result available.
          </CardContent>
        </Card>
      )}
    </div>
  );
}
