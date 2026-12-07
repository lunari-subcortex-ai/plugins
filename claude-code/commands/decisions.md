---
name: decisions
description: Query the SubCortex decision timeline for a topic — shows what was decided, when, and with what confidence across all sessions
---

# SubCortex Decision Timeline

The developer wants to see the decision history for a topic. Query SubCortex for temporally-ordered assertions related to `$ARGUMENTS`.

## What To Do

1. Use the project's SubCortex brain to recall decisions about the specified topic
2. Look for assertions with predicates like `decision`, `session_summary`, `architectural_choice`, `rejected_alternative`
3. Present them chronologically with:
   - Date/timestamp
   - The decision or observation
   - Confidence level
   - Whether it's been superseded by a later decision
   - Session context if available

4. Highlight any unresolved tensions or open questions
5. Note the confidence evolution — did confidence in a decision grow or shrink over time?

Format the output as a clear timeline the developer can scan quickly.
