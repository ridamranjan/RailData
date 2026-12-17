"use strict";

const fetchData = require("../../fetch");
const {ApiError} = require("../../error");

const hub = "https://signalr2.eall.in/hubs/scraping";
const query = "role=requester&version=14";
const separator = "\x1e";

module.exports = async function requestPnr(pnr, {signal, openSocket = url => new WebSocket(url)} = {}) {
    const timeout = AbortSignal.timeout(15000);
    const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const session = await fetchData(hub + "/negotiate?" + query + "&negotiateVersion=1", {
        method: "POST",
        headers: {Origin: "https://erail.in"},
        redirect: "error",
        cache: "no-store",
        responseType: "json",
        signal: deadline
    });
    if (typeof session?.connectionToken !== "string" || !session.connectionToken) {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    deadline.throwIfAborted();

    return new Promise((resolve, reject) => {
        const socket = openSocket(hub.replace("https:", "wss:") + "?" + query +
            "&id=" + encodeURIComponent(session.connectionToken));
        let taskId;
        let handshake = false;
        let finished = false;

        function finish(error, value) {
            if (finished) return;
            finished = true;
            deadline.removeEventListener("abort", abort);
            socket.close();
            if (error) reject(error);
            else resolve(value);
        }

        function abort() {
            finish(deadline.reason);
        }

        function unavailable() {
            finish(new ApiError("SERVICE_UNAVAILABLE"));
        }

        deadline.addEventListener("abort", abort, {once:true});
        if (deadline.aborted) return abort();
        socket.addEventListener("error", unavailable, {once:true});
        socket.addEventListener("close", unavailable, {once:true});
        socket.addEventListener("open", () => {
            if (!finished) socket.send(JSON.stringify({protocol:"json", version:1}) + separator);
        }, {once:true});
        socket.addEventListener("message", ({data}) => {
            if (finished) return;
            if (typeof data !== "string" || data.length > 262144) return unavailable();
            try {
                for (const frame of data.split(separator).filter(Boolean)) {
                    const message = JSON.parse(frame);
                    if (!handshake) {
                        if (message.error || message.type) return unavailable();
                        handshake = true;
                        socket.send(JSON.stringify({type:1, invocationId:"0", target:"RequestData",
                            arguments:["PNR", JSON.stringify({pnr})]}) + separator);
                    } else if (message.type === 3 && message.invocationId === "0") {
                        if (!message.result?.accepted || !message.result.taskId) return unavailable();
                        taskId = message.result.taskId;
                    } else if (message.type === 1 && message.target === "ReceiveData") {
                        const [reply] = message.arguments ?? [];
                        if (!taskId || reply?.taskId !== taskId || reply.action !== "PNR") continue;
                        if (!reply.success || JSON.parse(reply.actionData).pnr !== pnr) return unavailable();
                        const payload = JSON.parse(reply.payload);
                        if (payload.error || !payload.data) return unavailable();
                        return finish(null, typeof payload.data === "string" ? JSON.parse(payload.data) : payload.data);
                    } else if (message.type === 7) {
                        return unavailable();
                    }
                }
            } catch {
                unavailable();
            }
        });
    });
};
