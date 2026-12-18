"use strict";
(() => {
    const byId = id => document.getElementById(id);
    const menu = byId("directory");

    const finder = byId("finder"),
        query = byId("toolQuery"),
        links = [...finder.querySelectorAll("a")];
    query.oninput = () => {
        const term = query.value.toLowerCase().trim().replaceAll("-", " ");
        for (const link of links) link.hidden = !link.textContent.toLowerCase().includes(term);
        finder.querySelector("p").hidden = links.some(link => !link.hidden);
        finder.querySelector("section").scrollTop = 0;
    };
    byId("findTool").onclick = () => {
        menu.open = false;
        query.value = "";
        query.oninput();
        finder.showModal();
        query.focus();
    };
    finder.querySelector("button").onclick = () => finder.close();
    finder.onclick = event => {
        if (event.target.closest("a") || event.target === finder) finder.close();
    };
    finder.onkeydown = event => {
        const visible = links.filter(link => !link.hidden);
        if (!visible.length) return;
        if (event.key === "Enter" && event.target === query) visible[0].click();
        if (["ArrowDown", "ArrowUp"].includes(event.key)) {
            event.preventDefault();
            const index = visible.indexOf(event.target);
            if (event.key === "ArrowUp") (visible[index - 1] || query).focus();
            else (visible[index + 1] || query).focus();
        }
    };
    document.addEventListener("keydown", event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
            event.preventDefault();
            if (!document.querySelector("dialog[open]")) byId("findTool").click();
        }
    });
    document.addEventListener("click", event => {
        if (!menu.contains(event.target)) menu.open = false;
    });
    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && menu.open) {
            menu.open = false;
            menu.querySelector("summary").focus();
        }
    });
    if (byId("origin")) byId("origin").textContent = location.origin;
    // Mirror column headings when narrow documentation tables stack by row.
    for (const table of document.querySelectorAll(".reference article table")) {
        const headings = table.tHead?.rows[0]?.cells;
        if (!headings) continue;
        for (const row of table.tBodies[0].rows) {
            for (const cell of row.cells) {
                cell.dataset.heading = headings[cell.cellIndex]?.textContent.trim() || "";
            }
        }
        table.classList.add("stackable");
    }
    const grid = byId("catalogGrid");
    if (grid) {
        const group = byId("group"),
            search = byId("searchCatalog"),
            cards = [...grid.children];
        for (const name of new Set(cards.map(card => card.dataset.group))) group.add(new Option(name, name));
        function filter() {
            let count = 0;
            for (const card of cards) {
                card.hidden =
                    Boolean(group.value && group.value !== card.dataset.group) ||
                    !card.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
                if (!card.hidden) count++;
            }
            byId("found").textContent = count
                ? count + " of " + cards.length + " endpoints"
                : "No matches. Try a different name or category.";
        }
        group.onchange = search.oninput = filter;
        filter();
    }
    const refresh = byId("refreshStats");
    if (refresh) {
        refresh.onclick = async () => {
            refresh.disabled = true;
            const status = byId("updated");
            status.textContent = "Reading request history…";
            let values = ["—", "—", "—"];
            try {
                const response = await fetch("/logs/data", { cache: "no-store" });
                if (!response.ok) throw new Error();
                const rows = (await response.json()).filter(row => row.time >= Date.now() - 86400000);
                const n = rows.length;
                values = [
                    n,
                    n ? ((100 * rows.filter(row => row.status < 400).length) / n).toFixed(1) + "%" : "—",
                    n ? Math.round(rows.reduce((sum, row) => sum + row.duration, 0) / n) + " ms" : "—",
                ];
                status.textContent = n
                    ? "Updated " + new Date().toLocaleTimeString()
                    : "No requests in this period. Try Quickstart.";
            } catch {
                status.textContent = "Could not load logs. Refresh to retry.";
            }
            values.forEach((value, i) => (byId("metric" + i).textContent = value));
            refresh.disabled = false;
        };
        refresh.onclick();
    }
    const trial = byId("trial");
    if (trial)
        trial.onsubmit = async event => {
            event.preventDefault();
            const path = "/api/v1/coach-layout/SL-72?seat=" + byId("berth").value;
            const status = byId("trialStatus"),
                snippet = byId("snippet");
            trial.querySelector("button").disabled = true;
            snippet.textContent = "GET " + path;
            status.textContent = "Loading…";
            try {
                const response = await fetch(path);
                const result = await response.json();
                if (!response.ok || !result.data?.selectedSeat) throw new Error();
                snippet.textContent += "\n\n" + JSON.stringify(result.data.selectedSeat, null, 2);
                status.textContent = response.status + " · Selected berth";
            } catch {
                status.textContent = "Could not load the berth. Check the server and try again.";
            }
            trial.querySelector("button").disabled = false;
        };
    const form = byId("report");
    if (form) {
        const draft = byId("draft"),
            preview = draft.querySelector("textarea"),
            copy = byId("copyReport");
        form.oninput = () => (draft.hidden = true);
        form.onsubmit = event => {
            event.preventDefault();
            draft.hidden = false;
            preview.value = [...form.querySelectorAll("label")]
                .map(
                    label =>
                        "## " + label.firstChild.textContent + "\n" + label.lastElementChild.value.trim(),
                )
                .join("\n\n");
            copy.textContent = "Copy report";
            preview.focus();
        };
        copy.onclick = async () => {
            try {
                await navigator.clipboard.writeText(preview.value);
                copy.textContent = "Copied ✓";
            } catch {
                preview.select();
                copy.textContent = "Use Ctrl/Cmd + C";
            }
        };
    }
})();
