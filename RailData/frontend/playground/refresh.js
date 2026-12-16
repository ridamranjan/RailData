"use strict";
(()=>{
    const button=document.getElementById("syncRefresh");
    const info=document.getElementById("syncInfo");
    const names={exceptions:"Exceptions",trains:"Trains",amenities:"Amenities"};
    let timer, sequence=0, spin;
    async function update(start=false) {
        clearTimeout(timer);
        const request=++sequence;
        let interval=60000;
        try {
            const response=await fetch(start?"/sync/refresh":"/sync/status",start?
                {method:"POST",headers:{"X-RailData-Refresh":"1"}}:{});
            if (!response.ok) throw new Error();
            const status=await response.json();
            const running=status.jobs.some(j=>j.state==="running");
            if (running) interval=10000;
            if (request!==sequence) return;
            button.setAttribute("aria-busy",String(running));
            const lines=status.jobs.map(j=>names[j.name]+" · "+(j.due?"Ready":j.state==="running"?"Running":
                (["partial","failed","interrupted"].includes(j.state)?j.state+" · ":"")+"Next "+j.next));
            info.textContent=lines.join("    •    ")+" (IST)";
            info.hidden=!running;
            if (JSON.stringify(window.railSyncStatus)!==JSON.stringify(status)) {
                window.railSyncStatus=status;
                window.dispatchEvent(new CustomEvent("sync-status",{detail:status}));
            }
        } catch {
            if (request!==sequence) return;
            button.setAttribute("aria-busy","false");
            info.hidden=false;
            info.textContent="Sync status unavailable. Retrying in one minute.";
        } finally { if (request===sequence) timer=setTimeout(()=>update(),interval); }
    }
    button.onclick=()=>{
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
            spin?.cancel();
            spin=button.querySelector("svg").animate(
                [{transform:"rotate(0deg)"},{transform:"rotate(360deg)"}],
                {duration:600,easing:"cubic-bezier(.22,.68,.3,1)"}
            );
        }
        update(true);
    };
    update();
})();
