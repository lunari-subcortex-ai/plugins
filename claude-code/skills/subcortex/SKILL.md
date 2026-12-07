---
name: subcortex
description: Cognitive infrastructure awareness — understanding how SubCortex assertions, enforcement, and cross-session memory work in this project
---

# SubCortex Cognitive Infrastructure

This project is powered by SubCortex, a cognitive infrastructure engine that gives you persistent memory, architectural enforcement, and cross-session decision tracking.

## What You Should Know

### Assertions Are Your Knowledge Base
Everything SubCortex knows is stored as **assertions** — immutable, confidence-scored claims with temporal bounds and provenance. When you see `<subcortex-assertions>` in your context, these are facts loaded from the project's brain.

### Enforcement Is Mandatory
Assertions with **confidence 1.0** are enforcement-level constraints. If you attempt a tool call that violates an enforcement assertion, it will be **automatically blocked** and you'll receive feedback about why. Adjust your approach — you cannot bypass enforcement assertions.

### Your Decisions Are Tracked
Significant decisions you make during this session (architectural choices, rejected alternatives, patterns applied) are automatically extracted and stored in SubCortex at the end of each turn. This enables the developer to ask about decision history across sessions.

### Assertion Tiers
- **Enforcement** (confidence 1.0): Hard gates. Violations block tool calls.
- **Guidance** (confidence 0.7-0.99): Strong recommendations. Follow unless you have explicit reason not to.
- **Context** (confidence < 0.7): Background knowledge. Informational.

### When You're Blocked
If a PreToolUse hook blocks your action, you'll see a `[SubCortex Enforcement]` message explaining:
- Which assertion was violated
- What the constraint requires
- How to adjust your approach

Read this feedback carefully and modify your approach to comply.
