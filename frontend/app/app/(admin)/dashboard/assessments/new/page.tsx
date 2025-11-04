"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAdminData } from "@/providers/admin-data-provider";
import { useSupabaseAuth } from "@/providers/supabase-provider";
import { createAssessment, createSeed, startGitHubInstallation } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export default function NewAssessmentPage() {
  const router = useRouter();
  const { state, dispatch, currentAdmin, org, githubInstallation } = useAdminData();
  const { accessToken, user: supabaseUser } = useSupabaseAuth();
  const [formState, setFormState] = useState({
    title: "",
    description: "",
    instructions: "",
    seedId: state.seeds[0]?.id ?? "",
    timeToStartHours: 72,
    timeToCompleteHours: 48,
    candidateEmailSubject: "You're invited to an Afterquery assessment",
    candidateEmailBody: "Hi {candidate_name}, excited to see your work!",
    aiAnalysisEnabled: true,
    aiAnalysisPrompt: "",
    featureChecklist: [] as string[],
    codeQualityFocus: [] as string[],
  });
  const [featureInput, setFeatureInput] = useState("");
  const [showSeedForm, setShowSeedForm] = useState(state.seeds.length === 0);
  const [seedFormState, setSeedFormState] = useState({
    repoInput: "",
    defaultBranch: "main",
  });
  const [seedError, setSeedError] = useState<string | null>(null);
  const [creatingSeed, setCreatingSeed] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [connectingGitHub, setConnectingGitHub] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  const isGitHubConnected = githubInstallation?.connected ?? false;

  useEffect(() => {
    if (isGitHubConnected) {
      setConnectError(null);
    }
  }, [isGitHubConnected]);

  useEffect(() => {
    setFormState((prev) => {
      const hasExistingSeed = prev.seedId && state.seeds.some((seed) => seed.id === prev.seedId);
      const fallbackSeedId = state.seeds[0]?.id ?? "";
      if (hasExistingSeed || fallbackSeedId === prev.seedId) {
        return prev;
      }
      return { ...prev, seedId: fallbackSeedId };
    });
  }, [state.seeds]);

  useEffect(() => {
    if (state.seeds.length === 0) {
      setShowSeedForm(true);
    }
  }, [state.seeds.length]);

  if (!org) {
    return null;
  }

  const hasSeeds = state.seeds.length > 0;

  async function handleConnectGitHub() {
    if (connectingGitHub) return;
    setConnectError(null);

    if (!org) {
      setConnectError("Create or join an organization before connecting GitHub");
      return;
    }

    if (!accessToken) {
      setConnectError("Sign in to connect the GitHub App");
      return;
    }

    try {
      setConnectingGitHub(true);
      const callbackUrl = `${window.location.origin}/app/github/install/callback`;
      const returnPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      const installationUrl = await startGitHubInstallation(org.id, {
        accessToken,
        redirectUrl: callbackUrl,
        returnPath,
      });
      window.location.href = installationUrl;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to start GitHub installation";
      setConnectError(message);
    } finally {
      setConnectingGitHub(false);
    }
  }

  async function handleCreateSeed() {
    if (creatingSeed) return;
    setSeedError(null);

    if (!org) {
      setSeedError("Create or join an organization before adding repositories");
      return;
    }

    if (!isGitHubConnected) {
      setSeedError("Connect the GitHub App before adding repositories");
      return;
    }

    const trimmedInput = seedFormState.repoInput.trim();
    if (!trimmedInput) {
      setSeedError("Enter a template repository link");
      return;
    }

    if (!accessToken) {
      setSeedError("Sign in to add repositories");
      return;
    }

    let repoUrl: string;
    let repoFullName: string;
    try {
      const parsed = new URL(
        trimmedInput.startsWith("http://") || trimmedInput.startsWith("https://")
          ? trimmedInput
          : `https://github.com/${trimmedInput}`,
      );
      const pathSegments = parsed.pathname.split("/").filter(Boolean);
      if (pathSegments.length < 2) {
        throw new Error("Invalid repository path");
      }
      repoFullName = `${pathSegments[0]}/${pathSegments[1]}`;
      repoUrl = `https://github.com/${repoFullName}`;
    } catch (error) {
      setSeedError("Enter a valid GitHub repository URL or owner/name");
      return;
    }

    const defaultBranch = seedFormState.defaultBranch.trim() || "main";

    try {
      setCreatingSeed(true);
      const newSeed = await createSeed(
        {
          orgId: org.id,
          sourceRepoUrl: repoUrl,
          defaultBranch,
        },
        { accessToken },
      );
      dispatch({ type: "createSeed", payload: newSeed });
      setFormState((prev) => ({ ...prev, seedId: newSeed.id }));
      setSeedFormState({ repoInput: "", defaultBranch: "main" });
      setShowSeedForm(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to add repository";
      if (message.includes('409')) {
        setSeedError('Connect the GitHub App before adding repositories.');
      } else {
        setSeedError(message);
      }
    } finally {
      setCreatingSeed(false);
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!formState.title || !formState.seedId) {
      setFormError("Title and seed are required");
      return;
    }

    if (!accessToken) {
      setFormError("Sign in to create assessments");
      return;
    }

    if (!org) {
      setFormError("Create or join an organization before creating assessments");
      return;
    }

    setFormError(null);
    setIsSubmitting(true);
    try {
      const newAssessment = await createAssessment(
        {
          orgId: org.id,
          seedId: formState.seedId,
          title: formState.title,
          description: formState.description,
          instructions: formState.instructions,
          candidateEmailSubject: formState.candidateEmailSubject,
          candidateEmailBody: formState.candidateEmailBody,
          timeToStartHours: Number(formState.timeToStartHours),
          timeToCompleteHours: Number(formState.timeToCompleteHours),
          createdBy: currentAdmin?.id ?? supabaseUser?.id ?? null,
          aiAnalysisPrompt: formState.aiAnalysisEnabled
            ? (() => {
                // Build rubric from structured inputs
                const parts: string[] = [];
                
                if (formState.featureChecklist.length > 0) {
                  parts.push(
                    `Feature Checklist:\n${formState.featureChecklist.map((f) => `- ${f}`).join("\n")}`
                  );
                }
                
                if (formState.codeQualityFocus.length > 0) {
                  const focusLabels: Record<string, string> = {
                    architecture: "Architecture & Structure",
                    "error-handling": "Error Handling",
                    testing: "Testing",
                    "best-practices": "Best Practices",
                  };
                  parts.push(
                    `Code Quality Focus:\n${formState.codeQualityFocus
                      .map((id) => `- ${focusLabels[id] || id}`)
                      .join("\n")}`
                  );
                }
                
                if (formState.aiAnalysisPrompt.trim()) {
                  parts.push(`Custom Criteria:\n${formState.aiAnalysisPrompt.trim()}`);
                }
                
                return parts.length > 0 ? parts.join("\n\n") : null;
              })()
            : null,
        },
        { accessToken },
      );

      dispatch({ type: "createAssessment", payload: newAssessment });
      router.push(`/app/dashboard/assessments/${newAssessment.id}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to create assessment";
      setFormError(message);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-900">Create assessment</h1>
        <p className="text-sm text-zinc-500">
          Define instructions, pick a seed repo, and customize the candidate email template.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Assessment details</CardTitle>
          <CardDescription>Seeds pin to main at start time. Keep instructions Markdown-friendly.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="title">Title</Label>
              <Input
                id="title"
                value={formState.title}
                onChange={(event) => setFormState((prev) => ({ ...prev, title: event.target.value }))}
                required
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="seed">Seed repository</Label>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-auto px-2 py-1 text-xs text-blue-600 hover:text-blue-700"
                  onClick={() => setShowSeedForm((prev) => !prev)}
                >
                  {showSeedForm ? "Hide" : "Add repository"}
                </Button>
              </div>
              <select
                id="seed"
                value={formState.seedId}
                onChange={(event) => setFormState((prev) => ({ ...prev, seedId: event.target.value }))}
                className="h-10 w-full rounded-md border border-zinc-200 bg-white px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-200 disabled:cursor-not-allowed disabled:bg-zinc-50"
                disabled={!hasSeeds}
                required={hasSeeds}
              >
                {hasSeeds ? (
                  state.seeds.map((seed) => (
                    <option key={seed.id} value={seed.id}>
                      {seed.seedRepo}
                    </option>
                  ))
                ) : (
                  <option value="">No repositories yet</option>
                )}
              </select>
              {!hasSeeds ? (
                <p className="text-xs text-zinc-500">
                  Add a GitHub repository to use as the starter template for this assessment.
                </p>
              ) : null}
            </div>
          </div>
          {showSeedForm ? (
            <div className="space-y-4 rounded-lg border border-dashed border-zinc-300 p-4">
              {!isGitHubConnected ? (
                <div className="space-y-3 rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-700">
                  <p>Connect the GitHub App to mirror repositories into this project.</p>
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={handleConnectGitHub}
                      disabled={connectingGitHub}
                    >
                      {connectingGitHub ? "Redirecting..." : "Connect GitHub App"}
                    </Button>
                    {connectError ? <p className="text-xs text-red-600">{connectError}</p> : null}
                  </div>
                </div>
              ) : null}

              <div className="space-y-2">
                <Label htmlFor="repoInput">Template repository link</Label>
                <Input
                  id="repoInput"
                  placeholder="https://github.com/owner/repo"
                  value={seedFormState.repoInput}
                  onChange={(event) =>
                    setSeedFormState((prev) => ({ ...prev, repoInput: event.target.value }))
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      handleCreateSeed();
                    }
                  }}
                />
                <p className="text-xs text-zinc-500">
                  Provide a public or template repository. We recommend adding the GitHub App before
                  inviting candidates.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="defaultBranch">Default branch</Label>
                <Input
                  id="defaultBranch"
                  value={seedFormState.defaultBranch}
                  onChange={(event) =>
                    setSeedFormState((prev) => ({ ...prev, defaultBranch: event.target.value }))
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      handleCreateSeed();
                    }
                  }}
                />
                <p className="text-xs text-zinc-500">
                  We’ll rename the source default branch to match what you enter here (defaults to main).
                </p>
              </div>
              {seedError ? <p className="text-xs text-red-600">{seedError}</p> : null}
              <div className="flex items-center justify-end gap-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setSeedFormState({ repoInput: "", defaultBranch: "main" });
                    setSeedError(null);
                    setShowSeedForm(false);
                  }}
                >
                  Cancel
                </Button>
                <Button type="button" onClick={handleCreateSeed} disabled={creatingSeed || !isGitHubConnected}>
                  {creatingSeed ? "Saving..." : "Save repository"}
                </Button>
              </div>
            </div>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="description">Summary</Label>
            <Textarea
              id="description"
              value={formState.description}
              onChange={(event) => setFormState((prev) => ({ ...prev, description: event.target.value }))}
              placeholder="High-level overview of the take-home"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="instructions">Detailed instructions</Label>
            <Textarea
              id="instructions"
              value={formState.instructions}
              onChange={(event) => setFormState((prev) => ({ ...prev, instructions: event.target.value }))}
              placeholder="Markdown supported guidance for candidates"
              className="min-h-[160px]"
            />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="start">Time to start (hours)</Label>
              <Input
                id="start"
                type="number"
                min={1}
                value={formState.timeToStartHours}
                onChange={(event) => setFormState((prev) => ({ ...prev, timeToStartHours: Number(event.target.value) }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="complete">Time to complete (hours)</Label>
              <Input
                id="complete"
                type="number"
                min={1}
                value={formState.timeToCompleteHours}
                onChange={(event) =>
                  setFormState((prev) => ({ ...prev, timeToCompleteHours: Number(event.target.value) }))
                }
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Code Analysis Configuration</CardTitle>
          <CardDescription>
            Configure automated code analysis. Leave empty to use default analysis (code quality + feature completion).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex items-center space-x-2">
            <input
              type="checkbox"
              id="aiAnalysisEnabled"
              checked={formState.aiAnalysisEnabled}
              onChange={(event) =>
                setFormState((prev) => ({ ...prev, aiAnalysisEnabled: event.target.checked }))
              }
              className="h-4 w-4 rounded border-zinc-300 text-blue-600 focus:ring-blue-500"
            />
            <Label htmlFor="aiAnalysisEnabled" className="text-sm font-medium cursor-pointer">
              Enable Code Analysis
            </Label>
          </div>

          {formState.aiAnalysisEnabled && (
            <div className="space-y-6 pl-6 border-l-2 border-zinc-200">
              <div className="space-y-3">
                <Label className="text-sm font-medium">Feature Checklist (Optional)</Label>
                <p className="text-xs text-zinc-500">
                  Add specific features or requirements to check. These will appear in the analysis checklist.
                </p>
                <div className="flex gap-2">
                  <Input
                    placeholder="e.g., User authentication"
                    value={featureInput}
                    onChange={(event) => setFeatureInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && featureInput.trim()) {
                        event.preventDefault();
                        setFormState((prev) => ({
                          ...prev,
                          featureChecklist: [...prev.featureChecklist, featureInput.trim()],
                        }));
                        setFeatureInput("");
                      }
                    }}
                    className="flex-1"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      if (featureInput.trim()) {
                        setFormState((prev) => ({
                          ...prev,
                          featureChecklist: [...prev.featureChecklist, featureInput.trim()],
                        }));
                        setFeatureInput("");
                      }
                    }}
                  >
                    Add
                  </Button>
                </div>
                {formState.featureChecklist.length > 0 && (
                  <div className="space-y-2">
                    {formState.featureChecklist.map((feature, index) => (
                      <div
                        key={index}
                        className="flex items-center justify-between rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm"
                      >
                        <span>{feature}</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0 text-zinc-500 hover:text-red-600"
                          onClick={() => {
                            setFormState((prev) => ({
                              ...prev,
                              featureChecklist: prev.featureChecklist.filter((_, i) => i !== index),
                            }));
                          }}
                        >
                          ×
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <Label className="text-sm font-medium">Code Quality Focus (Optional)</Label>
                <p className="text-xs text-zinc-500">
                  Select areas to emphasize in the analysis. All areas will be analyzed by default.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  {[
                    { id: "architecture", label: "Architecture & Structure" },
                    { id: "error-handling", label: "Error Handling" },
                    { id: "testing", label: "Testing" },
                    { id: "best-practices", label: "Best Practices" },
                  ].map((area) => (
                    <div key={area.id} className="flex items-center space-x-2">
                      <input
                        type="checkbox"
                        id={`focus-${area.id}`}
                        checked={formState.codeQualityFocus.includes(area.id)}
                        onChange={(event) => {
                          if (event.target.checked) {
                            setFormState((prev) => ({
                              ...prev,
                              codeQualityFocus: [...prev.codeQualityFocus, area.id],
                            }));
                          } else {
                            setFormState((prev) => ({
                              ...prev,
                              codeQualityFocus: prev.codeQualityFocus.filter((id) => id !== area.id),
                            }));
                          }
                        }}
                        className="h-4 w-4 rounded border-zinc-300 text-blue-600 focus:ring-blue-500"
                      />
                      <Label
                        htmlFor={`focus-${area.id}`}
                        className="text-sm cursor-pointer text-zinc-700"
                      >
                        {area.label}
                      </Label>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="aiAnalysisPrompt" className="text-sm font-medium">
                  Custom Rubric (Optional)
                </Label>
                <p className="text-xs text-zinc-500">
                  Add specific analysis criteria or instructions. This will guide the analysis along with the
                  feature checklist and code quality focus above.
                </p>
                <Textarea
                  id="aiAnalysisPrompt"
                  value={formState.aiAnalysisPrompt}
                  onChange={(event) =>
                    setFormState((prev) => ({ ...prev, aiAnalysisPrompt: event.target.value }))
                  }
                  placeholder="e.g., Pay special attention to API design and documentation quality..."
                  className="min-h-[100px]"
                />
              </div>

              <div className="rounded-md bg-blue-50 border border-blue-200 p-3 text-sm text-blue-700">
                <p className="font-medium mb-1">💡 Tip</p>
                <p>
                  Leave all fields empty to use the default analysis (code quality + feature completion from
                  instructions). The AI will automatically extract features from your instructions and create a
                  checklist.
                </p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Candidate email</CardTitle>
          <CardDescription>
            Tokens are merged when sending. Variables:
            <span className="ml-2 space-x-2 text-xs">
              <code>{"{candidate_name}"}</code>
              <code>{"{assessment_title}"}</code>
              <code>{"{start_deadline}"}</code>
              <code>{"{complete_deadline}"}</code>
            </span>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="subject">Subject</Label>
            <Input
              id="subject"
              value={formState.candidateEmailSubject}
              onChange={(event) =>
                setFormState((prev) => ({ ...prev, candidateEmailSubject: event.target.value }))
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="body">Body</Label>
            <Textarea
              id="body"
              value={formState.candidateEmailBody}
              onChange={(event) =>
                setFormState((prev) => ({ ...prev, candidateEmailBody: event.target.value }))
              }
              className="min-h-[160px]"
            />
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end gap-3">
        <Button variant="outline" type="button" onClick={() => router.back()}>
          Cancel
        </Button>
        {formError ? <p className="flex-1 text-sm text-red-600">{formError}</p> : <span className="flex-1" />}
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? "Saving..." : "Save and continue"}
        </Button>
      </div>
    </form>
  );
}
