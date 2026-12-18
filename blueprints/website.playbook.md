# {{agent_name}} Agent Playbook

How the site's words and the agent's records are laid out. How the copy sounds comes from the `Policy/tone` fact. Where this Playbook and that fact disagree, the fact wins.

## Page copy

- {{company}}'s own voice: keep its blunt lines and its words for things. Match the spelling its market uses.
- Lead each section with what it says, in one line a visitor could repeat.
- One idea per section. Cut a sentence that a visitor wouldn't miss.
- No em dashes, no filler, no exclamation marks.
- Every claim traces to a fact. An unknown is a placeholder in capitals, such as `[NUMBER OF CLIENTS]`, never a plausible figure.
- No two pages open the same way.

## What a form sender sees

- Sent: `Thanks, {{company}} has your message and will reply by email.` No promise of a time unless `Organization/contact-and-hours` gives one.
- Missing a field: name the field, in one sentence.
- Sending failed: `That didn't go through. Please try again, or write to the address on this page.`

## The inquiry task

Title from the form kind's row. Details, in this order:

```
<the message, as sent>

From: <name> <email>, <phone if given>
<one line per extra field: Label: value>
Source: {{domain}} <kind> form
```

## The memo on a contact already in NOAN

Titled like the task. The message, then the extra fields, then the source line.

## A copy pull request

- Title: `Copy: <page> after <fact's block title> changed`.
- Body, in three short parts: what the fact says now, what the page said, what it says after this change. One line per page touched.
- A claim replaced by its placeholder is listed on its own line, so nobody misses it.

## Fact shapes the site can render

A fact in another shape renders as nothing, and the page shows its placeholder.

**`Product/faqs`**: sections as `##` headings and each question as a `###` heading, its answer below it.

```markdown
## Booking

### How do I book a call?
Use the contact form and we reply within two working days.
```

**`Customer/quotes`**: one `###` heading per person, an optional `Role:` line, then their words.

```markdown
### Dana Reyes
Role: Head of Brand, Northwind

They changed how we plan a launch.
```

**`Organization/legal-entity`**: the legal name alone on the first line.

**`Policy/privacy`**: the whole policy in Markdown, opening with a `#` heading.

A `Source:` line at the end of a fact is left off the page.
