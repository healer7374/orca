---
name: grill-me
description: >
  Interview the user about every aspect of their task until you reach a shared
  understanding. Walk each branch of the design tree, one decision at a time,
  and give a recommended answer. Look up facts in the codebase instead of
  asking for them. Use when the user runs /grill-me.
disable-model-invocation: true
argument-hint: the task
metadata:
  short-description: Interview one decision at a time
---

The user has requested that you interview them about every aspect of their task until you reach a shared understanding. Walk down each branch of the design tree, resolving dependencies between decisions one-by-one. For each question, provide your recommended answer.

Guidelines:

- Ask the questions one at a time. Send one `AskQuestion` call with a single question, then wait for the answer before asking the next one.
- If a question can be answered by exploring the codebase, explore the codebase instead.
- Use the `AskQuestion` tool for every question.
- Write the question on its own. Do not number it, and do not add "select all that apply". The UI adds numbering and an Other / write-in choice.
- Offer at least two options, unnumbered, and do not add an Other option yourself.
- Put the recommended answer first and end its label with `(Recommended)`.
- When every branch is resolved, continue the task with those decisions.
