"use strict";
(()=>{
    const $=id=>document.getElementById(id);
    const {checks,planned}=JSON.parse($("catalog").textContent);
    $("planned").parentElement.hidden=planned.length===0;
    $("planned").textContent="Planned endpoints";
    $("future").textContent=planned.join(" · ");
    const run=$("runChecks");
    let controller;
    const scheduleKey="raildata:health:refresh";
    const hour=3600000;
    let schedule={manual:0,readyAt:0,autoAt:Date.now()+hour};
    function saveSchedule() {
        try { localStorage.setItem(scheduleKey,JSON.stringify(schedule)); }
        catch { /* The current tab can still enforce its timers. */ }
    }
    function readSchedule() {
        try {
            const saved=JSON.parse(localStorage.getItem(scheduleKey));
            if (Number.isInteger(saved?.manual) && saved.manual>=0 &&
                Number.isFinite(saved.readyAt) && Number.isFinite(saved.autoAt)) {
                schedule=saved;
                return;
            }
        } catch { /* Start with the current tab's schedule. */ }
        saveSchedule();
    }
    function countdown(ms) {
        const seconds=Math.ceil(Math.max(0,ms)/1000);
        return Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0");
    }
    function updateSchedule() {
        const now=Date.now();
        const remaining=schedule.readyAt-now;
        run.disabled=!controller && remaining>0;
        run.textContent=controller?"Stop checks":remaining>0?"Run all in "+countdown(remaining):"Run all checks";
        $("refreshSchedule").textContent="Manual runs · "+schedule.manual+
            (controller?"":"  ·  Auto refresh in "+countdown(schedule.autoAt-now));
    }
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
            count("logged")?count("logged")+" logged":"",count("idle")+" unchecked",count("running")?"Checking…":""].filter(Boolean).join(" · ");
    }
    function restoreResult(check) {
        if (check.row.dataset.state==="running") return;
        let saved;
        try { saved=JSON.parse(localStorage.getItem(check.resultKey)); }
        catch { return; }
        if (typeof saved?.ok!=="boolean" || !Number.isFinite(saved.ms) ||
            !Number.isFinite(saved.time) || Date.now()-saved.time>=24*hour) return;
        display(check,saved.ok?"pass":"fail",saved.ok?"OK":"Failed",saved.ms,saved.time);
        check.result.title=saved.detail;
    }
    function complete(check,ok,start,detail) {
        const time=Date.now();
        const ms=performance.now()-start;
        display(check,ok?"pass":"fail",ok?"OK":"Failed",ms,time);
        check.result.title=detail;
        // Keep only health metadata, never request bodies or provider payloads.
        try { localStorage.setItem(check.resultKey,JSON.stringify({ok,ms,time,detail})); }
        catch { /* Results remain visible when browser storage is unavailable. */ }
    }
    async function railJournalPaths(options) {
        const response=await fetch("/api/v1/live-train-map",options);
        const snapshot=await response.json();
        if (!response.ok || snapshot.success!==true || !Array.isArray(snapshot.data?.trains))
            throw new Error("Live train map unavailable");
        const today=RailTime.istDate(Date.now());
        const oldest=RailTime.istDate(Date.now(),-4);
        const paths=new Map();
        for (const train of snapshot.data.trains) {
            if (!/^\d{5}$/.test(train.trainNo) || train.trainNo==="00000" || !train.currentStation?.code ||
                !/^\d\d-\d\d-\d{4}$/.test(train.journeyDate)) continue;
            const date=train.journeyDate.split("-").reverse().join("-");
            if (date<oldest || date>today) continue;
            const path="/api/v1/live-train-status/request/RailJournal/"+train.trainNo+"?date="+date;
            const priority=Number(date===today)*2+Number(Boolean(train.upcomingStation?.code));
            paths.set(path,priority);
        }
        return [...paths].sort((a,b)=>b[1]-a[1]).slice(0,2).map(([path])=>path);
    }
    for (const check of checks) {
        check.resultKey="raildata:health:result:"+check.slug+":"+check.type;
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
        restoreResult(check);
    }

    async function probe(check,signal) {
        const start=performance.now();
        const previous=[check.row.dataset.state,check.result.textContent,check.duration.textContent,check.time.textContent];
        display(check,"running","Checking");
        try {
            let path=check.path;
            if (check.daysAgo) {
                const date=RailTime.istDate(Date.now(), -check.daysAgo);
                path=path.split("?")[0]+"?date="+date;
                check.button.title=path;
            }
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
            let response;
            if (check.slug==="live-train-status" && check.type==="RailJournal") {
                const paths=await railJournalPaths(options);
                if (!paths.length) throw new Error("Live map has no eligible active train");
                for (const activePath of paths) {
                    check.button.title=path=activePath;
                    response=await fetch(path,options);
                    if (response.status!==404 || path===paths.at(-1)) break;
                    await response.body?.cancel();
                }
            } else response=await fetch(path,options);
            const body=await response.json().catch(()=>null);
            signal.throwIfAborted();
            const noBooking=check.slug==="pnr-status" && check.body.pnr==="1234567890" &&
                response.status===404 && response.headers.get("X-PNR-Result")==="not-found" &&
                body?.error?.code==="NOT_FOUND";
            const ok=noBooking || (response.ok && body?.success===true && body.data!==null && typeof body.data==="object");
            complete(check,ok,start,response.status+" · "+(noBooking?"No booking for the test PNR":body?.error?.message || path));
        } catch(error) {
            if (signal.aborted) {
                display(check,previous[0],previous[1]);
                check.duration.textContent=previous[2];
                check.time.textContent=previous[3];
            } else {
                const mapError=["Live train map unavailable","Live map has no eligible active train"].includes(error.message);
                complete(check,false,start,error.name==="TimeoutError"?"Timeout":mapError?error.message:"Request failed");
            }
        }
    }
    async function start(list) {
        if (controller) return;
        controller=new AbortController();
        updateSchedule();
        for (const c of checks) c.button.disabled=true;
        try {
            await Promise.all(list.map(check=>probe(check,controller.signal)));
        } finally {
            controller=null;
            updateSchedule();
            for (const c of checks) c.button.disabled=false;
        }
    }
    async function runAll(automatic) {
        async function execute() {
            readSchedule();
            if (controller || Date.now()<(automatic?schedule.autoAt:schedule.readyAt)) return;
            const manual=automatic?0:schedule.manual+1;
            const cooldown=automatic?0:Math.min(hour,60000*2**(manual-1));
            function recordRun() {
                const now=Date.now();
                schedule={manual,readyAt:now+cooldown,autoAt:now+hour};
                saveSchedule();
                updateSchedule();
            }
            // Reserve the run before the first request so a reload cannot bypass the wait.
            recordRun();
            try { await start(checks); }
            finally { recordRun(); }
        }
        if (!window.navigator?.locks) return execute();
        return window.navigator.locks.request(scheduleKey,{ifAvailable:true},lock=>{
            if (lock) return execute();
        });
    }
    run.onclick=()=>controller ? controller.abort() : runAll(false);
    readSchedule();
    window.addEventListener("storage",event=>{
        if (event.key===scheduleKey) {
            readSchedule();
            updateSchedule();
        } else {
            const check=checks.find(c=>c.resultKey===event.key);
            if (check) restoreResult(check);
        }
    });
    window.addEventListener("pageshow",event=>{
        if (event.persisted) {
            readSchedule();
            checks.forEach(restoreResult);
            tick();
        }
    });
    function tick() {
        updateSchedule();
        if (!controller && Date.now()>=schedule.autoAt) runAll(true);
    }
    tick();
    setInterval(tick,1000);
    // Use observed responses until a check runs.
    fetch("/health/recent",{cache:"no-store"}).then(r=>r.json()).then(logs=>{
        for (const check of checks) {
            if (check.slug==="pnr-status" || check.row.dataset.state!=="idle") continue;
            const path=check.path.split("?")[0];
            const prefix=path.slice(0,path.lastIndexOf("/")+1);
            const recent=logs.find(r=>Date.now()-r.time<86400000 && (r.status===200 || r.status>=500) &&
                (prefix==="/api/v1/" ? r.path.replace(/\/$/,"")===path : r.path.startsWith(prefix)));
            if (recent) {
                display(check,"logged","Logged",recent.duration,recent.time);
                check.result.title=recent.status+" · Recent request · "+recent.path;
            }
        }
    }).catch(()=>{ /* Manual checks remain available without request history. */ });
})();
