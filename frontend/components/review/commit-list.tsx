"use client";

import { formatDistanceToNow } from "date-fns";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { CommitInfo } from "@/lib/api";
import Link from "next/link";

interface CommitListProps {
  commits: CommitInfo[];
}

export function CommitList({ commits }: CommitListProps) {
  if (commits.length === 0) {
    return (
      <div className="border border-zinc-200 rounded-lg bg-white p-8 text-center text-zinc-500">
        No commits found
      </div>
    );
  }

  return (
    <div className="border border-zinc-200 rounded-lg bg-white overflow-hidden">
      <div className="bg-zinc-50 border-b border-zinc-200 px-4 py-3">
        <h3 className="text-sm font-semibold text-zinc-900">Commits</h3>
      </div>
      <div className="p-4 space-y-4">
        {commits.map((commit, idx) => (
          <div
            key={commit.sha}
            className={`pb-4 ${idx !== commits.length - 1 ? "border-b border-zinc-200" : ""}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-2">
                  <code className="text-xs font-mono bg-zinc-100 px-1.5 py-0.5 rounded text-zinc-700">
                    {commit.sha.substring(0, 7)}
                  </code>
                  {commit.url && (
                    <Link
                      href={commit.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-600 hover:text-blue-800 text-xs hover:underline"
                    >
                      View on GitHub
                    </Link>
                  )}
                </div>
                <p className="text-sm font-medium text-zinc-900 mb-1.5">
                  {commit.message.split("\n")[0]}
                </p>
                <div className="flex items-center gap-2 text-xs text-zinc-500">
                  <span>{commit.authorName}</span>
                  <span>•</span>
                  <span>{formatDistanceToNow(new Date(commit.date), { addSuffix: true })}</span>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}



