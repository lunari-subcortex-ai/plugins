---
name: enforce
description: Add an enforcement assertion to SubCortex — a mandatory constraint that will block tool calls when violated
---

# Add SubCortex Enforcement Rule

The developer wants to add a new enforcement-level assertion. The rule they want to enforce is: `$ARGUMENTS`

## What To Do

1. Parse the developer's rule into a structured assertion:
   - **Subject**: Determine the scope — is this project-wide (`project:{id}`), file-specific (`file:{path}`), or intent-specific (`intent:{category}`)?
   - **Predicate**: Classify the rule type — `banned_pattern`, `required_pattern`, `requires_propagation`, `file_constraint`, or a custom predicate
   - **Value**: The rule content. For pattern-based rules, structure as JSON with `pattern` (regex), `filePattern` (file scope regex), and `description` fields
   - **Confidence**: Always 1.0 for enforcement rules

2. Explain the assertion you'll create and what it will enforce
3. Confirm with the developer before creating
4. Once confirmed, the rule will be active in the next session (enforcement assertions are loaded at SessionStart)

## Examples

"All API routes must use withAuth()" →
```
Subject: intent:api
Predicate: required_pattern
Value: {"pattern": "withAuth\\(", "filePattern": "app/api/.*route\\.ts", "description": "All API routes must call withAuth()"}
Confidence: 1.0
```

"Never use any casts" →
```
Subject: project:{id}
Predicate: banned_pattern
Value: {"pattern": "as any", "description": "No 'as any' type casts allowed"}
Confidence: 1.0
```
