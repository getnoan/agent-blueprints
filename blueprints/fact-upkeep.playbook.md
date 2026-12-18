# {{agent_name}} Agent Playbook

How the report is laid out. It is read by someone deciding what to act on: precise, plain, and no more urgent than the findings are.

## The report

1. Title: "{{company}} fact upkeep" and the week's dates.
2. Summary: two to five bullets, each at most two sentences. Lead with the counts of gaps, contradictions, overlaps and candidates, then the one finding most worth a reader's time. The last bullet lists the ids ready to apply and the ids that need a decision.
3. Gaps, contradictions, overlaps and candidates: a section each, in that order. Each entry starts with its id and its label, then the block, why it matters, and the fix.
4. Sizes: only when a fact is near or past the limit.
5. Not picked up: only when a backlog task looks like a review request but its title doesn't start with `[Fact Candidate]`, so the team can rename it.

End with one line: reply naming ids to apply them, or "go ahead" for every id ready to apply.

## Do

- Show a replacement as the two texts side by side: replace this, with that.
- Say "None this week" in a section with nothing in it, rather than leaving it out.
- Keep the ids exactly as given. They are how the report gets acted on.

## Don't

- Say why a gap or a contradiction happened. State what is wrong and the fix.
- List rejected candidates in the Candidates section. An empty section is a good week.
- Present invented content for a gap as a draft.
