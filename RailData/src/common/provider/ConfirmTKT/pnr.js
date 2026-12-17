"use strict";

const {randomUUID} = require("node:crypto");
const fetchData = require("../../fetch");
const {ApiError} = require("../../error");

const text = value => typeof value === "string" && value.trim() ? value.trim() : null;

module.exports = async function requestPnr(pnr, {signal} = {}) {
    const session = randomUUID().replaceAll("-", "");
    const reply = await fetchData("https://api.confirmtkt.com/api/pnr/status/" + pnr + "?" +
        new URLSearchParams({session}), {
        cache:"no-store", redirect:"error", responseType:"json", timeoutMs:6000, signal
    });
    if (/not valid|invalid|flushed|not found/i.test(reply?.Error ?? "")) throw new ApiError("NOT_FOUND");
    if (reply?.Error || String(reply?.Pnr)!==pnr || !/^\d{5}$/.test(reply.TrainNo) ||
        !Array.isArray(reply.PassengerStatus) || !reply.PassengerStatus.length) {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }

    const passengerStatus = reply.PassengerStatus.map((passenger,index) => {
        const currentStatus = text(passenger?.CurrentStatus ?? passenger?.currentStatus);
        if (!currentStatus) throw new ApiError("SERVICE_UNAVAILABLE");
        return {
            passenger:index+1,
            bookingStatus:text(passenger?.BookingStatus ?? passenger?.bookingStatus),
            currentStatus,
            prediction:text(passenger?.Prediction ?? passenger?.prediction)
        };
    });
    const result = {
        provider:"ConfirmTKT",
        trainNo:String(reply.TrainNo), trainName:text(reply.TrainName), doj:text(reply.Doj),
        from:text(reply.From), to:text(reply.To), boardingPoint:text(reply.BoardingPoint),
        travelClass:text(reply.Class), quota:text(reply.Quota),
        chartPrepared:typeof reply.ChartPrepared==="boolean" ? reply.ChartPrepared : null,
        expectedPlatform:typeof reply.ExpectedPlatformNo==="number" ? reply.ExpectedPlatformNo : text(reply.ExpectedPlatformNo),
        departureTime:text(reply.DepartureTime), arrivalTime:text(reply.ArrivalTime),
        passengerStatus
    };
    if (JSON.stringify(result).includes(pnr)) throw new ApiError("SERVICE_UNAVAILABLE");
    return {success:true,data:{...result,pnr}};
};
