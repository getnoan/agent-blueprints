import { runCycle } from "./worker.mjs";

const r = await runCycle();
if (r.status === "failed" || r.status === "stopped") process.exit(1);
