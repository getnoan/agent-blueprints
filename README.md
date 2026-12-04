# Agent blueprints

The reference repo for agents built on [NOAN](https://www.getnoan.com). Ask your coding agent
to build an agent; it reads the blueprint from NOAN over MCP (`get_blueprint`), works through
the facts the agent needs with you, and starts your agent's own private repo from this one.

- `reference/`: the worker. Each run it reads the agent's Config and Playbook facts, works its
  tasks on the NOAN board, decides with the model and acts in code, and hands off to a person
  when the facts don't answer.
- `blueprints/`: the blueprints, their templates, the spec schema and rules, the validator, and
  `readiness()`, which says whether your facts are ready for an agent.

Start with `reference/README.md`. Run the tests with
`for t in agents/test-*.mjs; do node "$t" || break; done`.

Exported one-way from a private upstream repo; see scripts/check-provenance.mjs.
