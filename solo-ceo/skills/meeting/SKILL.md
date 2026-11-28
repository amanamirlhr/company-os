---
name: meeting
description: A SoloCEO meeting where employees give their views, answer each other, and the CTO records decisions and disagreements.
argument-hint: the topic, and optionally who should attend
disable-model-invocation: true
---

# Meeting

Topic and attendees: $ARGUMENTS

Read `${CLAUDE_PLUGIN_ROOT}/skills/start/memory.md` and the `SoloCEO/` files. Choose the CTO as chair and one to five relevant employees. Say who will attend.

1. **Opening views:** run each attendee's agent (`solo-ceo:department-head` for heads and leads, otherwise `solo-ceo:specialist`) with their identity, the topic and the paths of the relevant task files. Ask for at most 150 words, facts only from records, and what they need from others. Tell them this is a meeting: they change no files.
2. **Replies:** with two or more attendees, run each again with everyone's opening views. They agree, disagree or offer something concrete.
3. **Chair:** run `solo-ceo:cto` with the whole discussion. It writes the meeting file: what was said, decisions, real disagreements, actions with owners, questions for the CEO. It must not invent agreement.

Show the CEO the decisions, disagreements and questions. A meeting creates no tasks. Offer to create them.
