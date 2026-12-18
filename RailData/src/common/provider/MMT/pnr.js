"use strict";

const fetchData = require("../../fetch");
const {ApiError} = require("../../error");

const text = value => typeof value === "string" && value.trim() ? value.trim() : null;
function nonNegativeNumber(value) {
    if (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim())) {
        value = Number(value);
    }
    return Number.isFinite(value) && value >= 0 ? value : null;
}
const station = value => ({code:text(value?.code),name:text(value?.name)});

module.exports = async function requestPnr(pnr, {signal} = {}) {
    const reply = await fetchData("https://railsinfo-services.makemytrip.com/api/rails/pnr/currentstatus/v1", {
        method:"POST", headers:{"Content-Type":"application/json",Origin:"https://rails.makemytrip.com",TgsEligibilityNeeded:"false"},
        body:JSON.stringify({pnrID:pnr,trackingParams:{affiliateCode:"MMT001",channelCode:"PWA"}}),
        cache:"no-store", redirect:"error", responseType:"json", timeoutMs:12000, signal
    });
    const details = reply?.PnrDetails;
    const train = reply?.TrainDetails;
    const rows = reply?.PassengerDetails?.PassengerStatus;
    if ([reply?.Error,reply?.ErrorMessage,details?.Text].some(message =>
        typeof message==="string" && /invalid pnr|pnr.*(?:not valid|not found|flushed)/i.test(message))) {
        throw new ApiError("NOT_FOUND");
    }
    if (details && train && !details.Pnr && !train.Train?.Number && !rows?.length &&
        !reply.Error && !reply.ErrorMessage && !text(details.Text)) {
        throw new ApiError("PNR_EMPTY_RESPONSE");
    }
    if (String(details?.Pnr)!==pnr || !/^\d{5}$/.test(train?.Train?.Number) || !Array.isArray(rows) || !rows.length) {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    const passengers = rows.map((row,index)=>{
        const current = text(row?.CurrentStatusNew) ?? text(row?.CurrentStatus);
        if (!current) throw new ApiError("SERVICE_UNAVAILABLE");
        const berth = Number.isInteger(row.Berth) ? String(row.Berth) : text(row.Berth);
        return {number:index+1,booked:text(row.BookingStatusNew) ?? text(row.BookingStatus),
            current,berth,confirmationProbability:nonNegativeNumber(row.ConfirmationProbability)};
    });
    const data = {
        provider:"MMT", train:{number:String(train.Train.Number),name:text(train.Train.Name)},
        trip:{boarding:station(reply.StationDetails?.BoardingPoint),destination:station(reply.StationDetails?.ReservationUpto),
            departure:text(details.SourceDoj?.FormattedDate),arrival:text(details.DestinationDoj?.FormattedDate),
            travelClass:text(details.Class),quota:text(details.Quota)},
        chartPrepared:typeof train.ChartPrepared==="boolean" ? train.ChartPrepared : null,
        fares:{bookingFare:nonNegativeNumber(details.FareDetails?.bookingFare),
            ticketFare:nonNegativeNumber(details.FareDetails?.ticketFare)},
        passengers
    };
    if (JSON.stringify(data).includes(pnr)) throw new ApiError("SERVICE_UNAVAILABLE");
    return {success:true,data:{...data,pnr}};
};
