"use strict";
const search = document.getElementById("findPage");
const links = document.getElementById("links");
const current = links.querySelector("[aria-current]");
links.scrollTop = current.offsetTop - links.clientHeight / 2;
const sections = Array.from(links.children, section => ({
    section,
    pages: Array.from(section.querySelectorAll("a"), link => ({
        link,
        label: link.textContent.toLowerCase(),
    })),
}));
search.oninput = () => {
    const query = search.value.trim().toLowerCase().replaceAll("-", " ");
    let anyMatch = false;
    for (const { section, pages } of sections) {
        let found = false;
        for (const { link, label } of pages) {
            const matches = label.includes(query);
            if (link.hidden === matches) link.hidden = !matches;
            if (matches) found = true;
        }
        if (section.hidden === found) section.hidden = !found;
        if (found) anyMatch = true;
    }
    document.getElementById("noMatches").hidden = anyMatch;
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

const liveStandard=document.getElementById("liveStandard");
const initialSample=document.getElementById("response")?.textContent;
const providerButtons = document.querySelectorAll("[data-provider]");
for (const button of providerButtons) {
    button.onclick = () => {
        const provider = button.dataset.provider;
        if (liveStandard) {
            const sample=JSON.parse(liveStandard.content.textContent);
            const d=sample.data;
            d.provider=provider;
            if (["RailTribe","WhereIsMyTrain"].includes(provider)) {
                d.route=d.route.filter(s=>s.isHalt);
                d.currentStation=d.route.at(-1);
                d.intermediateCount=0;
                d.totalStations=d.route.length;
            }
            if (provider==="WhereIsMyTrain") d.journeyDate=null;
            document.getElementById("response").textContent=["NTES","Sequential"].includes(provider)
                ? initialSample : JSON.stringify(sample,null,2);
        }
        for (const choice of providerButtons) choice.setAttribute("aria-pressed",String(choice === button));
        for (const block of document.querySelectorAll("#docRoute, [data-example]")) {
            block.textContent = block.textContent.replace(/\/request\/[A-Za-z0-9]+/, "/request/" + provider);
        }
        const action = document.getElementById("tryProvider");
        const url = new URL(action.href);
        url.searchParams.set("mode",provider === "Consensus" ? "combined" : ["Seqential","Sequential"].includes(provider) ? "seqential" : "request");
        url.searchParams.set("provider",provider);
        action.href = url.href;
    };
}

const saved = railSession.saved;
if (saved.search) {
    search.value = saved.search;
    search.oninput();
}
if (saved.sidebar != null) links.scrollTop = saved.sidebar;
for (const button of providerButtons) if (button.dataset.provider === (saved.provider === "Fallback" ? "Seqential" : saved.provider)) button.click();
for (const button of languages) if (button.dataset.lang === saved.language) button.click();
const response = document.getElementById("response");
if (response) response.scrollTop = saved.responseScroll || 0;
railSession.capture(()=>({
    search:search.value,sidebar:links.scrollTop,
    provider:document.querySelector('[data-provider][aria-pressed="true"]')?.dataset.provider,
    language:document.querySelector('[data-lang][aria-pressed="true"]')?.dataset.lang,
    responseScroll:response?.scrollTop
}));
railSession.scroll();
