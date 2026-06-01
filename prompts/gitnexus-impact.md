Use GitNexus to assess blast radius before making a change.

Requirements:
- run `gitnexus_impact` on the target symbol
- if this is an API handler, also run `gitnexus_api_impact`
- report direct callers, affected flows, and risk level
- warn clearly if risk is HIGH or CRITICAL
- if GitNexus is unavailable, say so explicitly and perform careful manual dependency inspection

Target: {{target}}
