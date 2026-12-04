import { CANDIDATES, type Broker } from "./brokers.ts";
import { CHECKS, CHECK_LABELS, checkBroker, formatResult } from "./checks.ts";

const table = document.querySelector<HTMLTableElement>("#results")!;
const runButton = document.querySelector<HTMLButtonElement>("#run")!;
const addForm = document.querySelector<HTMLFormElement>("#add")!;
const addUrl = document.querySelector<HTMLInputElement>("#add-url")!;

const brokers: Broker[] = [...CANDIDATES];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", cls = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function render(): Map<string, Map<string, HTMLTableCellElement>> {
  table.replaceChildren();
  const head = el("tr");
  head.append(el("th", "Broker"), ...CHECKS.map((c) => el("th", CHECK_LABELS[c])));
  table.append(el("thead"));
  table.tHead!.append(head);
  const body = el("tbody");
  table.append(body);

  const cells = new Map<string, Map<string, HTMLTableCellElement>>();
  for (const b of brokers) {
    const tr = el("tr");
    const name = el("th");
    name.append(el("div", b.name), el("div", b.url, "url"));
    tr.append(name);
    const row = new Map<string, HTMLTableCellElement>();
    for (const c of CHECKS) {
      const td = el("td", "…", "pending");
      row.set(c, td);
      tr.append(td);
    }
    cells.set(b.id, row);
    body.append(tr);
  }
  return cells;
}

async function runAll(): Promise<void> {
  runButton.disabled = true;
  const cells = render();
  await Promise.all(
    brokers.map((b) =>
      checkBroker(b, (check, r) => {
        const td = cells.get(b.id)?.get(check);
        if (!td) return;
        td.textContent = formatResult(r);
        td.className = r.ok ? "ok" : "fail";
      }),
    ),
  );
  runButton.disabled = false;
}

addForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const url = addUrl.value.trim();
  if (!url.startsWith("wss://")) return;
  brokers.push({ id: `custom-${brokers.length}`, name: "Custom", url });
  addUrl.value = "";
  render();
});

runButton.addEventListener("click", () => void runAll());
void runAll();
