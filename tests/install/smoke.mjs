/**
 * Drives an installed starter over HTTP, through its real route, the way its screens do.
 *
 *   node tests/install/smoke.mjs <app url>            # the full round trip
 *   node tests/install/smoke.mjs <app url> --locked   # a production build with no sign-in yet refuses everyone
 *
 * Environment: CRON_SECRET; AGENT_COOKIE and CUSTOMER_COOKIE when the app has real sign-in
 * (none under `next dev`, where the starter's development identities sign everyone in).
 */

import assert from "node:assert/strict";

const [base = "http://localhost:3000", mode] = process.argv.slice(2);
const api = `${base.replace(/\/+$/, "")}/api/support`;
const agentCookie = process.env.AGENT_COOKIE ?? "";
const customerCookie = process.env.CUSTOMER_COOKIE ?? "";
const viewerCookie = process.env.VIEWER_COOKIE ?? "";

async function call(path, body, cookie, headers = { "x-tendkit": "1" }) {
  const form = body instanceof FormData;
  const response = await fetch(`${api}/${path}`, {
    method: "POST",
    headers: { ...headers, ...(cookie ? { cookie } : {}), ...(form ? {} : { "content-type": "application/json" }) },
    body: form ? body : JSON.stringify(body ?? {}),
  });
  const data = await response.json().catch(() => null);
  return { status: response.status, data };
}

async function ok(path, body, cookie) {
  const { status, data } = await call(path, body, cookie);
  assert.equal(status, 200, `${path} answered ${status}: ${JSON.stringify(data)}`);
  return data;
}

const steps = [];
async function step(name, run) {
  const started = Date.now();
  await run();
  steps.push(name);
  console.log(`ok  ${name} (${Date.now() - started} ms)`);
}

if (mode === "--locked") {
  await step("the inbox refuses everyone until sign-in is connected", async () => {
    assert.equal((await call("agent/session", {})).status, 401);
    assert.equal((await call("agent/listTickets", { page: 1, pageSize: 50 })).status, 401);
  });
  await step("so does the portal", async () => {
    assert.equal((await call("portal/list", {})).status, 401);
    assert.equal((await call("portal/create", { subject: "Hello", text: "Anyone there?" })).status, 401);
  });
  process.exit(0);
}

const subject = `Invoice for March is missing ${Date.now()}`;
const file = new TextEncoder().encode("Order 1042, USD 129.00\n");
let ticketId, attachmentId, agentId;

await step("calls without the x-tendkit header are refused", async () => {
  assert.equal((await call("agent/listTickets", { page: 1, pageSize: 50 }, agentCookie, {})).status, 403);
  assert.equal((await call("portal/list", {}, customerCookie, {})).status, 403);
});

// With real sign-in only: under `next dev` everyone is the development agent.
const signedIn = Boolean(customerCookie && viewerCookie);

if (signedIn) {
  await step("someone signed in who isn't on the team is refused", async () => {
    assert.equal((await call("agent/session", {}, customerCookie)).status, 403);
  });
}

await step("the customer opens a request in the portal", async () => {
  ({ id: ticketId } = await ok("portal/create", { subject, text: "I can't find the invoice for my March order." }, customerCookie));
  const list = await ok("portal/list", {}, customerCookie);
  assert.ok(list.items.some((item) => item.id === ticketId));
});

await step("the agent sees it in the inbox", async () => {
  const session = await ok("agent/session", {}, agentCookie);
  agentId = session.id;
  assert.equal(session.role, "admin");
  assert.ok(session.permissions.includes("audit"));
  const list = await ok("agent/listTickets", { status: "open", page: 1, pageSize: 50 }, agentCookie);
  const ticket = list.items.find((item) => item.id === ticketId);
  assert.ok(ticket, "the request is in the inbox");
  assert.equal(ticket.subject, subject);
});

await step("the agent uploads a file", async () => {
  const form = new FormData();
  form.append("ticketId", ticketId);
  form.append("file", new Blob([file], { type: "text/plain" }), "invoice-1042.txt");
  ({ id: attachmentId } = await ok("agent/upload", form, agentCookie));
});

await step("the agent assigns the ticket and replies with the file", async () => {
  await ok("agent/assign", { ticketId, assigneeId: agentId }, agentCookie);
  const reply = await ok("agent/reply", { ticketId, text: "Here it is, attached.", attachmentIds: [attachmentId], status: "waiting" }, agentCookie);
  assert.notEqual(reply.deliveryStatus, "failed");
  const detail = await ok("agent/getTicket", { id: ticketId }, agentCookie);
  assert.equal(detail.ticket.status, "waiting");
  assert.equal(detail.ticket.assigneeId, agentId);
});

if (signedIn) await step("a viewer reads the ticket and writes a note, and can't reply or see the audit log", async () => {
  const session = await ok("agent/session", {}, viewerCookie);
  assert.equal(session.role, "viewer");
  assert.deepEqual(session.permissions, ["note", "upload"]);
  await ok("agent/getTicket", { id: ticketId }, viewerCookie);
  await ok("agent/addNote", { ticketId, text: "The invoice is in the March batch.", attachmentIds: [] }, viewerCookie);
  const reply = await call("agent/reply", { ticketId, text: "Hello", attachmentIds: [], status: "waiting" }, viewerCookie);
  assert.equal(reply.status, 403);
  assert.match(reply.data.error.message, /Viewers can't reply/);
  assert.equal((await call("agent/listAudit", {}, viewerCookie)).status, 403);
});

await step("the admin reads the audit log and exports it", async () => {
  const { items } = await ok("agent/listAudit", { limit: 200 }, agentCookie);
  const actions = items.map((entry) => entry.action);
  const expected = ["ticket.replied", "ticket.assigned", "file.uploaded", "ticket.viewed", ...(signedIn ? ["ticket.noted", "access.denied", "access.refused"] : [])];
  for (const action of expected) {
    assert.ok(actions.includes(action), `the log has ${action}`);
  }
  assert.ok(items.every((entry) => !JSON.stringify(entry.data).includes("Here it is")), "no message text in the log");
  const file = await ok("agent/exportAudit", { target: ticketId }, agentCookie);
  assert.match(file.csv, /^at,actor,agent_id/);
  assert.ok(file.csv.includes("ticket.replied"));
});

await step("the customer sees the reply and downloads the file", async () => {
  const request = await ok("portal/get", { id: ticketId }, customerCookie);
  const reply = request.messages.find((m) => m.kind === "outbound");
  assert.equal(reply?.text, "Here it is, attached.");
  assert.equal(reply.attachments[0]?.id, attachmentId);
  const { url } = await ok("portal/attachmentUrl", { id: attachmentId }, customerCookie);
  const download = await fetch(new URL(url, base));
  assert.equal(download.status, 200);
  assert.match(download.headers.get("content-disposition") ?? "", /^attachment/);
  assert.deepEqual(new Uint8Array(await download.arrayBuffer()), file);
});

await step("a changed download link is refused", async () => {
  const { url } = await ok("agent/attachmentUrl", { id: attachmentId }, agentCookie);
  const tampered = new URL(url, base);
  tampered.searchParams.set("filename", "other.txt");
  assert.equal((await fetch(tampered)).status, 404);
});

await step("the customer replies with a file and the ticket reopens", async () => {
  const form = new FormData();
  form.append("file", new Blob([file], { type: "text/plain" }), "signed-1042.txt");
  const signed = await ok("portal/upload", form, customerCookie);
  await ok("portal/reply", { ticketId, text: "Got it, thank you. Here is my signed copy.", attachmentIds: [signed.id] }, customerCookie);
  const detail = await ok("agent/getTicket", { id: ticketId }, agentCookie);
  assert.equal(detail.ticket.status, "open");
  const last = detail.timeline.filter((entry) => entry.type === "message").at(-1).message;
  assert.deepEqual(last.attachments.map((each) => each.filename), ["signed-1042.txt"]);
});

await step("cron runs with its secret, and only with it", async () => {
  assert.ok(process.env.CRON_SECRET, "set CRON_SECRET");
  assert.equal((await fetch(`${api}/cron`)).status, 401);
  assert.equal((await fetch(`${api}/cron`, { headers: { authorization: "Bearer wrong" } })).status, 401);
  const run = await fetch(`${api}/cron`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  assert.equal(run.status, 200, await run.clone().text());
  assert.equal(typeof (await run.json()), "object");
});

console.log(`\n${steps.length} steps passed against ${base}`);
