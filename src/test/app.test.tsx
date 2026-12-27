import { mockIPC } from "@tauri-apps/api/mocks";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { App } from "@/app";

const contact = {
  id: "c1", name: "Ann Lee", email: "ann@acme.com", phone: null, job_title: "CEO", company_id: null, company_name: null,
  linkedin_url: null, website: null, location: null, source: null, status: "active", tags: [],
  created_at: "2026-01-02T10:00:00.000Z", updated_at: "2026-01-02T10:00:00.000Z",
};
const stage = (id: string, name: string, kind = "open") => ({ id, name, kind, pipeline_id: "default", probability: 10 });
const deal = {
  id: "d1", name: "New site", company_id: null, company_name: "Acme", lead_id: null, stage_id: "new", stage_name: "New",
  stage_kind: "open", value_minor: 123456, currency: "USD", probability: 10, expected_close_date: null, owner: null,
  closed_at: null, contacts: [], tags: [], created_at: contact.created_at, updated_at: contact.updated_at,
};

type Handler = (args: Record<string, unknown>) => unknown;
let handlers: Record<string, Handler>;
const ipc = vi.fn();

beforeEach(() => {
  ipc.mockReset();
  handlers = {
    app_info: () => ({ version: "0.1.0", startup_error: null }),
    settings_get: () => ({ theme: "light", workspace_name: "Test", owner_name: "Me", default_currency: "USD" }),
    lookups_get: () => ({ sources: [], tags: [], custom_fields: [] }),
    stages_list: () => [stage("new", "New"), stage("won", "Won", "won")],
    stage_totals: () => [],
    segments_list: () => [],
    record_custom_values: () => ({}),
    activity_timeline: () => [],
    attachments_list: () => [],
    records_list: () => ({ items: [contact], total: 1 }),
    record_get: () => contact,
    record_save: () => "c1",
    records_bulk: () => 1,
  };
  mockIPC((command, args) => {
    ipc(command, args);
    const handler = handlers[command];
    if (!handler) throw { code: "missing", message: `No handler for ${command}` };
    return handler((args ?? {}) as Record<string, unknown>);
  });
});

const calls = (command: string) => ipc.mock.calls.filter((c) => c[0] === command).map((c) => c[1]);

it("shows why the database could not be opened", async () => {
  handlers.app_info = () => ({ version: "0.1.0", startup_error: "Newer database" });
  render(<App />);
  expect(await screen.findByText("Newer database")).toBeInTheDocument();
});

it("navigates, and says which modules are not available", async () => {
  render(<App initialPath="/contacts" />);
  await userEvent.click(await screen.findByRole("link", { name: "AI Agents" }));
  expect(await screen.findByText("Not available in this version")).toBeInTheDocument();
});

it("shows a failed query with a retry", async () => {
  handlers.records_list = () => { throw { code: "database", message: "Disk problem" }; };
  render(<App initialPath="/contacts" />);
  expect(await screen.findByText("Disk problem")).toBeInTheDocument();
  handlers.records_list = () => ({ items: [contact], total: 1 });
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Ann Lee")).toBeInTheDocument();
});

it("validates and creates a contact", async () => {
  render(<App initialPath="/contacts" />);
  await userEvent.click(await screen.findByRole("button", { name: "New contact" }));
  const dialog = await screen.findByRole("dialog");
  await userEvent.type(await within(dialog).findByLabelText("Email"), "nope");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(await within(dialog).findByText("Name is required.")).toBeInTheDocument();
  expect(within(dialog).getByText("Enter a valid email address.")).toBeInTheDocument();
  expect(calls("record_save")).toHaveLength(0);

  await userEvent.type(within(dialog).getByLabelText("Name"), "Ann Lee");
  await userEvent.clear(within(dialog).getByLabelText("Email"));
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(calls("record_save")).toHaveLength(1));
  expect(calls("record_save")[0]).toMatchObject({ entity: "contact", id: null, input: { name: "Ann Lee", email: null, status: "active" } });
});

it("filters on the server and sorts by column", async () => {
  render(<App initialPath="/contacts" />);
  await userEvent.type(await screen.findByLabelText("Search contacts"), "ann");
  await waitFor(() => expect(calls("records_list").at(-1)).toMatchObject({ query: { search: "ann" } }));
  await userEvent.click(screen.getByRole("button", { name: "Name" }));
  await waitFor(() => expect(calls("records_list").at(-1)).toMatchObject({ query: { sort: "name", desc: false } }));
});

it("asks before deleting selected records", async () => {
  render(<App initialPath="/contacts" />);
  await userEvent.click(await screen.findByLabelText("Select Ann Lee"));
  await userEvent.click(within(screen.getByRole("toolbar")).getByRole("button", { name: "Delete" }));
  expect(calls("records_bulk")).toHaveLength(0);
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(calls("records_bulk")[0]).toEqual({ entity: "contact", ids: ["c1"], change: { type: "delete" } }));
  expect(await screen.findByText("1 contact deleted")).toBeInTheDocument();
});

it("moves a deal between stages from the board", async () => {
  handlers.records_list = (args) =>
    (args.query as { stage_id: string }).stage_id === "new" ? { items: [deal], total: 1 } : { items: [], total: 0 };
  render(<App initialPath="/deals" />);
  await userEvent.pointer({ keys: "[MouseRight]", target: await screen.findByText("New site") });
  await userEvent.click(await screen.findByRole("menuitem", { name: "Move to Won" }));
  await waitFor(() => expect(calls("records_bulk")[0]).toEqual({ entity: "deal", ids: ["d1"], change: { type: "stage", value: "won" } }));
});

it("opens a search result from the command menu", async () => {
  handlers.search = () => [{ entity: "contact", id: "c1", name: "Ann Lee", detail: null }];
  render(<App initialPath="/crm" />);
  await screen.findByRole("heading", { name: "CRM" });
  await userEvent.keyboard("{Control>}k{/Control}");
  await userEvent.type(await screen.findByPlaceholderText(/Search records/), "ann");
  await userEvent.click(await screen.findByText("Ann Lee"));
  expect(await screen.findByRole("heading", { name: "Ann Lee" })).toBeInTheDocument();
});

it("asks before a typed form is thrown away, and returns focus when it closes", async () => {
  render(<App initialPath="/contacts" />);
  const opener = await screen.findByRole("button", { name: "New contact" });
  await userEvent.click(opener);
  await userEvent.type(await screen.findByLabelText("Name"), "Ann");
  await userEvent.keyboard("{Escape}");
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
  expect(screen.getByLabelText("Name")).toHaveValue("Ann");
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await userEvent.click(await screen.findByRole("button", { name: "Discard" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await waitFor(() => expect(opener).toHaveFocus());
});

it("asks before a typed note is thrown away", async () => {
  render(<App initialPath="/contacts?id=c1" />);
  await userEvent.type(await screen.findByLabelText("Details"), "Called");
  await userEvent.keyboard("{Escape}");
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("Discard what you typed?");
});

it("ignores shortcuts that would replace an open form", async () => {
  render(<App initialPath="/contacts?id=c1" />);
  await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
  await userEvent.type(await screen.findByLabelText("Phone"), "123");
  await userEvent.keyboard("{Control>}nk{/Control}");
  expect(screen.getByLabelText("Phone")).toHaveValue("123");
  expect(screen.queryByPlaceholderText(/Search records/)).not.toBeInTheDocument();
});

it("steps back when the last page is emptied, and says what was deleted", async () => {
  let total = 51;
  handlers.records_list = (args) => ({ items: (args.query as { offset: number }).offset < total ? [contact] : [], total });
  handlers.records_bulk = () => { total = 50; return 1; };
  render(<App initialPath="/contacts" />);
  await userEvent.click(await screen.findByRole("button", { name: "Next page" }));
  await screen.findByText("51-51 of 51");
  await userEvent.click(screen.getByLabelText("Select Ann Lee"));
  await userEvent.click(screen.getByRole("button", { name: "Ann Lee" }));
  await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }));
  handlers.record_get = () => { throw { code: "not_found", message: "Contact not found" }; };
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  expect(await screen.findByText("1-1 of 50")).toBeInTheDocument();
  expect(calls("record_get")).toHaveLength(1);
});

it("does not present a failed load as an empty record", async () => {
  handlers.attachments_list = () => { throw { code: "database", message: "Disk problem" }; };
  render(<App initialPath="/contacts?id=c1" />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Disk problem");
  expect(screen.queryByText("No files attached.")).not.toBeInTheDocument();
});

it("asks before deleting an activity", async () => {
  handlers.activity_timeline = () => [{
    id: "a1", kind: "note", body: "Called", entity: "contact", record_id: "c1", record_name: "Ann Lee", due_at: null, completed_at: null,
    created_at: contact.created_at,
  }];
  handlers.activity_delete = () => null;
  render(<App initialPath="/contacts?id=c1" />);
  await userEvent.click(await screen.findByRole("button", { name: "Delete note: Called" }));
  expect(calls("activity_delete")).toHaveLength(0);
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(calls("activity_delete")).toEqual([{ id: "a1" }]));
});

it("puts focus in the first field even when the form had to load", async () => {
  handlers.records_list = () => ({ items: [], total: 0 });
  render(<App initialPath="/deals" />);
  await userEvent.click(await screen.findByRole("button", { name: "New deal" }));
  await waitFor(() => expect(screen.getByLabelText("Deal name")).toHaveFocus());
});
