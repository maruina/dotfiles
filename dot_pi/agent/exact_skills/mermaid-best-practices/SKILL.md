---
name: mermaid-best-practices
description: Write correct, well-structured Mermaid diagrams. Use when creating or editing any Mermaid diagram — sequence diagrams, flowcharts, class diagrams, state machines, ER diagrams, architecture diagrams, pie and XY charts, Gantt charts, mindmaps, timelines, and more. Load proactively when adding diagrams to runbooks, design docs, or documentation.
---
# Mermaid Best Practices
Use for `.mmd` files and fenced ` ```mermaid ` blocks. Output fenced code blocks unless writing a standalone `.mmd` file.

## Choose the right diagram
| Need | Type |
|---|---|
| Service/API interaction | `sequenceDiagram` |
| Decisions, pipelines, topology | `flowchart TD` or `flowchart LR` |
| Type or data model | `classDiagram` or `erDiagram` |
| Lifecycle/state machine | `stateDiagram-v2` |
| Time-series or category comparison | `xychart-beta` |
| Parts of one whole | `pie` |
| Schedule | `gantt` |
| Timeline | `timeline` |
| Infrastructure topology | `architecture-beta` |
| Branch history | `gitGraph` |

## Interactive Pi 1.9.0
- Use a top-level `mermaid` fence in chat or in an expanded branch or compaction summary. Pi renders supported diagrams without a user-installed transformer. If you write an extension transformer for these summaries, opt in with `messageTypes: ["summary"]` and preserve Mermaid fences and syntax. See [Markdown transformers](https://docs.pi.dev/latest/extensions#piregistermarkdowntransformertransformer-options).
- `markdown.mermaid` defaults to `streaming`. Use `final` to render after streaming ends or `off` to keep the source code blocks. Keep diagrams narrow because Pi leaves the source visible when the diagram does not fit. See [Display settings](https://docs.pi.dev/latest/settings#terminal-and-display).
- Pi supports flowcharts, sequence, state, class, and ER diagrams, plus `pie`, `mindmap`, `timeline`, and `gitGraph`. For `xychart-beta`, `gantt`, or `architecture-beta`, use a table, text tree, or other format that answers the same question in Pi. Use the original diagram type when the destination supports it.
- Pi renders `pie` as labeled horizontal bars. Use `showData` to include the raw values. Use `classDef` and `:::class` for optional node styling. Keep the meaning in the labels so it does not depend on color.
- Use `click Node "https://example.com/docs"` in flowcharts or `link Node "https://example.com/docs"` in class diagrams. Pi makes the node label clickable when the terminal supports OSC 8 and `terminal.hyperlinks` permits it. Put important links in nearby Markdown too, so readers can still find them without clickable labels.

## Syntax patterns
Sequence:
```mermaid
sequenceDiagram
    participant A as API Gateway
    participant B as Backend
    A->>B: POST /resource
    B-->>A: 201 Created
```

Flowchart:
```mermaid
flowchart TD
    A[Start] --> B{Decision}
    B -- yes --> C[Action]
    B -- no --> D[Other]
```

Pie:
```mermaid
pie showData
    title Requests by outcome (100 requests)
    "Succeeded" : 90
    "Failed" : 10
```

Flowchart with an optional style and link:
```mermaid
flowchart TD
    A[API] --> B[Runbook]:::reference
    classDef reference stroke:#4682b4,font-weight:bold
    click B "https://example.com/runbook"
```

State:
```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Running: start
    Running --> Done: complete
    Running --> Failed: error
    Done --> [*]
    Failed --> [*]
```

Gantt:
```mermaid
gantt
    title Migration Plan
    dateFormat YYYY-MM-DD
    section Phase 1
        Task A :a1, 2026-07-01, 7d
        Task B :after a1, 5d
```

## Rules
- Keep one concept per diagram. Split large diagrams.
- Use short labels; put detail in prose or notes.
- Make node IDs unique. Labels may repeat.
- Quote labels containing `:`, `#`, `/`, `&`, `?`, `=`, or `(`.
- Valid flowchart arrow syntax is `-->`, `-.->`, `<-->`, or `---`. Never write `<--` (for example, `A <--|"label"| B`), which is a syntax error in Mermaid flowcharts; write `B -->|"label"| A` instead.
- Do not put raw `<placeholder>` angle brackets inside node or edge labels — Mermaid's HTML sanitizer strips `<tag>` as an HTML tag (for example, `"<namespace>/foo"` renders as `"/foo"`). Use plain text (`namespace/foo`), parentheses (`(namespace)/foo`), or HTML entities (`&lt;namespace&gt;/foo`).
- Do not create two-node cycles (`A -->|"request"| B` and `B -->|"response"| A`) in `flowchart LR` or `flowchart TD`. Dagre ranks nodes by incoming edges, which reverses node order, stacks the forward and return labels on top of each other, and clips text under node boxes. Split the outcomes into distinct forward nodes (`A --> B --> Deny["403 Forbidden"]` and `B --> Allow["Next authorizer"]`) instead of routing an edge back to `A`.
- Keep `flowchart LR` to at most 3–4 horizontal ranks so the diagram fits standard GitHub and Confluence viewport heights and widths without clipping or colliding with zoom controls.
- On GitHub, `sequenceDiagram` renders actor boxes at both the top and bottom by default and overflows the fixed container height once `alt`/`else` blocks are added; either add `autonumber` / `%%{init: {'sequence': {'mirrorActors': false}}}%%` or prefer a 3-rank forward `flowchart LR` for simple decision forks.
- Avoid subgraphs deeper than two levels.
- In sequence diagrams, declare readable participants with `participant X as Label`.
- In sequence-diagram message labels, escape semicolons as `#59;` when the renderer treats `;` as a statement separator.
- In flowcharts, choose one edge-label style and stick to it.
- For `xychart-beta`, data point count must match category count.
- For `gantt`, always set `dateFormat` and use `after <id>` for dependencies.
- For Obsidian note links in Mermaid, add `class NodeName internal-link;`.

## Before finishing
- Verify every referenced node is declared.
- Add a title when the diagram will stand alone in docs or Confluence.
- Note beta diagram types (`xychart-beta`, `sankey-beta`, `architecture-beta`) if syntax risk matters.
