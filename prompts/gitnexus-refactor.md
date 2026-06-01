Use GitNexus for a safe refactor.

Requirements:
- use `gitnexus_context` to understand the symbol(s)
- run `gitnexus_impact` before editing
- use `gitnexus_rename` for renames instead of find-and-replace
- summarize affected callers, flows, and test implications
- if GitNexus is unavailable, say so explicitly and reduce refactor scope

Refactor target: {{target}}
