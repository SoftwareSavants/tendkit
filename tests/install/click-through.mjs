/**
 * Clicks through an installed starter's screens in Chromium: the parts where Radix and Base UI
 * differ (the assignee filter's label, the "…" menu, the status and assignee menus, Send later's
 * menu and dialogs) and a reply.
 * Run it from the app, where `playwright` is installed:
 *
 *   node click-through.mjs <app url>
 *
 * Environment: AGENT_COOKIE and CUSTOMER_COOKIE when the app has real sign-in.
 */

import { chromium } from "playwright";

const [base = "http://localhost:3000"] = process.argv.slice(2);
const subject = `Card declined at checkout ${Date.now()}`;

const browser = await chromium.launch();
const context = (cookie) => {
  const pairs = (cookie ?? "").split(/;\s*/).filter(Boolean);
  return browser.newContext().then(async (ctx) => {
    await ctx.addCookies(pairs.map((pair) => ({ name: pair.split("=")[0], value: pair.slice(pair.indexOf("=") + 1), url: base })));
    ctx.setDefaultTimeout(15_000);
    return ctx;
  });
};

async function step(name, run) {
  const started = Date.now();
  await run();
  console.log(`ok  ${name} (${Date.now() - started} ms)`);
}

const customer = await (await context(process.env.CUSTOMER_COOKIE)).newPage();
const agent = await (await context(process.env.AGENT_COOKIE)).newPage();
let requestUrl;

try {
  await step("portal: a customer opens a request", async () => {
    await customer.goto(`${base}/support`);
    await customer.getByRole("button", { name: "New request" }).first().click();
    const dialog = customer.getByRole("dialog");
    await dialog.getByLabel("Subject").fill(subject);
    await dialog.getByLabel("Message").fill("My card was declined twice today.");
    await dialog.getByRole("button", { name: "Send" }).click();
    await customer.waitForURL(/\/support\/[0-9a-f-]{36}$/);
    requestUrl = customer.url();
  });

  await step("inbox: the assignee filter shows its label, not its value", async () => {
    await agent.goto(`${base}/inbox`);
    await agent.getByText(subject).waitFor();
    const filter = agent.getByRole("combobox", { name: "Assignee" });
    await filter.click();
    await agent.getByRole("option", { name: "Assigned to me" }).click();
    await assertText(filter, "Assigned to me");
    await filter.click();
    await agent.getByRole("option", { name: "Anyone" }).click();
    await assertText(filter, "Anyone");
  });

  await step("ticket: the status menu changes the status and closes", async () => {
    await agent.getByText(subject).click();
    await agent.waitForURL(/\/inbox\/[0-9a-f-]{36}$/);
    await agent.getByRole("button", { name: /^Status:/ }).click();
    await agent.getByRole("menuitemradio", { name: "Waiting on customer" }).click();
    await agent.getByRole("menu").waitFor({ state: "hidden" });
    await assertText(agent.getByRole("button", { name: /^Status:/ }), "Waiting on customer");
  });

  await step("ticket: the assignee menu assigns and closes", async () => {
    await agent.getByRole("button", { name: /^Assignee:/ }).click();
    await agent.getByRole("menuitemradio", { name: "Me" }).click();
    await agent.getByRole("menu").waitFor({ state: "hidden" });
    await assertText(agent.getByRole("button", { name: /^Assignee:/ }), "You");
  });

  await step('ticket: "…" opens Change customer', async () => {
    await agent.getByRole("button", { name: "More actions" }).click();
    await agent.getByRole("menuitem", { name: "Change customer" }).click();
    const dialog = agent.getByRole("dialog");
    await dialog.waitFor();
    await agent.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  });

  await step("ticket: the agent attaches a file and replies", async () => {
    await agent.locator('input[type="file"]').setInputFiles({ name: "receipt-1042.txt", mimeType: "text/plain", buffer: Buffer.from("Order 1042, USD 129.00\n") });
    await agent.getByRole("button", { name: /receipt-1042\.txt/ }).waitFor();
    await agent.getByRole("textbox", { name: "Reply" }).fill("Thanks, Priya. The bank blocked it; it works now.");
    await agent.getByRole("button", { name: "Send", exact: true }).click();
    await agent.getByText("The bank blocked it; it works now.").waitFor();
  });

  await step("portal: the customer sees the reply and downloads the file", async () => {
    await customer.goto(requestUrl);
    await customer.getByText("The bank blocked it; it works now.").waitFor();
    const [download] = await Promise.all([customer.waitForEvent("download"), customer.getByRole("button", { name: /receipt-1042\.txt/ }).click()]);
    if (download.suggestedFilename() !== "receipt-1042.txt") throw new Error(`Downloaded ${download.suggestedFilename()}`);
  });

  await step("ticket: Send later schedules a reply, which can be edited and sent now", async () => {
    await agent.getByRole("textbox", { name: "Reply" }).fill("Checking in: did the payment go through?");
    await agent.getByRole("button", { name: "Send later" }).click();
    await agent.getByRole("menuitem", { name: /^Tomorrow/ }).click();
    await agent.getByRole("menu").waitFor({ state: "hidden" });
    const card = agent.locator("article").filter({ hasText: "Scheduled for" });
    await card.getByText("Checking in: did the payment go through?").waitFor();
    await card.getByRole("button", { name: "Edit" }).click();
    const dialog = agent.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "Reply" }).fill("Checking in, Priya: did the payment go through?");
    await dialog.getByRole("button", { name: "Save" }).click();
    await dialog.waitFor({ state: "hidden" });
    await card.getByText("Checking in, Priya: did the payment go through?").waitFor();
    await card.getByRole("button", { name: "Send now" }).click();
    await card.waitFor({ state: "detached" });
    await agent.getByText("Checking in, Priya: did the payment go through?").waitFor();
  });

  await step("ticket: a reply scheduled for a picked time can be discarded", async () => {
    await agent.getByRole("textbox", { name: "Reply" }).fill("One more thing about order 1042.");
    await agent.getByRole("button", { name: "Send later" }).click();
    await agent.getByRole("menuitem", { name: "Pick a date and time…" }).click();
    const dialog = agent.getByRole("dialog");
    await dialog.getByText(/^Time zone: /).waitFor();
    await dialog.getByRole("button", { name: "Schedule" }).click();
    await dialog.waitFor({ state: "hidden" });
    const card = agent.locator("article").filter({ hasText: "Scheduled for" });
    await card.getByRole("button", { name: "Cancel" }).click();
    await card.getByRole("button", { name: "Discard" }).click();
    await card.waitFor({ state: "detached" });
    await agent.getByRole("button", { name: "Send later" }).waitFor();
  });

  await step("follow-ups: the team switches them on, changes a step and what happens after", async () => {
    const ticketUrl = agent.url();
    await agent.goto(`${base}/inbox/follow-ups`);
    await agent.getByRole("switch", { name: "Follow up when the customer doesn't reply" }).click();
    await agent.getByRole("textbox", { name: "Message of follow-up 1" }).fill("Hi {name}, did the payment for order 1042 go through?");
    await agent.getByRole("combobox", { name: "After the last follow-up" }).click();
    await agent.getByRole("option", { name: "Solve the ticket later" }).click();
    await agent.getByRole("listbox").waitFor({ state: "hidden" });
    await agent.getByRole("button", { name: "Save changes" }).click();
    await agent.getByText("Saved", { exact: true }).waitFor();
    await agent.reload();
    const message = await agent.getByRole("textbox", { name: "Message of follow-up 1" }).inputValue();
    if (!message.includes("order 1042")) throw new Error(`Follow-up 1 reads ${message}`);
    await assertText(agent.getByRole("combobox", { name: "After the last follow-up" }), "Solve the ticket later");
    await agent.goto(ticketUrl);
    await agent.getByText(/^Follow-up 1 of 2 on /).waitFor();
    await agent.getByRole("button", { name: "Turn off" }).click();
    await agent.getByText("Follow-ups are off for this ticket").waitFor();
    await agent.getByText(/turned follow-ups off/).waitFor();
  });

  await step("SLAs: the team sets business hours and a first reply target", async () => {
    await agent.goto(`${base}/inbox/sla`);
    await agent.getByRole("switch", { name: "Count SLA time in business hours" }).click();
    await agent.getByRole("button", { name: "Save business hours" }).click();
    await agent.getByText("Saved", { exact: true }).waitFor();
    await agent.getByRole("switch", { name: "Track SLA targets" }).click();
    await agent.getByRole("spinbutton", { name: "First reply" }).fill("2");
    await agent.getByRole("button", { name: "Save targets" }).click();
    // The business hours' "Saved" is still shown above.
    await agent.getByText("Saved", { exact: true }).nth(1).waitFor();
    await agent.reload();
    const target = await agent.getByRole("spinbutton", { name: "First reply" }).inputValue();
    if (target !== "2") throw new Error(`The first reply target reads ${target}`);
  });

  await step("library: the admin opens it and sees each section", async () => {
    await agent.goto(`${base}/inbox/library`);
    for (const name of ["Saved replies", "Macros", "Custom fields", "Tags"]) await agent.getByRole("heading", { name, exact: true }).waitFor();
    await agent.getByText("No saved replies yet.").waitFor();
    await agent.getByRole("button", { name: "New macro" }).waitFor();
  });

  await step("audit log: the admin filters it and changes how long it is kept", async () => {
    await agent.goto(`${base}/inbox/audit`);
    await agent.getByRole("heading", { name: "Audit log" }).waitFor();
    await agent.getByRole("cell", { name: "Changed follow-up settings" }).first().waitFor();
    await agent.getByRole("combobox", { name: "What" }).click();
    await agent.getByRole("option", { name: "Settings" }).click();
    await agent.getByRole("listbox").waitFor({ state: "hidden" });
    await agent.getByRole("cell", { name: "Changed follow-up settings" }).first().waitFor();
    if (await agent.getByRole("cell", { name: "Replied" }).count()) throw new Error("The Settings filter still shows replies");
    await agent.getByRole("spinbutton", { name: "Keep entries for" }).fill("400");
    await agent.getByRole("button", { name: "Save", exact: true }).click();
    await agent.getByText("Saved", { exact: true }).waitFor();
    const download = agent.waitForEvent("download");
    await agent.getByRole("button", { name: "Export CSV" }).click();
    if (!(await download).suggestedFilename().endsWith(".csv")) throw new Error("The export isn't a CSV file");
  });
} catch (error) {
  await agent.screenshot({ path: "click-through-agent.png", fullPage: true }).catch(() => {});
  await customer.screenshot({ path: "click-through-customer.png", fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}

async function assertText(locator, expected) {
  await locator.filter({ hasText: expected }).waitFor({ timeout: 5_000 });
}
