# Shared PR Drafting Policy
Use this workflow to prepare text, not to authorize GitHub writes or changes to history. For a new PR, write a short title that names the change. When refreshing a PR, preserve accurate handwritten content and propose a title change only if the existing title is stale. The caller owns approval. Report only tests and rollout results supported by the evidence.

Follow the pre-description check, body template, and reader check below. Link relevant issues, design records, implementation plans, and companion PRs where they help the reader understand the change. Let GitHub provide stack navigation. When external visual assessment is unavailable, use authoring-model judgment for diagrams, tables, and pseudocode (prose remains valid) and still perform the reader check.

## Pre-description check
Before writing or refreshing the description, compare the full diff with the task context, relevant design artifacts, OpenSpec proposals or specs, and linked issue. Check:
- **Need:** Assess whether the evidence supports the problem, necessity, and scope. Do not present the author's rationale as independent validation.
- **Scope:** Call out changed files or behavior that do not match the stated intent or lack an explanation.
- **Hard-to-reverse contracts:** Check gRPC and other public APIs, program parameters, data models and fields, and database schemas for compatibility, migration, and rollout risks.
- **Go architecture and startup:** Inspect relevant interfaces, implementations, and callers. If no interface changes, assess whether that fits existing patterns; do not require an interface by default. For bootstrap changes, check that dependencies are available in order and do not introduce cycles.
- **Operability:** Identify new failure modes and what an on-call engineer would need at 4 a.m. Check diagnosis and recovery signals, including useful errors, logs, metrics, and traces, bounded metric cardinality, and sensitive log data.

Use these checks to prepare the explanation, not to generate a reviewer checklist. Explain supported constraints and failure behavior in the narrative. Report unresolved blockers separately and ask before proceeding when they require a decision. Do not invent concerns for unaffected areas.

## PR description
Write for a software engineer who does not know this subsystem and has not read the implementation session.

Explain the change rather than summarize the diff. Give the reader enough context to understand:
- the practical problem and why it matters;
- what this PR adds or changes;
- how the main parts work together;
- what the result looks like and who or what consumes it;
- the important design choices and scope boundaries.

Start with normal behavior before the problem or fix. Explain the relevant components, what each does, and any dependency or execution order that makes the problem possible. Introduce subsystem terms and code names with their purpose. Then trace the concrete scenario from trigger through the old behavior to its consequence, and explain why this change is needed. For a feature, explain the missing capability and its effect on the user instead of inventing a failure.

Use enough background that an engineer returning in two months can understand why the change exists without reopening the ticket, companion PRs, or implementation session. Summarize the facts that matter from those sources in the body; links support the explanation but do not replace it. Use short paragraphs and concrete language. Explain each point once. Link to code where it helps the reviewer navigate; do not inventory changed files or symbols.

When a change produces output, show representative output. If it provides multiple formats or interfaces, explain who uses each and when. Use the same scenario across examples so readers can compare them. Keep examples as small as possible without hiding the behavior being explained.

Verify examples and claims against the implementation or tests. Label illustrative examples. Distinguish behavior delivered by this PR from planned integration; do not present a future command or consumer as already available.

Do not include `## What to look for in this PR` or an equivalent reviewer checklist. Explain relevant constraints and failure behavior in the narrative. Surface unresolved decisions explicitly without manufacturing review questions.

## PR body template
For non-trivial changes, use this structure. For trivial changes, omit sections that add no useful information.

```markdown
## Background
Explain the normal behavior, the role of the relevant components, and the dependencies or execution order needed to understand the problem. Use a concrete scenario to show how the existing behavior causes the failure or leaves a capability missing, and why that consequence matters. Keep the explanation self-contained; do not assume the reader knows the subsystem or linked discussions.

## Motivation
Explain what requires the change: an observed failure, a changed requirement, or a missing capability. Connect that trigger to the background with specific names and supported facts. Do not repeat the background; combine these sections for a small change if separating them adds no value.

## Changes
Explain what this PR changes and how the main parts work together from trigger to result. Connect the changed behavior to the problem above. Include important design choices, tradeoffs, guards, and scope boundaries where they matter. Use a short example or visual when it explains the behavior better than prose. Do not add a file inventory or a separate "Not in this PR" block.

## Rollout & safety
Include only material deployment prerequisites, operator checks, rollback or recovery steps, and known limits. Omit this section if none apply.

## Tests
Name the key tests this PR adds or changes. For each test or group, say what behavior it checks and why that check matters, such as the regression it catches. Note a material coverage gap if relevant. Do not paste verification commands, pass counts, or boilerplate about supplied verification.
```

Omit optional subsections and examples when they do not improve understanding. Use a fenced example, `text` pseudocode, or `diff` block to make behavior concrete. Add a `mermaid` diagram when it makes a flow, interaction, or transformation easier to understand. GitHub renders Mermaid natively; follow `mermaid-best-practices`, keep one concept per diagram, and skip diagrams when prose or an example is already clear.

Link code references to the file at the PR head SHA with line anchors. Commit links must use `/pull/<pr>/changes/<full-sha>`, never bare `/commit/<sha>` links.

## Reader check and visual assessment
Apply the two-month reader check: read the body as a software engineer returning in two months who does not know this subsystem and has not read the ticket, design, or earlier PRs. Can you explain the normal behavior, the relevant dependencies, the concrete problem and its consequence, why the change was needed, and how it addresses that problem without opening those sources? If not, add the missing background or causal step rather than shortening the body into a diff summary. Define subsystem terms when they first matter, then use code names and links to help the reviewer navigate. Make clear what this PR delivers and what later work must provide.

Read `explain` and its `references/visual-assessment.md`. Before publishing the body, run the Jev assessment on one coherent passage from the drafted PR explanation. Use a full section if it answers one reviewer question and fits the reference's size limit. Include any definitions or example context needed to understand that passage. Make one call, not a series of per-paragraph or per-line calls. Set the reader question to what a reviewer needs to understand about this change, set the destination to a GitHub PR body, and allow only destination-supported representations.

For follow-up edits to the same draft, reassess only if the reader question, the facts that support the representation, or the set of allowed representations changes. Do not call Jev again for copy edits. If the user specifies a format and the evidence and destination support it, use it without calling Jev.

Follow the reference's bounds, gates, explicit-format override, and unavailable-assessment fallback; prose is a valid result. Place any diagram, table, or pseudocode beside the explanation it supports. Do not use both prose and a visual to tell the same story. Verify each representation against the final diff. Load `mermaid-best-practices` before authoring Mermaid. Do not create HTML files or open a browser.

Before publishing, check: Can a reader explain why this change exists, how it works, and what it produces without reading the diff or implementation session?
