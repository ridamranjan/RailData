"use strict";
(()=>{
    const $=id=>document.getElementById(id);
    const {checks,planned}=JSON.parse($("catalog").textContent);
    $("planned").parentElement.hidden=planned.length===0;
    $("planned").textContent="Planned endpoints";
    $("future").textContent=planned.join(" · ");
    const run=$("runChecks");
    let controller;
    function element(tag,parent,text) {
        const node=document.createElement(tag);
        node.textContent=text;
        parent.append(node);
        return node;
    }
    function display(check,state,label,ms,time) {
        check.row.dataset.state=state;
        check.result.textContent=label;
        check.duration.textContent=ms==null?"—":Math.round(ms).toLocaleString("en-IN")+" ms";
        check.time.textContent=time ? new Date(time).toLocaleString("en-IN",{
            timeZone:"Asia/Kolkata",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false
        }) : "—";
        const count=value=>checks.filter(c=>c.row?.dataset.state===value).length;
        $("totals").textContent=[checks.length+" checks",count("pass")+" passed",count("fail")+" failed",
            count("idle")+" unchecked",count("running")?"Checking…":""].filter(Boolean).join(" · ");
    }
    for (const check of checks) {
        const row=element("div",$("checkList"),"");
        check.row=row;
        const link=element("a",row,check.title);
        link.href="/api-docs/"+check.slug;
        element("span",row,check.type);
        check.result=element("b",row,"");
        check.duration=element("span",row,"");
        check.time=element("time",row,"");
        check.button=element("button",row,"Check");
        check.button.title=check.path;
        check.button.setAttribute("aria-label","Check "+check.title+" "+check.type);
        check.button.onclick=()=>start([check]);
        display(check,"idle","Unchecked");
    }

    async function probe(check,signal) {
        const start=performance.now();
        const previous=[check.row.dataset.state,check.result.textContent,check.duration.textContent,check.time.textContent];
        display(check,"running","Checking");
        try {
            let path=check.path;
            if (check.slug==="cancelled-trains") {
                const status=window.railSyncStatus;
                const date=status?.dates.includes(status.today)?status.today:status?.dates.at(-1);
                if (date) path+="?date="+date;
            }
            const options={cache:"no-store",redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(90000)])};
            if (check.slug==="pnr-status") {
                options.method=check.method;
                options.headers={"Content-Type":"application/json"};
                options.body=JSON.stringify(check.body);
            }
            const response=await fetch(path,options);
            const body=await response.json().catch(()=>null);
            signal.throwIfAborted();
            const noBooking=check.slug==="pnr-status" && check.body.pnr==="1234567890" &&
                response.status===404 && response.headers.get("X-PNR-Result")==="not-found" &&
                body?.error?.code==="NOT_FOUND";
            const ok=noBooking || (response.ok && body?.success===true && body.data!==null && typeof body.data==="object");
            const label=noBooking?"404 No booking":response.status+(ok?" OK":" Failed");
            display(check,ok?"pass":"fail",label,performance.now()-start,Date.now());
            check.result.title=body?.error?.message || path;
        } catch(error) {
            if (signal.aborted) {
                display(check,previous[0],previous[1]);
                check.duration.textContent=previous[2];
                check.time.textContent=previous[3];
            } else display(check,"fail",error.name==="TimeoutError"?"Timeout":"Failed",performance.now()-start,Date.now());
        }
    }
    async function start(list) {
        if (controller) return;
        controller=new AbortController();
        run.textContent="Stop checks";
        for (const c of checks) c.button.disabled=true;
        try {
            for (const check of list) {
                if (controller.signal.aborted) break;
                await probe(check,controller.signal);
            }
        } finally {
            controller=null;
            run.textContent="Run all checks";
            for (const c of checks) c.button.disabled=false;
        }
    }
    run.onclick=()=>controller ? controller.abort() : start(checks);
    // Use observed responses until someone explicitly initiates a check.
    fetch("/logs/data",{cache:"no-store"}).then(r=>r.json()).then(logs=>{
        for (const check of checks) {
            if (check.slug==="pnr-status" || check.row.dataset.state!=="idle") continue;
            const prefix=check.path.split("?")[0].split("/").slice(0,-1).join("/")+"/";
            const recent=logs.find(r=>Date.now()-r.time<86400000 && (r.status===200 || r.status>=500) &&
                (check.slug==="cancelled-trains" ? r.path.replace(/\/$/,"")===check.path : r.path.startsWith(prefix)));
            if (recent) {
                display(check,recent.status===200?"pass":"fail",recent.status+" Logged",recent.duration,recent.time);
                check.result.title="Recent request · "+recent.path;
            }
        }
    }).catch(()=>{ /* Manual checks remain available without request history. */ });
})();
