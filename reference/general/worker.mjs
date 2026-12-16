// One timed cycle of the general agent, and its two ways in: an email from a team member,
// and a task assigned to the agent. Each proves who is asking, hands the request to the
// core, and answers where it was asked.

import { taskText } from "../decide.mjs";
import { PARK_TAG, comment, getAll, noan, setAssignees, setStatus, setTags, tagId } from "../noan.mjs";
import { openAgent } from "./core.mjs";
import { senderVerdict } from "./sender.mjs";

const at = (c) => Date.parse(c.createdAt) || 0;
const didLines = (did) => (did.length ? `\n\nWhat I did:\n${did.map((d) => `- ${d}`).join("\n")}` : "");

// connect(spec) returns { mail, notForMe }. mail is { address, intake, received, reply } or
// null for no email. notForMe(email, reason) gets each email that isn't from a verified
// team member, which is where another agent, such as customer support, takes it.
export async function runCycle({ env = process.env, connect = () => ({}), log = console.log, ...core } = {}) {
  const agent = await openAgent({ env, log, ...core });
  if (agent.status !== "ready") return agent;
  const { me, spec, tag, owner, people, visibility, dryRun } = agent;
  const { mail = null, notForMe = () => {} } = connect(spec);
  const verify = (email) => senderVerdict(email, people, env.MAIL_RECEIVING_SERVER ? { server: env.MAIL_RECEIVING_SERVER } : {});

  async function park(task, person, text) {
    await setTags(task.id, [...task.tags.map((x) => x.id), await tagId(PARK_TAG)]);
    await setAssignees(task.id, [person.id]);
    await setStatus(task.id, null);
    await comment(task.id, text);
  }
  async function close(task, text) {
    if (task.tags.some((x) => x.name === PARK_TAG)) await setTags(task.id, task.tags.filter((x) => x.name !== PARK_TAG).map((x) => x.id));
    if (text) await comment(task.id, text);
    await noan("PATCH", `/tasks/${task.id}`, { completed: true, status: "done" });
  }

  // NOAN says who wrote each comment, and who made the task when the API carries it.
  function requesterOf(task) {
    const made = people.find((m) => m.id === (task.creator?.id ?? task.createdBy?.id));
    if (made) return made;
    const spoke = task.comments.findLast((c) => people.some((m) => m.id === c.creator?.id));
    return spoke ? people.find((m) => m.id === spoke.creator.id) : null;
  }

  async function work(task) {
    const text = taskText(task, { agentId: me.id });
    const emailId = task.externalId?.startsWith("resend:") ? task.externalId.slice("resend:".length) : null;

    if (emailId) {
      if (!mail) throw new Error("This task came from an email, and I have no email set up");
      const verdict = verify(await mail.received(emailId));
      if (!verdict.ok) {
        if (!dryRun) await park(task, owner, `This task points at an email I can't take as a team member's (${verdict.reason}), so I haven't acted on it.`);
        return "not for me";
      }
      const result = await agent.handle({ person: verdict.member, audience: "requester", text, session: task.id, channel: "in an email reply to them, on their thread" });
      if (dryRun) return `dry run: ${result.status}`;
      await mail.reply({ text: result.answer }, { idempotencyKey: `${task.id}:reply`, task });
      await close(task, `Replied to ${verdict.member.email} by email.${didLines(result.did)}`);
      return result.status;
    }

    const requester = requesterOf(task);
    const own = visibility.board === "requester" && requester;
    const result = await agent.handle({
      person: own ? requester : null, audience: own ? "requester" : "everyone", text, session: task.id,
      channel: "as a comment on their task, which the whole team can read",
    });
    if (dryRun) return `dry run: ${result.status}`;
    if (result.status === "answered") await close(task, `${result.answer}${didLines(result.did)}`);
    else await park(task, requester ?? owner, `${result.answer}${didLines(result.did)}\n\nReply in a comment, then assign this task back to me.`);
    return result.status;
  }

  return agent.guarded(async (check) => {
    check("intake");
    if (dryRun) log("Dry run: no intake");
    else if (mail) {
      await mail.intake({
        tag, agentId: me.id, log,
        accept: async (email) => {
          const verdict = verify(email);
          if (!verdict.ok) await notForMe(email, verdict.reason);
          return verdict.ok;
        },
      });
    }

    check("tasks");
    const others = spec.custom?.other_agent_tags ?? [];
    const tasks = (await getAll("/tasks?completed=false"))
      .map((t) => ({ ...t, tags: t.tags ?? [], comments: [...(t.comments ?? [])].sort((a, b) => at(a) - at(b)) }))
      .filter((t) => t.assignees?.some((a) => a.id === me.id) && !t.tags.some((x) => others.includes(x.name)))
      // A task waiting on a person comes back once they have answered and assigned it back.
      .filter((t) => !t.tags.some((x) => x.name === PARK_TAG) || (t.comments.length && t.comments.at(-1).creator?.id !== me.id));
    const batch = tasks.slice(0, spec.limits?.tasks_per_cycle ?? 5);
    log(`${batch.length} of ${tasks.length} task(s) to work`);

    const outcomes = [];
    for (const task of batch) {
      // My comment is the last word on an open task when a run stopped before closing it.
      if (task.comments.at(-1)?.creator?.id === me.id) {
        if (!dryRun) await close(task);
        outcomes.push({ task: task.title, outcome: "closed" });
        continue;
      }
      try {
        outcomes.push({ task: task.title, outcome: await work(task) });
      } catch (err) {
        log(`${task.title}: ${err.message}`);
        if (!dryRun) await park(task, owner, `I couldn't finish this, so it comes to you: ${err.message}`);
        outcomes.push({ task: task.title, outcome: "failed", error: err.message });
      }
    }
    return { status: "ready", outcomes };
  });
}
