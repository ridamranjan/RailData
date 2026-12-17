"use strict";
(()=>{
    const button=document.getElementById("syncRefresh");
    const info=document.getElementById("syncInfo");
    if (!button && !["/","/playground","/playground/"].includes(location.pathname)) return;
    const names={exceptions:"Exceptions",timetable:"Timetable",trains:"Train directory",schedules:"Schedules · weekly",erail:"eRail · monthly",amenities:"Amenities"};
    const dateOptions={timeZone:"Asia/Kolkata",day:"numeric",month:"short"};
    const date=new Intl.DateTimeFormat("en-IN",dateOptions);
    const time=new Intl.DateTimeFormat("en-IN",{...dateOptions,hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
    const midnight=day=>Date.parse(day+"T00:00:00+05:30");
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
            const active=status.jobs.filter(j=>j.state==="running" || j.retryAt);
            if (active.length) interval=5000;
            if (request!==sequence) return;
            if (button) {
                button.setAttribute("aria-busy",String(running));
                info.replaceChildren();
                for (const job of status.jobs) {
                    const row=document.createElement("div");
                    const field=(tag,text)=>{
                        const node=document.createElement(tag);
                        node.textContent=text;
                        row.append(node);
                        return node;
                    };
                    field("b",names[job.name]);
                    const p=job.progress;
                    const busy=job.state==="running";
                    const state=job.retryAt ? "Retry pending" : busy && p ? p.percent.toFixed(2)+"%" :
                        job.due ? "Due" : job.state==="recorded" ? "Done" : job.state;
                    field("strong",state).dataset.state=job.state;
                    const details=[p ? (p.completed ?? p.done).toLocaleString("en-IN")+" / "+p.total.toLocaleString("en-IN")+" complete" :
                        busy ? "Preparing" : job.last ? "Last run "+date.format(midnight(job.last)) : "No runs yet"];
                    if (p?.processed!=null) details.push(p.successful+" successful",p.reused+" reused",
                        p.unavailable+" unavailable",p.pendingRetry+" pending retry",p.failed+" failed");
                    else if (p?.failed) details.push(p.failed+" failed");
                    if (p?.pausedUntil>Date.now()) details.push("Paused");
                    else if (busy && p?.perSecond && p.etaSeconds!=null) details.push(p.perSecond+(job.name==="trains"?" trains/s":"/s"),"ETA "+time.format(Date.now()+p.etaSeconds*1000));
                    else if (busy && job.name==="trains") details.push("Estimating finish time…");
                    if (job.retryAt) details.push("Retry "+time.format(job.retryAt));
                    field("span",details.join(" · "));
                    field("small",job.due ? "Due now" : "Next "+time.format(job.nextAt ?? midnight(job.next)));
                    if (job.firstAuto) row.lastChild.textContent="First automatic run "+time.format(midnight(job.firstAuto));
                    info.append(row);
                    if (job.providers) {
                        const group=document.createElement("section");
                        group.className="scheduleProviders";
                        for (const provider of job.providers) {
                            const item=document.createElement("article");
                            const label=document.createElement("b");
                            label.textContent=provider.provider;
                            const meter=document.createElement("progress");
                            meter.max=provider.total || 1;
                            meter.value=provider.completed ?? provider.done ?? 0;
                            meter.setAttribute("aria-label",provider.provider+" schedules processed");
                            const detail=document.createElement("span");
                            const parts=provider.total ? [
                                (100*meter.value/provider.total).toFixed(1)+"% · "+meter.value+" / "+provider.total,
                                (provider.successful ?? provider.done-provider.reused)+" successful",
                                provider.reused+" reused",(provider.unavailable ?? 0)+" unavailable",
                                (provider.pendingRetry ?? 0)+" pending retry",provider.failed+" failed",provider.retries+" retries"
                            ] : ["Awaiting first run"];
                            if (provider.directoryStatus==="loading") parts.push("Checking NTES directory…");
                            if (provider.directoryStatus==="fallback") parts.push("Directory unavailable · checking individually");
                            if (provider.directoryStatus==="ready") parts.push(provider.directorySkipped+" of the unavailable trains skipped by directory");
                            if (busy && provider.workers) {
                                parts.push(provider.workers+" active workers",provider.perSecond+" requests/s");
                                if (provider.pausedUntil>Date.now()) parts.push("Paused until "+time.format(provider.pausedUntil));
                                else if (provider.etaSeconds) parts.push("ETA "+time.format(Date.now()+provider.etaSeconds*1000));
                            }
                            detail.textContent=parts.join(" · ");
                            item.append(label,meter,detail);
                            group.append(item);
                        }
                        info.append(group);
                    }
                }
            }
            const previous=window.railSyncStatus;
            if (!previous || previous.today!==status.today || previous.dates.join()!==status.dates.join()) {
                window.railSyncStatus=status;
                window.dispatchEvent(new CustomEvent("sync-status",{detail:status}));
            }
        } catch {
            if (request!==sequence) return;
            if (!button) return;
            button.setAttribute("aria-busy","false");
            info.hidden=false;
            info.textContent="Sync status unavailable. Retrying in one minute.";
        } finally { if (request===sequence) timer=setTimeout(()=>update(),interval); }
    }
    if (button) button.onclick=()=>{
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
