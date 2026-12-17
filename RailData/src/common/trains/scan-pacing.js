"use strict";

// A missed heartbeat invalidates the old network sessions, not their queue entries.
function pacing(now=Date.now) {
    let last=now(), started=last, limit=4, successes=0, pauseUntil=0;
    let session=new AbortController();
    const samples=[];
    function tick() {
        const time=now();
        if (time-last>20000) {
            const stale=session;
            session=new AbortController();
            started=time;
            samples.length=0;
            limit=2;
            successes=0;
            stale.abort();
        }
        last=time;
        while (samples.length && samples[0]<=time-60000) samples.shift();
        return time;
    }
    function success(duration) {
        samples.push(tick());
        if (duration>6000) {
            limit=Math.max(1,limit-1);
            successes=0;
        } else if (++successes>=Math.max(8,limit*3)) {
            limit=Math.min(8,limit+1);
            successes=0;
        }
    }
    function failure(status,delay=0) {
        const time=tick();
        limit=Math.max(1,Math.floor(limit/2));
        successes=0;
        if (status===429 || delay) pauseUntil=Math.max(pauseUntil,time+Math.max(60000,delay));
    }
    function snapshot() {
        const time=tick();
        const elapsed=Math.min(60000,time-started);
        const rate=elapsed>=5000 && time>=pauseUntil ? samples.length*1000/elapsed : 0;
        return {time,limit,rate,pauseUntil:pauseUntil>time?pauseUntil:0};
    }
    return {tick,success,failure,snapshot,get signal(){return session.signal;}};
}
module.exports=pacing;
