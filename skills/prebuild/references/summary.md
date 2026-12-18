# summary.md

Keep it to about half a screen, and leave out empty sections:

````markdown
### Pre-build: <ISSUE-ID> <title>
_<tier> · <live with <names> | async>_

```mermaid
<corrected task diagram>
```

**Decisions**
- <slide topic>: <what the team settled>

**Done when**
- [ ] <check>

**Risks**
- <risk> (likelihood/impact) — <mitigation, if discussed>

**Open questions**
- <question>
````

- One **Decisions** bullet per slide that settled something, including its
  `choices` picks ("Orders search: Split out"). A choice set nobody picked
  is an open question. Include **Done
  when** and **Risks** only when a slide surfaced them.
- Use plain bullets for every list. The only exception is **Done when**, which
  uses checkboxes because people tick it off. Never use numbered lists.
- Mark anything that came from Granola rather than the board as *(from
  discussion)*.
- Leave out drafts the team never touched (`draft: true`).
- Fold the wrap-up's "Anything missing?" notes (`slides._wrapup`) into the
  section they belong to; an Open one is an open question.
- The diagram is plain Mermaid, because Linear renders it in comments.
