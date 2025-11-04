"use client";

import { useState, useEffect } from "react";
import { formatDistanceToNow } from "date-fns";
import type { FileDiff, RepoDiffResponse } from "@/lib/api";
import type { ReviewComment } from "@/lib/types";

// Simple syntax highlighting helper with client-side loading
function usePrismHighlight() {
  const [prismLoaded, setPrismLoaded] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined" && !prismLoaded) {
      const loadPrism = async () => {
        try {
          // Load Prism from CDN script tag for better compatibility
          const loadScript = (src: string): Promise<void> => {
            return new Promise((resolve, reject) => {
              if (document.querySelector(`script[src="${src}"]`)) {
                resolve();
                return;
              }
              const script = document.createElement("script");
              script.src = src;
              script.onload = () => resolve();
              script.onerror = () => reject(new Error(`Failed to load ${src}`));
              document.head.appendChild(script);
            });
          };

          // Load Prism core from CDN
          await loadScript("https://cdnjs.cloudflare.com/ajax/libs/prism/1.29.0/prism.min.js");
          
          // Load essential language components - simpler, working set
          const essentialLanguages = [
            "prism-markup.min.js",
            "prism-css.min.js",
            "prism-clike.min.js", // Base for C-like languages (needed before Python)
            "prism-javascript.min.js",
            "prism-typescript.min.js",
            "prism-python.min.js",
            "prism-java.min.js",
            "prism-c.min.js",
            "prism-csharp.min.js",
            "prism-go.min.js",
            "prism-rust.min.js",
            "prism-ruby.min.js",
            "prism-swift.min.js",
            "prism-kotlin.min.js",
            "prism-scala.min.js",
            "prism-bash.min.js",
            "prism-yaml.min.js",
            "prism-json.min.js",
            "prism-sql.min.js",
            "prism-markdown.min.js",
          ];

          // Load components sequentially - skip PHP as it's causing errors
          for (const component of essentialLanguages) {
            try {
              await loadScript(`https://cdnjs.cloudflare.com/ajax/libs/prism/1.29.0/components/${component}`);
            } catch (e) {
              // Silently skip failed components
            }
          }

          // Load Prism CSS dynamically - check if already loaded
          // Use a minimal theme that only colors text, not backgrounds
          if (!document.querySelector('link[href*="prism"]')) {
            const link = document.createElement("link");
            link.rel = "stylesheet";
            link.href = "https://cdnjs.cloudflare.com/ajax/libs/prism/1.29.0/themes/prism-tomorrow.min.css";
            document.head.appendChild(link);
          }
          
          // Add custom CSS to ensure Prism doesn't override our diff backgrounds
          if (!document.querySelector('style[data-prism-diff-override]')) {
            const style = document.createElement("style");
            style.setAttribute("data-prism-diff-override", "true");
            style.textContent = `
              /* Override Prism styles to preserve diff backgrounds */
              code[class*="language-"] {
                background: transparent !important;
              }
              pre[class*="language-"] {
                background: transparent !important;
              }
              /* Ensure Prism tokens are visible - don't use inherit, use actual colors */
              .token.comment,
              .token.prolog,
              .token.doctype,
              .token.cdata {
                color: #6a737d !important;
                background: transparent !important;
              }
              .token.punctuation {
                color: #24292e !important;
                background: transparent !important;
              }
              .token.property,
              .token.tag,
              .token.boolean,
              .token.number,
              .token.constant,
              .token.symbol,
              .token.deleted {
                color: #e36209 !important;
                background: transparent !important;
              }
              .token.selector,
              .token.attr-name,
              .token.string,
              .token.char,
              .token.builtin,
              .token.inserted {
                color: #032f62 !important;
                background: transparent !important;
              }
              .token.operator {
                color: #d73a49 !important;
                background: transparent !important;
              }
              .token.entity,
              .token.url {
                color: #d73a49 !important;
                background: transparent !important;
              }
              .token.variable {
                color: #e36209 !important;
                background: transparent !important;
              }
              .token.atrule,
              .token.attr-value,
              .token.function,
              .token.class-name {
                color: #6f42c1 !important;
                background: transparent !important;
              }
              .token.keyword {
                color: #d73a49 !important;
                background: transparent !important;
              }
              .token.regex,
              .token.important {
                color: #032f62 !important;
                background: transparent !important;
              }
              /* Ensure all tokens have visible colors */
              .token {
                background: transparent !important;
              }
            `;
            document.head.appendChild(style);
          }

          // Wait a bit for everything to load
          await new Promise(resolve => setTimeout(resolve, 200));
          
          setPrismLoaded(true);
        } catch (e) {
          console.error("Failed to load Prism:", e);
          // Still set as loaded so we can fall back to plain text
          setPrismLoaded(true);
        }
      };
      
      loadPrism();
    }
  }, [prismLoaded]);

  // Helper to escape HTML
  const escapeHtml = (text: string): string => {
    if (typeof window === "undefined") return text;
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
  };

  const highlightCode = (code: string, language: string): string => {
    if (typeof window === "undefined") {
      return escapeHtml(code);
    }

    // If Prism isn't loaded yet, return escaped code
    if (!prismLoaded) {
      return escapeHtml(code);
    }

    try {
      // Get Prism from window (loaded from CDN)
      const prism = (window as any).Prism;
      if (prism && prism.languages && prism.languages[language]) {
        // Simple highlight - don't catch errors inside to see what's failing
        return prism.highlight(code, prism.languages[language], language);
      }
    } catch (e) {
      // Only log if it's not a language-not-found error
      if (e instanceof Error && !e.message.includes("language")) {
        console.error("Prism highlighting error:", e);
      }
    }

    return escapeHtml(code);
  };

  return { highlightCode, prismLoaded };
}

interface DiffViewerProps {
  diff: RepoDiffResponse;
  comments: ReviewComment[];
  repoId: string;
  invitationId: string;
  onCommentAdded?: () => void;
}

interface FileDiffViewProps {
  file: FileDiff;
  comments: ReviewComment[];
  repoId: string;
  onCommentAdded?: () => void;
}

function getLanguageFromFilename(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() || "";
  const languageMap: Record<string, string> = {
    py: "python",
    js: "javascript",
    jsx: "javascript",
    ts: "typescript",
    tsx: "typescript",
    java: "java",
    cpp: "cpp",
    c: "c",
    cs: "csharp",
    go: "go",
    rs: "rust",
    rb: "ruby",
    php: "php",
    swift: "swift",
    kt: "kotlin",
    scala: "scala",
    sh: "bash",
    bash: "bash",
    zsh: "bash",
    yml: "yaml",
    yaml: "yaml",
    json: "json",
    xml: "xml",
    html: "html",
    css: "css",
    scss: "scss",
    sql: "sql",
    md: "markdown",
    r: "r",
    m: "matlab",
    vue: "vue",
  };
  return languageMap[ext] || "text";
}

function parseUnifiedDiff(patch: string | null | undefined): Array<{
  type: "context" | "added" | "removed";
  oldLine?: number;
  newLine?: number;
  content: string;
}> {
  if (!patch) return [];

  const lines = patch.split("\n");
  const result: Array<{
    type: "context" | "added" | "removed";
    oldLine?: number;
    newLine?: number;
    content: string;
  }> = [];

  let oldLineNum = 0;
  let newLineNum = 0;
  let oldStart = 0;
  let newStart = 0;

  for (const line of lines) {
    if (line.startsWith("@@")) {
      // Parse hunk header: @@ -oldStart,oldCount +newStart,newCount @@
      const match = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      if (match) {
        oldStart = parseInt(match[1], 10);
        newStart = parseInt(match[3], 10);
        oldLineNum = oldStart;
        newLineNum = newStart;
      }
      result.push({ type: "context", content: line });
      continue;
    }

    if (line.startsWith("+")) {
      result.push({
        type: "added",
        oldLine: undefined,
        newLine: newLineNum++,
        content: line.substring(1),
      });
    } else if (line.startsWith("-")) {
      result.push({
        type: "removed",
        oldLine: oldLineNum++,
        newLine: undefined,
        content: line.substring(1),
      });
    } else {
      result.push({
        type: "context",
        oldLine: oldLineNum++,
        newLine: newLineNum++,
        content: line.startsWith(" ") ? line.substring(1) : line,
      });
    }
  }

  return result;
}

function FileDiffView({ file, comments, repoId, onCommentAdded }: FileDiffViewProps) {
  // Commenting UI removed - only displaying existing comments
  const { highlightCode, prismLoaded } = usePrismHighlight();

  const diffLines = parseUnifiedDiff(file.patch);
  const fileComments = comments.filter((c) => c.path === file.filename);
  const language = getLanguageFromFilename(file.filename);

  // Commenting feature removed - keeping display of existing comments only

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "added":
        return <span className="text-xs font-medium text-green-700 bg-green-50 px-2 py-0.5 rounded">added</span>;
      case "removed":
        return <span className="text-xs font-medium text-red-700 bg-red-50 px-2 py-0.5 rounded">removed</span>;
      case "modified":
        return <span className="text-xs font-medium text-blue-700 bg-blue-50 px-2 py-0.5 rounded">modified</span>;
      case "renamed":
        return <span className="text-xs font-medium text-yellow-700 bg-yellow-50 px-2 py-0.5 rounded">renamed</span>;
      default:
        return <span className="text-xs font-medium text-gray-700 bg-gray-50 px-2 py-0.5 rounded">{status}</span>;
    }
  };

  return (
    <div className="border border-zinc-200 rounded-lg overflow-hidden bg-white">
      {/* File Header - simplified like screenshot */}
      <div className="bg-white border-b border-zinc-200 px-4 py-2.5 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="text-sm font-mono text-zinc-900">{file.filename}</span>
        </div>
        <div className="flex items-center gap-3 text-xs text-zinc-600">
          <span className="text-green-600 font-medium">+{file.additions}</span>
          {file.deletions > 0 && (
            <span className="text-red-600 font-medium">-{file.deletions}</span>
          )}
        </div>
      </div>

      {/* Diff Content */}
      <div className="relative overflow-x-auto bg-white">
        <table className="w-full border-collapse" style={{ fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace", fontSize: "12px", lineHeight: "1.5" }}>
          <tbody>
            {diffLines.map((line, idx) => {
              const lineComments = fileComments.filter((c) => c.line === line.newLine || c.line === line.oldLine);

              // Two different shades: lighter for line numbers, darker for code
              const lineNumberBg = line.type === "added" 
                ? "bg-[#ddfbe8]" 
                : line.type === "removed" 
                ? "bg-[#ffebe9]" 
                : "bg-[#f6f8fa]";
              
              const codeBg = line.type === "added" 
                ? "bg-[#e6ffed]" 
                : line.type === "removed" 
                ? "bg-[#ffdce0]" 
                : "bg-white";
              
              const textColor = "text-[#24292f]";

              // Use new line number if available, otherwise old line number
              const lineNumber = line.newLine !== undefined ? line.newLine : line.oldLine;

              return (
                <tr
                  key={idx}
                  className="group hover:bg-zinc-50/50 transition-colors"
                  style={{ lineHeight: "24px" }}
                >
                  {/* Line number - lighter shade */}
                  <td className={`w-12 px-4 py-0 text-right text-xs text-[#656d76] select-none align-top ${lineNumberBg}`} style={{ fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace", fontSize: "12px", lineHeight: "24px", verticalAlign: "top" }}>
                    {lineNumber !== undefined ? lineNumber : ""}
                  </td>
                  {/* Code content - darker shade with syntax highlighting */}
                  <td className={`px-4 py-0 align-top ${codeBg}`} style={{ fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace", fontSize: "12px", lineHeight: "24px", verticalAlign: "top" }}>
                    <code
                      style={{ 
                        fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace",
                        fontSize: "12px",
                        lineHeight: "24px",
                        whiteSpace: "pre",
                        display: "block",
                        background: "transparent",
                      }}
                      dangerouslySetInnerHTML={{
                        __html: highlightCode(line.content || " ", language),
                      }}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>


      {/* Existing Comments */}
      {fileComments.length > 0 && (
        <div className="border-t border-zinc-200 p-4 bg-zinc-50 space-y-3">
          <p className="text-xs font-semibold text-zinc-700">Comments</p>
          {fileComments.map((comment) => (
            <div key={comment.id} className="bg-white rounded border border-zinc-200 p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-zinc-800">{comment.author || "Anonymous"}</span>
                <span className="text-xs text-zinc-500">
                  {formatDistanceToNow(new Date(comment.createdAt), { addSuffix: true })}
                </span>
              </div>
              <p className="text-sm text-zinc-700 whitespace-pre-wrap">{comment.body}</p>
              {comment.line && (
                <p className="text-xs text-zinc-500 mt-2">Line {comment.line}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function DiffViewer({ diff, comments, repoId, invitationId, onCommentAdded }: DiffViewerProps) {
  if (diff.files.length === 0) {
    return (
      <div className="border border-zinc-200 rounded-lg bg-white p-8 text-center text-zinc-500">
        No changes found between {diff.baseSha.substring(0, 7)} and {diff.headSha.substring(0, 7)}
      </div>
    );
  }

  const totalAdditions = diff.files.reduce((sum, f) => sum + f.additions, 0);
  const totalDeletions = diff.files.reduce((sum, f) => sum + f.deletions, 0);

  return (
    <div className="space-y-4">
      {/* Summary Header - match screenshot style */}
      <div className="flex items-center gap-2 text-sm text-zinc-600">
        <span className="text-green-600 font-medium">+{totalAdditions}</span>
        {totalDeletions > 0 && (
          <>
            <span>/</span>
            <span className="text-red-600 font-medium">-{totalDeletions}</span>
          </>
        )}
        <span>in {diff.files.length} {diff.files.length === 1 ? "file" : "files"}</span>
        <span>•</span>
        <span>{diff.totalCommits} {diff.totalCommits === 1 ? "commit" : "commits"}</span>
      </div>

      {/* File Diffs */}
      <div className="space-y-4">
        {diff.files.map((file) => (
          <FileDiffView
            key={file.filename}
            file={file}
            comments={comments}
            repoId={repoId}
            onCommentAdded={onCommentAdded}
          />
        ))}
      </div>
    </div>
  );
}



