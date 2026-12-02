---
name: codebase-research
description: "Use before proposing or implementing fixes, designs, plans, reviews, or edits in an unfamiliar codebase area, even when the user asks to jump straight to a fix. Especially use when a bug fix may have missed use cases, behavior depends on callers/usages, or correctness requires finding similar paths."
---
# Codebase Research
Understand how the current system works before proposing changes, designs, plans, or review findings in an unfamiliar area—or for small fixes that touch shared defaults, builders, serializers, validators, permissions, auth, storage, networking, or generated fixtures.

## Method
1. **Locate and trace.** Find entry points, core implementation, tests, config, and callers. Use `rg` for broad discovery and LSP (`lsp_go_to_definition`, `lsp_find_references`, `lsp_context`) for semantic relationships in Go, TypeScript, JavaScript, YAML, Helm, and Terraform. Do not rely on grep alone for semantic claims.
2. **Read in bounded sections.** If a tool response is truncated, retrieve the missing sections before drawing conclusions. Prioritize live code over historical docs, tickets, or prior plans.
3. **Check existing patterns.** Look for nearby features, shared helpers, test conventions, error handling, and alternate entry points or overrides that a change could affect.
4. **Separate facts from assumptions.** Cite exact file and line references for important claims. State what is confirmed, what is assumed, and what sources were unavailable. Stop and ask if a high-impact assumption cannot be validated from available evidence.

For code review, understand what the code does, where it fits, and what existing tests cover before judging correctness, security, performance, or maintainability.
