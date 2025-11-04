"""Code analysis service using Google Gemini API."""

from __future__ import annotations

import os

import httpx


def _get_default_prompt() -> str:
    """Get default analysis prompt when no custom rubric is provided."""
    return """Analyze the candidate's code submission focusing on:
- Feature completion based on the assessment instructions
- Code quality, structure, and architecture
- Error handling and edge cases
- Testing (if applicable)
- Best practices and code style
- Overall assessment with scoring breakdown"""


async def analyze_code_with_gemini(
    prompt: str | None,
    diff: str,
    repo_files: dict[str, str],
    instructions: str | None = None,
) -> str:
    """Analyze code using Google Gemini API.
    
    Args:
        prompt: The user-defined rubric/prompt for analysis (None for default)
        diff: The unified diff showing changes
        repo_files: Dict mapping file paths to their content
        instructions: The assessment instructions for context
        
    Returns:
        The analysis result as a structured markdown string
        
    Raises:
        ValueError: If GEMINI_API_KEY is not set
        RuntimeError: If Gemini API call fails
    """
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise ValueError(
            "GEMINI_API_KEY environment variable is not set. "
            "Please add GEMINI_API_KEY to your .env file. "
            "Get your key from https://aistudio.google.com/app/apikey"
        )
    
    models_to_try = ["gemini-2.0-flash-exp", "gemini-pro", "gemini-1.5-flash-latest", "gemini-1.0-pro"]
    
    analysis_prompt = prompt if prompt else _get_default_prompt()
    
    repo_files_text = "\n\n".join(
        f"File: {path}\n{content}"
        for path, content in list(repo_files.items())[:20]
    )
    
    instructions_section = ""
    if instructions:
        instructions_section = f"""
ASSESSMENT INSTRUCTIONS:
{instructions}
"""
    
    full_prompt = f"""You are a code reviewer analyzing a candidate's code submission.

{instructions_section}
CUSTOM RUBRIC/PROMPT:
{analysis_prompt}

CODE DIFF (Changes from seed repository):
```
{diff}
```

FULL REPOSITORY FILES (for context):
```
{repo_files_text}
```

Please provide a comprehensive code analysis in the following structured format:

## Executive Summary
[2-3 sentence overview of the submission]

## Scoring Breakdown

SCORES_START
Optimal Solution: [earned] / [total] (e.g., 0.00 / 5.00)
Correct Answer: [earned] / [total] (e.g., 3.00 / 3.00)
Code Quality: [earned] / [total] (e.g., 2.00 / 2.00)
Code Runs: [earned] / [total] (e.g., 1.00 / 1.00)
Passes Tests: [earned] / [total] (e.g., 0.00 / 2.00)
TOTAL: [earned] / [total] (e.g., 6.00 / 13.00)
SCORES_END

## Code Quality Assessment
- **Architecture/Structure**: [Assessment]
- **Error Handling**: [Assessment]
- **Testing**: [Assessment if applicable]
- **Best Practices**: [Assessment]
- **Specific Issues**: [List any issues found]

## Feature Completion
- Complete: [Features that are fully implemented]
- Partial: [Features that are partially implemented]
- Missing: [Features that are missing or not implemented]

## Recommendations
- **Strengths**: [What to mention in follow-up]
- **Discussion Points**: [Areas to discuss in interview]
- **Concerns**: [Red flags if any]

Format your response using the exact structure above with clear markdown headers. The scoring breakdown must be included between SCORES_START and SCORES_END markers."""

    last_error = None
    for model in models_to_try:
        try:
            async with httpx.AsyncClient(timeout=120.0) as client:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
                
                response = await client.post(
                    url,
                    params={"key": api_key},
                    headers={"Content-Type": "application/json"},
                    json={
                        "contents": [
                            {
                                "parts": [
                                    {
                                        "text": f"""You are an expert code reviewer providing detailed, constructive feedback on code submissions.

{full_prompt}"""
                                    }
                                ]
                            }
                        ],
                        "generationConfig": {
                            "temperature": 0.3,
                            "maxOutputTokens": 8192,
                        },
                    },
                )
                
                if response.status_code == 200:
                    result = response.json()
                    candidates = result.get("candidates", [])
                    if candidates and len(candidates) > 0:
                        content = candidates[0].get("content", {})
                        parts = content.get("parts", [])
                        if parts and len(parts) > 0:
                            return parts[0].get("text", "")
                    raise RuntimeError("No response from Gemini API")
                elif response.status_code == 404:
                    try:
                        url_v1 = f"https://generativelanguage.googleapis.com/v1/models/{model}:generateContent"
                        response_v1 = await client.post(
                            url_v1,
                            params={"key": api_key},
                            headers={"Content-Type": "application/json"},
                            json={
                                "contents": [
                                    {
                                        "parts": [
                                            {
                                                "text": f"""You are an expert code reviewer providing detailed, constructive feedback on code submissions.

{full_prompt}"""
                                            }
                                        ]
                                    }
                                ],
                                "generationConfig": {
                                    "temperature": 0.3,
                                    "maxOutputTokens": 8192,
                                },
                            },
                        )
                        if response_v1.status_code == 200:
                            result = response_v1.json()
                            candidates = result.get("candidates", [])
                            if candidates and len(candidates) > 0:
                                content = candidates[0].get("content", {})
                                parts = content.get("parts", [])
                                if parts and len(parts) > 0:
                                    return parts[0].get("text", "")
                    except Exception:
                        pass
                    error_data = (
                        response.json()
                        if response.headers.get("content-type", "").startswith("application/json")
                        else {}
                    )
                    last_error = error_data.get("error", {}).get("message", f"Model {model} not found")
                    continue
                elif response.status_code == 429:
                    error_data = (
                        response.json()
                        if response.headers.get("content-type", "").startswith("application/json")
                        else {}
                    )
                    error_msg = error_data.get("error", {}).get("message", "Rate limit exceeded")
                    last_error = error_msg
                    continue
                else:
                    error_text = response.text
                    raise RuntimeError(f"Gemini API error: {response.status_code} - {error_text}")
        except RuntimeError as e:
            if "404" not in str(e) and "429" not in str(e):
                raise
            last_error = str(e)
            continue
    
    raise RuntimeError(
        f"None of the Gemini models are available ({', '.join(models_to_try)}). "
        f"Last error: {last_error}. "
        f"Please check your GEMINI_API_KEY and ensure you have access to the API. "
        f"Get your key from https://aistudio.google.com/app/apikey"
    )
