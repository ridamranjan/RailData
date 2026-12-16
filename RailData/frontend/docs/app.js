"use strict";
const search = document.getElementById("findPage");
const links = document.getElementById("links");
const current = links.querySelector("[aria-current]");
links.scrollTop = current.offsetTop - links.clientHeight / 2;
search.oninput = () => {
    const query = search.value.trim().toLowerCase().replaceAll("-", " ");
    let matches = 0;
    for (const section of links.children) {
        let found = false;
        for (const link of section.querySelectorAll("a")) {
            link.hidden = !link.textContent.toLowerCase().includes(query);
            if (!link.hidden) {
                found = true;
                matches++;
            }
        }
        section.hidden = !found;
    }
    document.getElementById("noMatches").hidden = matches > 0;
};
for (const block of document.querySelectorAll("[data-example]")) {
    block.textContent = block.textContent.replace("http://127.0.0.1:3000",location.origin);
}
const languages = document.querySelectorAll("[data-lang]");
for (const button of languages) {
    button.onclick = () => {
        for (const item of languages) {
            item.setAttribute("aria-pressed", String(item === button));
            document.getElementById(item.dataset.lang).hidden = item !== button;
        }
    };
}
for (const button of document.querySelectorAll("[data-copy]")) {
    button.onclick = async () => {
        const target = button.dataset.copy === "response" ? "#response" : "[data-example]:not([hidden])";
        try {
            await navigator.clipboard.writeText(document.querySelector(target).textContent);
            button.textContent = "Copied";
        } catch {
            button.textContent = "Copy failed";
        }
        setTimeout(()=>button.textContent = "Copy",1500);
    };
}

const providerButtons = document.querySelectorAll("[data-provider]");
for (const button of providerButtons) {
    button.onclick = () => {
        const provider = button.dataset.provider;
        for (const choice of providerButtons) choice.setAttribute("aria-pressed",String(choice === button));
        for (const block of document.querySelectorAll("#docRoute, [data-example]")) {
            block.textContent = block.textContent.replace(/\/request\/[^/]+\//, "/request/" + provider + "/");
        }
        const action = document.getElementById("tryProvider");
        const url = new URL(action.href);
        url.searchParams.set("mode",provider === "Consensus" ? "combined" : "request");
        url.searchParams.set("provider",provider);
        action.href = url.href;
    };
}
