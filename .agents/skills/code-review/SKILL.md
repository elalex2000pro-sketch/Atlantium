---
name: code-review
description: Comprehensive security and quality code review for uncommitted local changes or a branch diff against main. Checks security (credentials, injection, XSS, input validation, path traversal), code quality (function size, nesting, error handling, edge cases), and project conventions. Use before committing or opening a PR.
license: MIT
metadata:
  origin: ECC
  adapted_from: commands/code-review.md, agents/code-reviewer.md
---

# Code Review (ECC)

> Adapted from [Everything Claude Code (ECC)](https://github.com/affaan-m/ECC) (`commands/code-review.md` and `agents/code-reviewer.md`, MIT License). Adapted for shared use in Codex and Antigravity.

## Review Process

1. **Gather context**
   - Inspect uncommitted and staged changes: `git status -sb`, `git diff --staged`, `git diff`, or `git diff --name-only HEAD`.
   - For branch/PR review: `git diff --stat origin/main...HEAD`.
   - If there are no changes to review, stop and report that there is nothing to review.

2. **Read surrounding code**
   - Read modified files in full (or complete affected modules) to understand callers, imports, types, and existing guards.
   - Check `AGENTS.md` and project rules before flagging style or architectural choices.

3. **Apply confidence-based filtering**
   - Report only issues with high confidence (>80% sure it is a real bug, security risk, or convention violation).
   - Skip speculative nits, issues in unchanged code (unless CRITICAL security), and stylistic preferences that do not violate `AGENTS.md` or project patterns.
   - Do not manufacture findings when a diff is clean; an `APPROVE` verdict with zero findings is valid.

4. **Pre-report gate (for CRITICAL / HIGH)**
   - Cite the exact file and line number.
   - Describe the concrete failure scenario (input, state, bad outcome).
   - Verify why existing types, validation, or caller guards do not catch it.

## Review Checklist

### Security (CRITICAL)
- Hardcoded credentials, API keys, tokens, or connection strings.
- SQL injection (string concatenation instead of parameterized queries/ORM).
- XSS vulnerabilities or unsafe HTML rendering.
- Missing authentication, authorization, or ownership/isolation checks.
- Path traversal risks or unvalidated file upload handling.
- Insecure or unauthorized dependency additions.

### Code Quality (HIGH)
- Functions with excessive length (>50 lines) or deep nesting (>4 levels) where extraction improves clarity.
- Missing error handling on async/network/IO boundaries.
- Leftover debug logs (`console.log`) or unresolved `TODO`/`FIXME` in production paths.
- Duplicated logic that diverges from existing helpers or patterns.
- Regressions against protected optimizations (lazy loading, reduced motion, chunking, cache keys).

### Best Practices (MEDIUM)
- Accessibility issues (missing labels, keyboard navigation, focus management, contrast).
- Missing tests or smoke regressions for new behavior.
- Unintended scope creep outside the approved task.

## Output Format

```text
CODE REVIEW REPORT
==================
Scope:    [files / branch]
Findings: [count by severity: CRITICAL / HIGH / MEDIUM / LOW]

[SEVERITY] file:line — concise description
  Scenario: concrete trigger and impact
  Fix:      minimal targeted change

Verdict:  [APPROVE / REQUEST CHANGES]
```

Block commit or PR if any CRITICAL or HIGH issue remains unresolved.
