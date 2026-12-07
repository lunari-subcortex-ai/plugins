---
name: brain
description: Show the current state of the SubCortex project brain — all active assertions grouped by tier and topic
---

# SubCortex Brain Status

The developer wants to see what SubCortex currently knows about this project.

## What To Do

1. Review the SubCortex assertions that were injected into your context at session start
2. Group them by tier:
   - **Enforcement** (confidence 1.0) — List all hard constraints
   - **Guidance** (confidence 0.7-0.99) — List architectural recommendations
   - **Context** (confidence < 0.7) — List background knowledge

3. For each assertion, show:
   - Subject and predicate
   - The value/rule
   - Confidence score
   - Whether it's an active constraint or informational

4. If there are no assertions loaded, say that the brain this session carries holds no rules or knowledge for this project yet. If this session carries no brain, offer `/subcortex:subcortex-use <brain>`.

Present this as a clear dashboard the developer can use to understand what the cognitive layer currently holds.
