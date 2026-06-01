---
name: gitnexus
description: GitNexus guidance for semantic code exploration, impact analysis, API impact checks, change detection, and safe graph-aware refactoring. Use when working with GitNexus-backed code intelligence.
license: MIT
---

# GitNexus

Use this skill when you need semantic code graph help for understanding code, tracing bugs, estimating blast radius, reviewing changes, or performing safe refactors.

## Required reading

Read this bundled reference completely before proceeding:

- [gitnexus.md](../../docs/gitnexus.md)

## Rules

1. Follow the GitNexus guidance in the reference file.
2. Prefer `gitnexus_query` and `gitnexus_context` over blind grepping when the repo is indexed.
3. Run `gitnexus_impact` before editing symbols.
4. Run `gitnexus_api_impact` before changing API handlers.
5. Run `gitnexus_detect_changes` before final review or commit.
6. If GitNexus is unavailable, say so explicitly and proceed more cautiously.
