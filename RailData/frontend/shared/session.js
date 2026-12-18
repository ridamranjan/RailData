"use strict";

// Save one snapshot per page in this tab, plus the specific browser history entry.
window.railSession = (() => {
    const read = key => {
        try { return JSON.parse(sessionStorage.getItem("raildata:" + key)); }
        catch { return null; }
    };
    function write(key, value) {
        try { sessionStorage.setItem("raildata:" + key, JSON.stringify(value)); }
        catch { /* Storage can be disabled or full. */ }
    }
    const docs = /^\/(?:api-docs|docs)(?:\/|$)/;
    const lastDoc = read("lastDoc:v2");
    if (docs.test(location.pathname)) write("lastDoc:v2",location.pathname);
    else if (typeof lastDoc === "string" && docs.test(lastDoc) && !lastDoc.includes("\\")) {
        document.querySelector('.navActions a[href="/api-docs"]').href = lastDoc;
    }
    const playground = ["/","/playground","/playground/"].includes(location.pathname);
    const key = playground ? "playground" : location.pathname;
    const saved = history.state?.railData ?? read(key) ?? {};
    if (!playground && read("playground")?.comparison) {
        document.querySelector('.navActions a[href="/playground"]').href = "/playground#comparison";
    }
    return {
        saved,
        capture(snapshot) {
            window.addEventListener("pagehide",()=>{
                const values=snapshot();
                if (values===null) return;
                const state = {...values,scroll:window.scrollY};
                write(key,state);
                try { history.replaceState({...history.state,railData:state},""); }
                catch { /* The tab snapshot still supports header navigation. */ }
            });
        },
        scroll() {
            if (saved.scroll) requestAnimationFrame(()=>window.scrollTo(0,saved.scroll));
        }
    };
})();
