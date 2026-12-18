"use strict";

const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { load } = require("cheerio");
const { ApiError } = require("./common/error");
const { errorResponse } = require("./common/response");
const { providers } = require("./api/v1/train-information/request");

const base = "/api/v1/train-information";
const {categories}=require("./api/v1/trains-by-category/request");
const coachLayout=require("./api/v1/coach-layout/request");
const fare=require("./api/v1/train-fare/request");
const routes = [
    ["pnr-status","PNR status","/request/IndianRailways","Check your booking and current passenger status with your selected provider."],
    ["reservation-chart","Reservation chart","/:trainNo/:boardingStation","View IRCTC reservation charts, vacant berth segments and coach occupancy."],
    ["seat-availability","Seat availability","/:trainNo/:from/:to","Check booking status by train, boarding station, destination, class and quota."],
    ["train-fare","Train fare","/:trainNo/:from/:to","Request a fare quote in INR for a train, route, journey date, class and quota."],
    ["live-train-map","Live train map","","View all active journeys reported by RailJournal nationwide."],
    ["coach-layout","Coach layout","/:layout","Find a seat or berth in a standard coach layout. Actual coaches can differ. This diagram does not indicate seat availability."],
    ["station-routes","Station routes","/:from/:to","Compare direct routes by their ordered scheduled stops. Trains sharing the same stops form one route. Different stopping patterns can use the same tracks. Results use saved Consensus schedules without calling providers."],
    ["trains-between-stations","Trains between stations","/:from/:to","Find direct trains in departure order using saved consensus schedules. Classes combine compatible sources and describe the train, not seat availability. Coverage depends on available routes. Results do not include live cancellations or seat availability."],
    ["fog-affected-trains","Fog affected trains","","Find reported fog disruptions and cancellations matching published winter restrictions. Coverage is partial. Delays alone do not establish a cause."],
    ["cancelled-trains","Cancelled trains","","View fully and partially cancelled trains, diverted trains and rescheduled trains in one report by train start date."],
    ["station-timetable","Station timetable","/request/:provider/:stationCode","View scheduled arrivals and departures in Indian Standard Time, including originating and terminating trains."],
    ["stations-by-name","Stations by name","/:query","Search full or partial station names without regard to case. Exact names appear first, followed by prefixes and other matches. Each block of up to 10 returned stations counts as one usage unit. Empty results are free."],
    ["station-location-on-map","Station location on map","/:stationCode","Get a station’s name, latitude, longitude and OpenStreetMap link by station code. Missing or disputed coordinates return HTTP 404 (STATION_LOCATION_UNAVAILABLE). Each successful lookup counts as one request."],
    ["live-station","Live station","/:stationCode","Check NTES arrivals and departures for the next 8 hours or a shorter window, optionally filtered by onward station."],
    ["station-by-code","Station by code","/:stationCode","Find a station by its exact code. Includes railway zone, division, location, category, station type and engineering section. Missing or invalid details and unverified coordinates are null. Each successful lookup counts as one API request."],
    ["station-autocomplete","Station autocomplete","/:query","Search by station code prefix or partial name. Exact matches appear first. Playground suggestions are free. Run request counts one unit for every 10 results, rounded up."],
    ["station-amenities","Station amenities","/request/:provider/:stationCode","Look up station facilities, passenger volumes, seating, accessibility and ticketing."],
    ["train-information", "Train information", "/request/:provider/:trainNo",
        "Get a train’s timetable, running days, travel classes and route. Choose Consensus to combine five sources or select an individual provider. Seqential tries IndianRailways, NTES, ConfirmTKT, eRail and RailYatri in order and returns the first successful schedule."],
    ["average-train-delay","Average train delay","/:trainNo","Average signed delay in minutes across all saved completed journeys. Each recorded arrival or departure counts once. Destination uses only the final arrival of each journey. Negative means early. Zero counts as on time. Missing delays are excluded and an empty average is null. Stops are grouped by station code, starting in the latest route order. A train with no saved history returns 404. Use <a href='/api-docs/train-history'>Train history</a> to save a journey."],
    ["live-train-status","Live train status","/request/:provider/:trainNo","See the last reported station, next scheduled halt and route in travel order."],
    ["train-history","Train history","/:trainNo","Check a completed RailYatri journey in station order. Times are local. Negative delays indicate early running. A missing observation is null."],
    ["train-by-number", "Train by number", "/:trainNo",
        "Look up a train’s number, name, running days and type in the monthly train directory. Missing fields are null. For the complete schedule, use <a href='/api-docs/train-information'>Train information</a>."],
    ["trains-by-category","Trains by category","/:category","Filter by the latest known train type. Results are ordered by train number. Categories without matches return an empty list."],
    ["trains-by-name","Trains by name","/:trainName",
        "Find distinct train numbers by full or partial name, ordered by number. Results use saved schedule details from the monthly train directory. No matches returns an empty trains array."],
    ["train-autocomplete","Train autocomplete","/:query","Find trains by number prefix or partial name. Exact matches appear first, then prefixes and other name matches. Each train number appears once. Playground suggestions are free. Run request counts one usage unit per block of up to 10 returned trains."]
];
const pages = new Map();
function add(slug, title, group, body, badge = "") {
    pages.set(slug, { title, group, body, badge });
}

add("", "Introduction", "Getting started", `
<p>Explore train schedules and routes from five providers, or combine their results with Consensus.</p>
<a class="docAction" href="/api-docs/quick-start">Quick start →</a> <a class="docAction" href="/playground">Open playground ↗</a>
<h2>Available endpoints</h2>
<table><thead><tr><th>Operation</th><th>REST route</th></tr></thead><tbody>
${routes.map(([slug,title,path])=>`<tr><td><a href="/api-docs/${slug}">${title} →</a></td><td><b>${slug==="pnr-status"?"POST":"GET"}</b> /api/v1/${slug}${path}</td></tr>`).join("")}
</tbody></table><p>Pages marked Planned describe unavailable operations. Their inputs and response formats have yet to be defined.</p>`);
add("installation","Installation","Getting started",`
<p>Install Node.js 22.13 or newer. From the RailData directory containing package.json, run these commands.</p>
<pre>npm ci
npm start</pre><p>Open the <a href="/playground">playground</a> and follow the <a href="/api-docs/quick-start">quick start</a>.</p>`);
add("quick-start","Quick start","Getting started",`
<h2>1. Choose a provider</h2><p>Open <a href="/api-docs/train-information">Train information</a>, select a provider and click Try in Playground.</p>
<h2>2. Request a timetable</h2><p>Enter a five-digit train number and click Run request. This example uses Consensus for train 12345.</p>
<pre data-example>curl "http://127.0.0.1:3000${base}/request/Consensus/12345"</pre>
<h2>3. Compare sources</h2><p>Open <a href="/playground#comparison">Comparison</a> to see which provider supplied each field.</p>`);

const sample = {
    success:true, data:{
        trainInfo:{train_no:"12345",train_name:"SARAIGHAT EXP",from_stn_name:"HOWRAH JN",from_stn_code:"HWH",
            to_stn_name:"GUWAHATI",to_stn_code:"GHY",from_time:"16:05",to_time:"09:40",travel_time:"17:35 hrs",
            running_days:"1111111",type:"SUPERFAST",train_name_hindi:null,type_code:"SUF",total_distance:998,
            destination_day:2,classes:["1A","2A","3A","SL","GEN","PWD"],pantry_type:"PC"},
        route:[{stnCode:"HWH",stnName:"HOWRAH JN",arrival:"--",departure:"16:05",halt:"0 min",haltMinutes:0,
            distance:"0",day:"1",platform:15,coordinates:{latitude:22.584058,longitude:88.340979},
            stationNameHindi:"हावड़ा जं",division:"HWH",daysOfArrival:"DAILY",directionChangeCount:0}]
    }
};
const numberSample = {success:true,data:{query:"22824",count:1,trains:[
        {trainNo:"22824",trainName:"BBS TEJAS RAJ",daysOfRun:"TUE, WED, THU, SAT",trainType:"RAJDHANI"}
    ]}};
const nameTrains = [
    ["02811","BBS-YPR SPECIAL","SAT","TRAIN ON DEMAND","19:15",1740,"12.271"],
    ["02812","YPR-BBS SPECIAL","MON","TRAIN ON DEMAND","04:30",1530,"12.292"],
    ["12073","BBS JANSHATABDI","DAILY","JAN SHATABDI","13:25",405,"26.115"],
    ["12282","BBS DURONTO EXP","THU","DURONTO EXPRESS","12:35",1385,"28.227"],
    ["12820","BBS S KRANTI EXP","TUE, FRI","SUPERFAST","08:00",1725,"34.186"],
    ["12845","BBS SMVB S F","SUN","SUPERFAST","07:30",1505,"34.454"],
    ["12879","LTT BBS EXPRESS","WED, SAT","SUPERFAST","00:15",1860,"34.786"],
    ["12880","BBS LTT S F","MON, THU","SUPERFAST","07:20",1780,"34.803"],
    ["12893","BBS PUKK SF EXP","DAILY","SUPERFAST","06:35",635,"34.905"],
    ["12894","PUKK BBS SF EXP","DAILY","SUPERFAST","11:15",630,"34.936"]
].map(([trainNo,trainName,daysOfRun,trainType,sourceDeparture,travelMinutes,seconds])=>({
    trainNo,trainName,daysOfRun,trainType,sourceDeparture,travelMinutes,scheduleFetchedAt:"2026-10-28T18:24:"+seconds+"Z"
}));
const exampleData = {
    indianRailwaysPnr:{success:true,data:{provider:"IndianRailways",pnr:"9999999999",
        train:{number:"12345",name:"SARAIGHAT EXP"},
        journey:{dateOfJourney:"Dec 18, 2026 4:05:00 PM",class:"3A",quota:"GN",
            source:{code:"HWH",name:"HOWRAH JN"},destination:{code:"GHY",name:"GUWAHATI"},
            boardingPoint:{code:"HWH",name:"HOWRAH JN"},distance:998,arrivalDate:null},
        chart:{status:"Chart Prepared"},booking:{fare:null,ticketFare:null,bookingDate:null},
        passengers:[{serialNumber:"Passenger 1",coachPosition:0,
            booking:{status:"RAC",coach:"",berthNo:7,berthCode:null,details:"RAC/7"},
            current:{status:"CNF",coach:"B1",berthNo:24,berthCode:"SU",details:"CNF"}}]}},
    paytmPnr:{success:true,data:{provider:"PaytmTickets",pnrNumber:"9999999999",trainNumber:"12345",trainName:"SARAIGHAT EXP",
        journeyDate:"18-12-2026",travelClass:"3A",quota:"GN",
        boardingStation:{code:"HWH",name:"Howrah Jn",time:"16:05"},reservationUpto:{code:"GHY",name:"Guwahati",time:"09:40"},
        chartPrepared:true,lastUpdated:null,travellers:[{number:1,bookingStatus:"RAC",currentStatus:"CNF",bookingBerth:"7",currentBerth:"24"}]}},
    confirmTktPnr:{success:true,data:{provider:"ConfirmTKT",pnr:"9999999999",trainNo:"12345",trainName:"SARAIGHAT EXP",
        doj:"18-12-2026",from:"HWH",to:"GHY",boardingPoint:"HWH",travelClass:"3A",quota:"GN",chartPrepared:true,
        expectedPlatform:21,departureTime:"16:05",arrivalTime:"09:40",
        passengerStatus:[{passenger:1,bookingStatus:"RAC/7",currentStatus:"CNF",prediction:null}]}},
    mmtPnr:{success:true,data:{provider:"MMT",pnr:"9999999999",train:{number:"12345",name:"SARAIGHAT EXP"},
        trip:{boarding:{code:"HWH",name:"HOWRAH JN"},destination:{code:"GHY",name:"GUWAHATI"},
            departure:"18 Dec 2026",arrival:"19 Dec 2026",travelClass:"3A",quota:"GN"},
        chartPrepared:true,fares:{bookingFare:1000,ticketFare:1000},
        passengers:[{number:1,booked:"RAC/7",current:"CNF",berth:"SU",confirmationProbability:null}]}},
    railMitraPnr:{success:true,data:{provider:"RailMitra",pnr:"9999999999",trainNumber:"12345",trainName:"SARAIGHAT EXP",
        chartLabel:"Chart Prepared",boarding:{name:"Howrah Jn",time:"16:05",date:"18 Dec"},
        destination:{name:"Guwahati",time:"09:40",date:"19 Dec"},duration:"17h 35m",
        passengerStatus:[{number:1,booked:"RAC/7",current:"CNF"}]}},
    eRailPnr:{success:true,data:{provider:"eRail",pnrNumber:"9999999999",trainNumber:"12345",trainName:"SARAIGHAT EXP",
        travelDate:"2026-12-18",journeyClass:"3A",fromCode:"HWH",toCode:"GHY",boardingCode:"HWH",chartStatus:"CHART PREPARED",
        passengerStatuses:[{number:1,booked:"RAC/7",current:"CNF/B1/24/SU"}]}},
    redBusPnr:{success:true,data:{provider:"redBus",pnrNo:"9999999999",trainNo:"12345",trainName:"SARAIGHAT EXP",
        journeyDate:"2026-12-18",from:"HWH",to:"GHY",boardingPoint:"HWH",travelClass:"3A",chartStatus:"CHART PREPARED",
        passengers:[{number:1,bookingStatus:"RAC/7",currentStatus:"CNF",coach:"B1",berthNo:24,berthCode:"SU"}]}},
    pnrError:errorResponse(new ApiError("INVALID_PNR")),
    directPnr:{
        cURL:'curl -H "Content-Type: application/json" --data-binary @- http://127.0.0.1:3000/api/v1/pnr-status/request/PROVIDER',
        JavaScript:`async function lookupPnr(pnr) {
    const response = await fetch("/api/v1/pnr-status/request/PROVIDER", {
        method: "POST", headers: {"Content-Type": "application/json"},
        cache: "no-store", body: JSON.stringify({pnr})
    });
    return response.json();
}`,
        Python:`from getpass import getpass
import requests
result = requests.post("http://127.0.0.1:3000/api/v1/pnr-status/request/PROVIDER", json={"pnr":getpass("PNR: ")})`
    },
    chartError:errorResponse(new ApiError("INVALID_DATE")),
    "reservation-chart":{success:true,data:{provider:"IRCTC",trainNo:"12345",trainName:"SARAIGHAT EXP",date:"2026-12-17",boardingStation:"HWH",
        from:"HWH",to:"GHY",trainStartDate:"2026-12-17",chartingStation:"HWH",chartingDate:"2026-12-17",nextChartingStation:"BHP",
        bookingRemote:"NCB",destinationStation:"GHY",chart:2,firstChartAt:"2026-12-16 21:05:53",secondChartAt:"2026-12-17 15:50:12",
        chartStatus:"S",firstChartFlag:4,secondChartFlag:1,coachCount:1,coaches:[{coach:"B1",class:"3A",positionFromEngine:0,reportedVacantBerths:0}],
        classes:["3A"],vacancies:[{class:"3A",segmentCount:1,segments:[{coach:"B1",berthNumber:46,berthCode:null,cabin:null,from:"NJP",to:"NOQ",splitNo:1}]}],
        coachDetails:[{coach:"B1",class:"3A",berths:[{berthNumber:1,berthCode:"L",cabin:"1",from:"HWH",to:"GHY",enabled:true,
            segments:[{splitNo:1,from:"HWH",to:"KYQ",quota:"HP",occupied:true}]}]}],partial:false,unavailable:[]}},
    "live-train-map":{success:true,data:{lastSweepAt:"2026-12-17T23:27:12.000+05:30",count:1,mappedCount:1,trains:[
        {trainNo:"22504",journeyDate:"14-12-2026",trainName:"VIVEK EXPRESS",trainType:"SUPERFAST",
            currentStation:{code:"TCR",name:"THRISUR",lat:10.51479,lon:76.207919},
            upcomingStation:{code:"OLR",name:"OLLUR",lat:10.473342,lon:76.237184},lastChangedAt:"2026-12-17T23:25:00.000+05:30"}
    ]}},
    "coach-layout":coachLayout("SL-72","7"),

    "coach-layout":coachLayout("SL-72","7"),
    coachProviders:{
        NTES:{success:true,data:{trainNo:"12010",provider:"NTES",date:"2026-12-17",updatedAt:"17-Dec-2026 21:53",
            coachPosition:require("./api/v1/live-train-status/ntes-example.json").data.coachPosition}},
        EaseMyTrip:{success:true,data:{trainNo:"12010",provider:"EaseMyTrip",title:"Check Coach Position of MMCT SHATABDI 12010",
            coachCount:21,coaches:["EV1","EOG","E3","E2","E1","K1",...Array.from({length:13},(_,i)=>"C"+(13-i)),"EOG","EV2"]
                .map((number,i)=>({position:i+1,number,seatMap:number==="EOG"?"EG":"AC-CC-ICF"}))}},
        TrainMate:{success:true,data:{trainNo:"12010",provider:"TrainMate",trainName:"12010 MMCT Shatabdi Express",
            from:"Ahmedabad Jn",to:"Mumbai Central",coachCount:22,
            sequence:["EV1","LPR","E3","E2","E1","K1",...Array.from({length:14},(_,i)=>"C"+(14-i)),"LPR","EV2"]}}
    },
    coachErrors:[
        {title:"Seat outside coach",path:"SL-72?seat=73",output:errorResponse(new ApiError("BAD_REQUEST"))},
        {title:"Unknown layout",path:"CC-99",output:errorResponse(new ApiError("NOT_FOUND"))}
    ],
    cancellationErrors:[{title:"Invalid date",path:"?date=invalid",output:errorResponse(new ApiError("INVALID_DATE"))}],
    "fog-affected-trains":{success:true,data:{journeyDate:"2026-12-17",count:1,trains:[{
        trainNo:"11123",trainName:"GWL BJU EXPRESS",route:{source:{name:"GWALIOR JN",code:"GWL"},destination:{name:"BARAUNI JN",code:"BJU"}},
        reportedAt:"16-12-2026 22:57:48 IST",disruptions:[{status:"fully_cancelled",message:"Train is Cancelled",cancelledSegment:"Full",evidence:"winter_schedule"}]
    }],coverage:"partial",scheduleSource:require("./api/v1/fog-affected-trains/winter-2026.json").source},
        scan:{journeyDate:"17-12-2026",scannedAt:"2026-12-16T17:27:48.000Z",checked:1,totalCandidates:1,failed:0,trainDataUpdatedAtIST:null,complete:true}},
    "cancelled-trains":{success:true,summary:{total:1,fullyCancelled:1,partiallyCancelled:0,diverted:0,rescheduled:0,
        journeyDates:["16-12-2026"]},
        data:{fullyCancelledTrains:[{trainNo:"00908",trainName:"SGTY -KKF PARCEL TRAIN",journeyDate:"16-12-2026",
            route:{source:{code:"SGTY",name:"SANKRAIL GOODS TERMINAL"},destination:{code:"KKF",name:"KANKARIA"}},
            reportedAt:"16-12-2026 22:56:54 IST",status:"fully_cancelled",
            cancelledSegment:"Full",message:"Train is Cancelled"}],
            partiallyCancelledTrains:[],divertedTrains:[],rescheduledTrains:[]},
        scan:{journeyDate:"16-12-2026",scannedAt:"2026-12-16T17:26:54.341Z",checked:1,totalCandidates:2,failed:1,
            trainDataUpdatedAtIST:null,complete:false}},
    unavailable: errorResponse(new ApiError("NOT_FOUND")),
    "train-information": sample,
    "average-train-delay": {success:true,data:{trainNo:"12345",trainName:"Saraighat Express",journeyCount:1,firstDate:"2026-12-15",lastDate:"2026-12-15",
        arrival:{averageMinutes:25.76,observations:17},departure:{averageMinutes:27.59,observations:17},destination:{averageMinutes:-5,observations:1},
        stations:[{stationCode:"BWN",stationName:"BARDDHAMAN JN",arrival:{averageMinutes:17,observations:1},departure:{averageMinutes:17,observations:1}}]}},
    "live-train-status":require("./api/v1/live-train-status/ntes-example.json"),
    liveStandard:require("./api/v1/live-train-status/request").normalize({
        trainName:"MMCT SHATABDI EX",status:"completed",current:2,message:null,
        updatedAt:null,route:[
            {stationCode:"PL",stationName:"LOWER PAREL",pass:true,distanceKm:488},
            {stationCode:"MX",stationName:"MAHALAXMI",pass:true,distanceKm:490},
            {stationCode:"MMCT",stationName:"MUMBAI CENTRAL",distanceKm:491,platformNumber:"1",scheduledArrival:"21:45",actualArrival:"21:49"}
        ]},"RailYatri","12010","2026-12-17"),
    liveErrors:[
        {title:"Invalid train number",path:"request/NTES/00000",output:errorResponse(new ApiError("INVALID_TRAIN_NUMBER"))},
        {title:"Invalid start date",path:"request/NTES/12345?date=invalid",output:errorResponse(new ApiError("INVALID_DATE"))},
        {title:"Journey unavailable",path:"request/NTES/99999",output:errorResponse(new ApiError("NOT_FOUND"))}
    ],
    "train-history": {success:true,data:{trainNo:"12345",trainName:"Saraighat Express",journeyDate:"2026-12-15",totalStations:18,stations:[
        {stationCode:"BWN",stationName:"BARDDHAMAN JN",scheduledArrival:"16:57",actualArrival:"17:14",arrivalDelay:17,scheduledDeparture:"16:59",actualDeparture:"17:16",departureDelay:17,platformNumber:"1"}
    ]}},
    "train-by-number": numberSample,
    "trains-by-category": {success:true,data:{query:"rajdhani",count:1,trains:[
        {...numberSample.data.trains[0],sourceDeparture:"17:00",travelMinutes:1440,scheduleFetchedAt:"2026-12-16T10:00:00.000Z"}
    ]}},
    "trains-by-name": {success:true,data:{query:"bbs",count:nameTrains.length,trains:nameTrains}},
    "station-routes":{success:true,data:{from:"HWH",to:"BHP",via:"BWN",date:null,count:1,totalTrains:4,routes:[{
        stations:[{stationCode:"HWH",stationName:"HOWRAH JN"},{stationCode:"BDC",stationName:"BANDEL JN"},
            {stationCode:"BWN",stationName:"BARDDHAMAN JN"},{stationCode:"BHP",stationName:"BOLPUR SHANTINIKETAN"}],
        intermediateStops:2,minDistanceKm:159,maxDistanceKm:159,minTravelMinutes:138,maxTravelMinutes:178,
        trainCount:4,trainNumbers:["03029","13027","13053","13427"]
    }]}},
    "trains-between-stations":{success:true,data:{from:"HWH",to:"GHY",via:"NJP",date:null,count:1,trains:[
        {trainNo:"12345",trainName:"SARAIGHAT EXP",trainType:"SUPERFAST",departure:"16:05",arrival:"09:40",arrivalDay:2,travelMinutes:1055,distanceKm:1020,daysOfRun:"DAILY",classes:["1A","2A","3A","SL"]}
    ]}},
    betweenErrors:[{title:"Identical stations",path:"HWH/HWH",output:errorResponse(new ApiError("BAD_REQUEST"))}],
    "stations-by-name": {success:true,data:{query:"howrah",count:1,stations:[{stationCode:"HWH",stationName:"HOWRAH JN",state:"WEST BENGAL",district:"HOWRAH",railway:"ER"}]}},
    "station-timetable": {success:true,data:{summary:"1 Train scheduled at ST - SURAT on 16-Dec-2026",station:"ST",totalTrains:1,trains:[
        {trainNo:"22946",trainName:"SAURASHTRA MAIL",source:"OKHA",sourceName:"Okha",destination:"MMCT",destinationName:"Mumbai Central",
        trainType:"Superfast",classes:"1A,2A,3A,3E,SL,GEN",runningDays:null,arrival:"00:05",departure:"00:10",
        trainNameHindi:"सोराष्ट्र मेल",sourceNameHindi:"ओखा",destinationNameHindi:"मुम्बई सेन्ट्रल",platformNumber:null}
    ]}},
    "station-location-on-map": {success:true,data:{stationCode:"ASN",stationName:"ASANSOL JN",
        coordinates:{latitude:23.691101,longitude:86.974812},
        mapUrl:"https://www.openstreetmap.org/?mlat=23.691101&mlon=86.974812#map=16/23.691101/86.974812"}},
    "seat-availability":{success:true,data:{trainNo:"12345",from:"HWH",to:"GHY",date:"2026-12-18",class:"3A",quota:"GN",
        trainName:"SARAIGHAT EXP",count:4,availability:[
            {date:"2026-12-18",status:"NOT_AVAILABLE",availabilityText:"Not Available",rawStatus:"NOT AVAILABLE",prediction:"No More Booking",predictionPercentage:0,canBook:false},
            {date:"2026-12-19",status:"WAITLIST",availabilityText:"WL 88",rawStatus:"GNWL164/WL88",prediction:"Low Chance",predictionPercentage:22,predictionProvider:"ConfirmTKT",predictionFor:"WL 88",predictionExactMatch:true,canBook:true},
            {date:"2026-12-20",status:"WAITLIST",availabilityText:"WL 83",rawStatus:"GNWL175/WL83",prediction:"Low Chance",predictionPercentage:30,predictionProvider:"ConfirmTKT",predictionFor:"WL 83",predictionExactMatch:true,canBook:true},
            {date:"2026-12-26",status:"WAITLIST",availabilityText:"WL 121",rawStatus:"GNWL257/WL121",prediction:"Low Chance",predictionPercentage:29,predictionProvider:"ConfirmTKT",predictionFor:"WL 123",predictionExactMatch:false,canBook:true}]}},
    "train-fare":{success:true,data:{trainNo:"12345",from:"HWH",to:"GHY",date:"2026-12-18",class:"3A",quota:"GN",
        trainName:"SARAIGHAT EXP",distanceKm:998,currency:"INR",totalFare:1418,
        breakdown:{baseFare:1265,reservationCharge:40,superfastCharge:45,fuelAmount:0,totalConcession:0,
            tatkalFare:0,goodsServiceTax:68,otherCharge:0,cateringCharge:0,dynamicFare:0,wpServiceTax:null}}},
    "live-station": {success:true,data:{stationCode:"ST",stationName:"SURAT",to:"BRC",hours:1,minutes:30,summary:"1 Train departing from/arriving at ST- SURAT in next 1 Hrs. 30 Mins. going to BRC",totalTrains:1,count:1,
        trains:[{trainNo:"22633",trainName:"TVC NZM SF EXP",runDate:"16-Dec-2026",journeyDate:"16-Dec-2026",
            source:"TVC",sourceName:"THIRUVANANTHAPURAM CENTRAL",dest:"NZM",destName:"HAZRAT NIZAMUDDIN",destination:"NZM",
            trainType:"SUPERFAST",classes:"2A,3A,3E,SL,GEN",classesSource:"NTES",cancelled:null,
            arrival:{actual:"23:57",scheduled:"22:15",delay:"01:42 Hrs.",delayed:true,time:"23:57",estimated:false,delayMinutes:102,status:"01:42 Hrs."},
            departure:{actual:"23:58",scheduled:"22:18",delay:"01:40 Hrs.",delayed:true,time:"23:58",estimated:true,delayMinutes:100,status:"01:40 Hrs."},
            platform:"1",platformNumber:"1",platformEstimated:false}]}},
    "station-by-code": {success:true,data:{query:"ASN",count:1,stations:[{stationCode:"ASN",stationName:"ASANSOL JN",railway:"ER",railwayName:"Eastern Railway",division:"ASN",divisionName:"Asansol",state:"WEST BENGAL",district:null,city:null,stationType:"JUNCTION",category:"NSG2",engineeringSection:"Khana-Sitarampur",lat:23.691101,lon:86.974812}]}},
    codeErrors: [
        {title:"Invalid station code",path:"123",output:errorResponse(new ApiError("INVALID_STATION_CODE"))},
        {title:"Station not found",path:"ZZZZZ",output:errorResponse(new ApiError("STATION_NOT_FOUND"))}
    ],
    "station-autocomplete": {success:true,data:{query:"NDLS",count:1,stations:[{stationCode:"NDLS",stationName:"NEW DELHI",state:"DELHI",district:"CENTRAL",railway:"NR"}]}},
    "train-autocomplete": {success:true,data:{query:"20861",count:1,trains:[{trainNo:"20861",trainName:"PURI ADI SF"}]}},
    autocompleteErrors: [{title:"Invalid count",path:"20861?count=0",output:errorResponse(new ApiError("BAD_REQUEST"))}],
    "station-amenities": {success:true,data:require("./api/v1/station-amenities/normalize")({
        stationCategory:"NSG2 (A)",platforms:"1-2, 3-4, 5-6, 7",dailyPassengerCount:29206,footOverBridgeCount:4,
        subwayCount:0,atmCount:2,toiletCount:65,retiringRoomCount:7,waitingRoomSeatCount:230,seatingCapacity:1300,
        escalatorCount:2,wheelchairAvailable:true,enquiryOfficeCount:1,bookingWindowCount:19,
        foodPlazaAvailable:true,electronicTrainDisplayAvailable:true,fanCount:143,liftCount:2,passengerReservationWindowAvailable:true,
        waterFacilityCount:116,parkingAvailable:true
    }).data},
    stationErrors: [{title:"Invalid station code",path:"request/RailDrishti/123",output:errorResponse(new ApiError("INVALID_STATION_CODE"))}],
    delayErrors: [
        {title:"No saved history",path:"99999",output:errorResponse(new ApiError("NOT_FOUND"))},
        {title:"Invalid train number",path:"00000",output:errorResponse(new ApiError("INVALID_TRAIN_NUMBER"))}
    ],
    numberErrors: [
        {title:"Invalid train number",path:"00000",output:errorResponse(new ApiError("INVALID_TRAIN_NUMBER"))}
    ],
    categoryErrors: [
        {title:"Unknown category",path:"unknown",output:errorResponse(new ApiError("BAD_REQUEST"))},
        {title:"Invalid count",path:"rajdhani?count=0",output:errorResponse(new ApiError("BAD_REQUEST"))}
    ],
    nameErrors: [
        {title:"Blank train name",path:"%20",output:errorResponse(new ApiError("BAD_REQUEST"))},
        {title:"Invalid count",path:"bbs?count=0",output:errorResponse(new ApiError("BAD_REQUEST"))}
    ],
    errors: [
        ["Invalid train number","request/NTES/00000","INVALID_TRAIN_NUMBER"],
        ["Unknown provider","request/Unknown/12345","BAD_REQUEST"],
        ["Missing train","database/NTES/99999","TRAIN_NOT_FOUND"],
        ["CAPTCHA required","request/IndianRailways/12345","CAPTCHA_REQUIRED"],
        ["Provider unavailable","request/NTES/12345","SERVICE_UNAVAILABLE"]
    ].map(([title,path,code])=>({title,path,output:errorResponse(new ApiError(code))}))
};
exampleData.consensusPnr=require("./api/v1/pnr-status/consensus")([
    exampleData.confirmTktPnr.data,exampleData.mmtPnr.data,exampleData.railMitraPnr.data,
    exampleData.paytmPnr.data,exampleData.eRailPnr.data,exampleData.indianRailwaysPnr.data,exampleData.redBusPnr.data
],exampleData.indianRailwaysPnr.data.pnr);
function examples(path, available, slug) {
    const summary = slug !== "train-information" && available;
    const url = "http://127.0.0.1:3000" + path.replace(":layout","SL-72?seat=7").replace(":from/:to",slug==="station-routes"?"HWH/BHP?via=BWN":"HWH/GHY?via=NJP").replace(":stationCode",slug === "station-timetable" ? "ST" : "ASN").replace(":query",(exampleData[slug]?.data?.query ?? "") + "?count=10").replace(":provider",slug === "station-amenities" ? "RailDrishti" : summary ? "NTES" : "Consensus").replace(":trainNo",slug==="live-train-status"?"12010":summary && !["train-history","average-train-delay","live-train-status"].includes(slug) ? "22824" : "12345").replace(":category","rajdhani?count=10").replace(":trainName","bbs?count=10");
    const response = available ? exampleData[slug] : exampleData.unavailable;
    return `<h2>Code examples</h2>
    <div class="docTools"><button aria-pressed="true" data-lang="curl">cURL</button><button aria-pressed="false" data-lang="js">JavaScript</button><button aria-pressed="false" data-lang="py">Python</button><button data-copy="request">Copy</button></div>
    <pre id="curl" data-example>curl "${url}"</pre>
    <pre id="js" data-example hidden>const response = await fetch("${url}");
const result = await response.json();
console.log(result);</pre>
    <pre id="py" data-example hidden>import json
from urllib.request import urlopen
from urllib.error import HTTPError

try:
    with urlopen("${url}", timeout=130) as response:
        print(json.load(response))
except HTTPError as error:
    print(json.load(error))</pre>
    <h2>Expected response</h2>
    <div class="docTools"><b>${available ? "200 OK" : "404 Not Found"} · JSON</b><button data-copy="response">Copy</button></div>
    <pre id="response">${JSON.stringify(response,null,2)}</pre>
    ${slug==="live-train-map" ? "<p>Example with one journey. The endpoint returns the complete snapshot.</p>" : slug==="coach-layout" ? "<p>Seat 7 is the side lower berth in bay 1.</p>" : slug==="live-train-status" ? "<p>NTES shows an example completed journey. Other provider examples are excerpts. Sequential uses the first successful provider's format.</p>" : slug === "station-amenities" ? "<p>Illustrative values. The station profile can supply a missing category. Missing or invalid fields are null. Zero and false are reported explicitly.</p>" : slug === "station-timetable" ? "<p>Live Provider returns one source with missing values set to null. Sequential tries NTES, RailTribe, eTrain and ConfirmTKT until one succeeds. An explicit date restricts Sequential to dated boards. Consensus fills missing fields on matching NTES stops, using RailTribe as the base if NTES fails. Weekly boards never add trains to a dated result. RailTribe supports today and tomorrow. eTrain and ConfirmTKT are weekly and do not accept dates. Each provider attempted costs one usage unit.</p>" : ["station-by-code","station-location-on-map"].includes(slug) ? "<p>Invalid codes return 400. Unknown codes return 404.</p>" : ["stations-by-name","station-autocomplete"].includes(slug) ? "<p>Each match includes state, district and railway zone code. Missing or invalid details are null. No matches return an empty stations array.</p>" : slug === "trains-by-category" ? "<p>Illustrative result. Unknown schedule fields are null.</p>" : slug === "train-autocomplete" ? "<p>No matches return an empty trains array.</p>" : slug==="fog-affected-trains" ? "<p>Illustrative single-train scan.</p>" : slug==="cancelled-trains" ? "<p>Example of a finished scan with one failed lookup.</p>" : ["train-history","average-train-delay"].includes(slug) ? "<p>One stop shown. Delays are in minutes.</p>" : summary ? "<p>Running days start on Monday. Unavailable values can be null.</p>" : available ? "<p>Stops appear in route order. Running days start on Monday. Unavailable values can be null. The first arrival and last departure use two dashes.</p>" : ""}
    <a href="/api-docs/status-codes">Status codes and errors →</a>`;
}
for (const [slug,title,suffix,description] of routes) {
    const path = "/api/v1/" + slug + suffix;
    if (slug==="coach-layout") {
        add(slug,title,"Trains",`<p>${description}</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=coach-layout&amp;mode=layout&amp;layout=SL-72&amp;seat=7">Try in Playground</a>
        <h2>Parameters</h2><table><tbody>
        <tr><th>layout</th><td>${coachLayout.variants.join(", ")}. Class alone selects the first listed capacity for that class.</td></tr>
        <tr><th>seat</th><td>Optional seat number from 1 through the coach capacity. Omit it to get the full layout with selectedSeat set to null.</td></tr>
        </tbody></table><p>Sections are numbered bays or rows. Each seat includes its number, type and label. aisleAfter gives the number of positions before the aisle. Invalid seat numbers return 400. Unsupported layouts return 404. A successful request costs one unit.</p>
        <h2>Live provider</h2><p>Use a five-digit train number. Each request uses only the chosen provider. NTES formations refresh after 15 minutes per journey date. EaseMyTrip and TrainMate formations refresh after 24 hours. Failed lookups are never cached. NTES accepts an optional origin date in YYYY-MM-DD format and defaults to today in India. Its coachPosition includes the engine when listed. EaseMyTrip returns numbered coaches and published seat map labels. TrainMate returns its sequence in order. The latter two are undated and may differ from the actual formation.</p>
        ${Object.entries(exampleData.coachProviders).map(([name,sample])=>`<details><summary>${name}</summary>
        <pre>GET /api/v1/coach-layout/request/${name}/12010</pre>
        <a href="/playground?endpoint=coach-layout&amp;mode=request&amp;provider=${name}&amp;trainNo=12010">Try ${name}</a>
        <pre>${JSON.stringify(sample,null,2)}</pre></details>`).join("")}
        ${examples(path,true,slug)}`,"GET");
        continue;
    }
    if (slug==="trains-between-stations" || slug==="station-routes") {
        const routesPage=slug==="station-routes";
        add(slug,title,routesPage?"Stations":"Trains",`<p>${description}</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=${slug}&amp;mode=request&amp;from=HWH&amp;to=${routesPage?"BHP&amp;via=BWN":"GHY&amp;via=NJP"}">Try in Playground</a>
        <h2>Parameters</h2><table><tbody>
        <tr><th>from / to</th><td>Required boarding and destination station codes, in travel order.</td></tr>
        <tr><th>via</th><td>Optional intermediate stop code. All station codes must be distinct.</td></tr>
        <tr><th>date</th><td>Optional boarding date in IST (YYYY-MM-DD). Omit for all weekly services. Unknown running days are excluded on dated searches.</td></tr>
        </tbody></table><p>${routesPage?"The count is the number of distinct routes. Stations include both endpoints. Routes with more trains appear first, then the fastest minimum time. The example shows one group. A missing index returns 503. Build it with npm run index:consensus.":"Days of run apply at boarding. Arrival day 1 means the same day."} Distance and duration cover only the selected segment. Each train appears once. One usage unit per nonempty result. No matches return an empty list. Invalid parameters return 400.</p>
        ${examples(path,true,slug)}`,"GET");
        continue;
    }
    if (slug==="fog-affected-trains") {
        add(slug,title,"Service updates",`<p>${description}</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=fog-affected-trains&amp;mode=request">Try in Playground</a>
        <h2>Journey date</h2><p>Optional <code>?date=YYYY-MM-DD</code> defaults to today in India. Invalid dates return 400. Missing, expired or unpublished scans return 404.</p>
        <h2>Evidence</h2><p><code>NTES</code> means the disruption explicitly cites fog. <code>winter_schedule</code> means a full cancellation matches a train, date and applicable weekday in the <a href="${exampleData[slug].data.scheduleSource}">2026–27 winter list</a>. It does not confirm fog conditions that day.</p>
        <p>Each train counts once. Scan completion describes the underlying scan only. Zero matches cannot rule out other fog disruptions.</p>
        ${examples(path,true,slug)}`,"GET");
        continue;
    }
    if (slug==="cancelled-trains") {
        add(slug,title,"Service updates",`<p>${description} Each train counts once in the total and can appear in multiple lists.</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=cancelled-trains&amp;mode=request">Try in Playground</a>
        <h2>Query parameters</h2><p>Optional <code>date</code> in YYYY-MM-DD format defaults to today in India.
        New dates become available after the scan finishes. Missing, unpublished and expired dates return 404. Reports are kept for 30 past days plus today and future dates. Check <code>scan.complete</code> before interpreting counts. Full cancellations use <code>cancelledSegment</code> with the value <code>Full</code>. Partial cancellations include the affected stations. Empty train type, source update time and reason fields are omitted.</p>
        ${examples(path,true,slug)}`,"GET");
        continue;
    }
    if (slug==="live-train-map") {
        add(slug,title,"Live tracking",`<p>${description}</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=live-train-map&amp;mode=request">Try in Playground</a>
        <h2>Parameters</h2><p>None. RailData refreshes every five minutes while the server is running. During a refresh the previous complete snapshot remains visible. The first request waits if there is no saved snapshot. Failed refreshes return 503 until the next successful sync. A successful request uses one unit.</p>
        <h2>Reading the map</h2><p>count includes every reported journey. mappedCount includes journeys with current station coordinates. The same train number can run on multiple origin dates. Missing stations or coordinates are null. The next station may be a non-stop.</p>
        <p>lastSweepAt is the RailJournal snapshot time in IST. lastChangedAt uses the latest station report time at minute precision. These are station locations, not exact GPS readings. Preview loads OpenStreetMap tiles. Unexpected parameters return 400. An unavailable or stale feed returns 503.</p>
        ${examples(path,true,slug)}`,"GET");
        continue;
    }
    if (slug==="live-train-status") {
        const choices=[...require("./api/v1/live-train-status/request").providers,"Sequential"];
        add(slug,title,"Live tracking",`<p>${description}</p>
        <div class="providerPills">${choices.map((name,i)=>`<button data-provider="${name}" aria-pressed="${i===0}">${name}</button>`).join("")}</div>
        <div class="routeLine"><b>GET</b> <code id="docRoute">${path.replace(":provider","NTES")}</code></div>
        <a id="tryProvider" class="docAction" href="/playground?endpoint=live-train-status&amp;mode=request&amp;provider=NTES&amp;trainNo=12010">Try in Playground</a>
        <h2>Parameters</h2><table><tbody><tr><th>trainNo</th><td>Five digits, including leading zeros.</td></tr>
        <tr><th>provider</th><td>Sequential tries providers in the order shown until one succeeds. Each attempt costs one request.</td></tr>
        <tr><th>date</th><td>Optional start date in YYYY-MM-DD format, today in IST or the previous four days. Defaults to today. WhereIsMyTrain serves the latest undated timeline from whereismytrain.org.in and is skipped for explicit dates.</td></tr></tbody></table>
        <h2>Reading the route</h2><p>NTES returns a timeline of stoppage and intermediate stations. The current station index starts at 1. Progress uses distance travelled. Completed journeys count the destination as passed and keep it marked current. Spot Your Train supplies coach order, numbers and classes. Unpublished coach fields are omitted. Missing formations return an empty array. Missing update times are null. Times are IST. Upcoming actual values are forecasts. Intermediate scheduled times are estimated from distance between stops. Average speed excludes scheduled dwell time. Train delay is in minutes, using the reported delay or the mean observed deviation when absent.</p>
        <p>Other providers return a route. RailYatri includes pass-through stations. Stop lists may be partial. Missing journeys return 404.</p>
        <template id="liveStandard">${JSON.stringify(exampleData.liveStandard)}</template>
        ${examples(path,true,slug)}`,"GET");
        continue;
    }
    if (slug === "station-timetable") {
        add(slug,title,"Stations",`<p>${description} Each provider’s schedule is reused for up to 24 hours. Times reflect the NTES schedule, including any services subsequently cancelled.</p>
        <div class="providerPills">${["NTES","RailTribe","eTrain","ConfirmTKT","Sequential","Consensus"].map((name,i)=>`<button data-provider="${name}" aria-pressed="${i===0}">${name}</button>`).join("")}</div>
        <div class="routeLine"><b>GET</b> <code id="docRoute">${path.replace(":provider","NTES")}</code></div>
        <a id="tryProvider" class="docAction" href="/playground?endpoint=station-timetable&amp;mode=request&amp;provider=NTES&amp;stationCode=ST">Try in Playground</a>
        <h2>Parameters</h2><table><tbody><tr><th>stationCode</th><td>Required station code, such as ST for Surat.</td></tr>
        <tr><th>date</th><td>Optional YYYY-MM-DD query parameter. Yesterday, today (default) or tomorrow in IST.</td></tr></tbody></table>
        ${examples(path,true,slug)}`, "GET");
        continue;
    }
    if (slug==="pnr-status") {
        add(slug,title,"Trains",`<p>${description}</p>
        <div class="routeLine"><b>POST</b> <code id="docRoute">${path}</code></div>
        <a id="tryProvider" class="docAction" href="/playground?endpoint=pnr-status&amp;mode=request">Try in Playground</a>
        <h2>Live Provider</h2>
        <p>Indian Railways uses the same server-side CAPTCHA helper as train information. Indian Railways returns grouped train, journey, chart, booking and passenger details. redBus has its own response format at <code>/api/v1/pnr-status/request/redBus</code>. Use <code>/api/v1/pnr-status/request/eRail</code> for eRail’s live status and booking codes. MakeMyTrip, ConfirmTKT, RailMitra and Paytm Tickets also have provider-specific responses.</p>
        <p>All providers accept a ten-digit PNR string as the <code>pnr</code> field in a JSON body.</p>
        <h2>Sequential</h2><p>POST the same JSON to <code>/api/v1/pnr-status/request/Sequential</code>. RailData tries one provider at a time and returns the first successful result in its provider format. Each attempt costs one usage unit.</p>
        <p>Providers with successful lookups since startup run fastest first, based on their latest successful response time. Providers without timings follow the benchmark order by median response time (ConfirmTKT, MakeMyTrip, RailMitra, Paytm Tickets, eRail, Indian Railways, redBus).</p>
        <h2>Consensus</h2><p>POST the same JSON to <code>/api/v1/pnr-status/request/Consensus</code>. All seven providers run in parallel for seven usage units. The response lists contributing providers. One matching result is enough.</p>
        <p>RailData groups bookings by train and passenger count, then matches the journey date when available. A tie between bookings or dates returns 409. For each passenger in order, the most frequent reported status wins. Conflicting statuses set <code>disputed</code> to true. Ties and missing fields return null. If all lookups fail, a provider error takes precedence over a missing booking.</p>
        <p>RailData does not log or cache PNR lookups or save results. Health checks use only <code>1234567890</code> for every provider, Sequential and Consensus.</p>
        <div class="providerPills"><button data-provider="IndianRailways" aria-pressed="true">Indian Railways</button><button data-provider="Sequential" aria-pressed="false">Sequential</button><button data-provider="Consensus" aria-pressed="false">Consensus</button></div>
        <h2>Code examples</h2><div class="docTools"><button aria-pressed="true" data-lang="curl">cURL</button><button data-lang="js">JavaScript</button><button data-lang="py">Python</button><button data-copy="request">Copy</button></div>
        <pre id="curl" data-example>${exampleData.directPnr.cURL.replace("PROVIDER","IndianRailways")}</pre><pre id="js" data-example hidden>${exampleData.directPnr.JavaScript.replace("PROVIDER","IndianRailways")}</pre>
        <pre id="py" data-example hidden>${exampleData.directPnr.Python.replace("PROVIDER","IndianRailways")}</pre>
        <h2>Consensus response</h2><pre id="consensusResponse">${JSON.stringify(exampleData.consensusPnr,null,2)}</pre>
        <h2>Indian Railways response</h2><pre id="response">${JSON.stringify(exampleData.indianRailwaysPnr,null,2)}</pre>
        <h2>Paytm Tickets response</h2><pre>${JSON.stringify(exampleData.paytmPnr,null,2)}</pre>
        <h2>ConfirmTKT response</h2><pre>${JSON.stringify(exampleData.confirmTktPnr,null,2)}</pre>
        <h2>MakeMyTrip response</h2><pre>${JSON.stringify(exampleData.mmtPnr,null,2)}</pre>
        <h2>RailMitra response</h2><pre>${JSON.stringify(exampleData.railMitraPnr,null,2)}</pre>
        <h2>eRail response</h2><pre>${JSON.stringify(exampleData.eRailPnr,null,2)}</pre>
        <h2>redBus response</h2><pre>${JSON.stringify(exampleData.redBusPnr,null,2)}</pre>`,"POST");
        continue;
    }
    if (slug==="reservation-chart") {
        add(slug,title,"Trains",`<p>${description}</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=reservation-chart&amp;mode=request&amp;trainNo=12345&amp;boardingStation=HWH&amp;class=3A&amp;coach=B1">Try in Playground</a>
        <h2>Parameters</h2><table><tbody>
        <tr><th>trainNo</th><td>Five digits including leading zeros.</td></tr>
        <tr><th>boardingStation</th><td>Boarding station code, e.g. HWH.</td></tr>
        <tr><th>date</th><td>Journey date in YYYY-MM-DD. Defaults to today in India.</td></tr>
        <tr><th>chart</th><td>1 or 2 for first or second chart vacancies. Defaults to latest prepared.</td></tr>
        <tr><th>class</th><td>Optional class code. Default includes all classes.</td></tr>
        <tr><th>coach</th><td>Optional coach such as B1 to filter vacancies and include berth occupancy. ALL requests every matching coach and can take longer.</td></tr></tbody></table>
        <p>IRCTC reports current coach occupancy separately from chart-specific vacancies. A vacant segment covers only the listed stations. The coach list always shows the whole train. Times are IST. Example abbreviated to one coach and berth.</p>
        <p>Unprepared charts return 422. Check partial and unavailable for missing sections. SQLite keeps complete charts across restarts until scheduled destination arrival in IST, adjusted for any recorded destination delay at fetch time. Missing schedules skip caching. Latest-chart requests check for the second chart near departure. If refresh fails the previous complete chart remains available until expiry. Temporary failures are retried once. The playground maps current occupancy in green (vacant), amber (partial), red (full) and gray (unknown or disabled). Select a berth to inspect its segments. Each successful response costs one unit.</p>
        ${examples("/api/v1/reservation-chart/12345/HWH?class=3A&amp;coach=B1",true,slug)}`,"GET");
        continue;
    }
    if (slug==="train-fare" || slug==="seat-availability") {
        add(slug,title,"Trains",`<p>${description}</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=${slug}&amp;mode=request&amp;trainNo=12345&amp;from=HWH&amp;to=GHY&amp;class=3A&amp;quota=GN">Try in Playground</a>
        <h2>Parameters</h2><table><tbody>
        <tr><th>trainNo</th><td>Five digits, including any leading zero.</td></tr>
        <tr><th>from, to</th><td>Boarding and destination codes in travel order.</td></tr>
        <tr><th>class</th><td>Required query parameter. ${fare.classes.join(", ")}.</td></tr>
        <tr><th>quota</th><td>Defaults to GN. ${fare.quotas.join(", ")}.</td></tr>
        <tr><th>date</th><td>YYYY-MM-DD, today in India by default. Past dates are rejected.</td></tr></tbody></table>
        <h2>Live providers</h2>
        <p>Use <code>/api/v1/${slug}/request/:provider/:trainNo/:from/:to</code>. The short route uses IndianRailways and may prompt for a manual CAPTCHA. Each successful lookup costs one unit.</p>
        ${["IndianRailways","ConfirmTKT","ixigo"].map(provider=>`<a class="docAction" href="/playground?endpoint=${slug}&amp;mode=request&amp;provider=${provider}&amp;trainNo=12345&amp;from=HWH&amp;to=GHY&amp;class=3A&amp;quota=GN">${provider}</a>`).join(" ")}
        <p>${slug==="train-fare"?"ConfirmTKT and ixigo report the normal full-route GN fare only. Omit date. Their responses include date set to null and an empty breakdown. Normal fares are cached for 24 hours, Tatkal for 15 minutes and dynamic or Premium Tatkal fares for 5 minutes.":"ConfirmTKT supports route segments with GN or TQ. ixigo supports the full route with GN only. Both return calendar entries from the requested date. ConfirmTKT lookups and Indian Railways predictions share a calendar. Each source expires independently. Seat calendars are cached for 60 seconds, or 15 seconds for Tatkal and Premium Tatkal."} SQLite retains successful responses across restarts. Simultaneous identical requests share a provider lookup. Provider snapshots may be older.</p>
        ${slug==="seat-availability" ? "<p>Request and calendar dates use YYYY-MM-DD. Status values are AVAILABLE, RAC, WAITLIST, NOT_AVAILABLE, REGRET, CANCELLED, BOOKING_CLOSED and UNKNOWN. rawStatus preserves the source text. canBook is inferred from status and does not guarantee a seat. Indian Railways uses ConfirmTKT predictions for the same GN or TQ journey, date and status. For provider estimates, predictionProvider identifies the source and predictionFor gives the position used. When predictionExactMatch is false, the percentage applies to that different position. Missing estimates are null. The requested date may differ from the first returned date. An empty list means no dates were reported. Statuses can change before booking. Sample dates and statuses are illustrative.</p>" : "<p> The sample prices and date are illustrative. Missing charges are null. The default example uses Indian Railways. A quote does not guarantee availability.</p>"}
        <p>Invalid parameters return 400. Unknown trains or stations return 404. A rejected journey combination returns 422.</p>
        ${examples("/api/v1/"+slug+"/12345/HWH/GHY?class=3A&amp;quota=GN",true,slug)}`,"GET");
        continue;
    }
    if (slug === "live-station") {
        add(slug,title,"Stations",`<p>${description}</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=live-station&amp;mode=request&amp;stationCode=ST">Try in Playground</a>
        <h2>Parameters</h2><table><tbody><tr><th>stationCode</th><td>Required station code in the path.</td></tr>
        <tr><th>to</th><td>Optional onward station code. Must differ from the origin.</td></tr>
        <tr><th>hours</th><td>Whole hours from 1 to 8. Default window is 8 hours.</td></tr>
        <tr><th>minutes</th><td>0 to 59. At 8 hours, minutes must be zero. Total duration must be 60–480 minutes.</td></tr></tbody></table>
        <p>NTES supplies an eight-hour board. Shorter windows use departure time or arrival at a terminal. Untimed rows appear only on the full board. Boards refresh every five minutes for 30 minutes after last use.</p>
        <p>Arrival and departure each use a single NTES Live Station cell for actual, scheduled and delay (IST). When estimated is true, actual is a forecast. SRC and DSTN mark journey boundaries. Cancelled services have cancelled set to true, otherwise null.</p>
        <p>Station names come from the station directory. classesSource identifies NTES or a matching consensus schedule used for missing classes. Missing classes are empty. totalTrains and count reflect the filtered list. A successful request costs one unit, including an empty board.</p>
        ${examples("/api/v1/live-station/ST?hours=1&amp;minutes=30&amp;to=BRC",true,slug)}`, "GET");
        continue;
    }
    if (slug === "station-by-code" || slug === "station-location-on-map") {
        add(slug,title,"Stations",`<p>${description} For partial matches use <a href="/api-docs/station-autocomplete">Station autocomplete</a>.</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=${slug}&amp;mode=request&amp;stationCode=ASN">Try in Playground</a>
        <h2>Parameters</h2><table><tbody><tr><th>stationCode</th><td>Required path parameter. Use 1–5 letters or digits beginning with a letter. Case insensitive.</td></tr></tbody></table>
        ${examples(path,true,slug)}`, "GET");
        continue;
    }
    if (slug === "station-amenities") {
        add(slug,title,"Stations",`<p>${description} The Default endpoint type uses Rail Drishti for the station summary. Indian Railways passenger amenities reports add platform fans and lifts, taps and hand pumps, food plaza, electronic train indication and parking information where reported. Eastern Railway and East Coast Railway records confirm reservation windows at selected stations. These figures reflect published inventories and may be dated. When no other information is available, a result can contain just the 2023–24 station category. Unreported values are null.</p>
        <div class="routeLine"><b>GET</b> <code id="docRoute">/api/v1/station-amenities/request/RailDrishti/:stationCode</code></div>
        <a class="docAction" href="/playground?endpoint=station-amenities&amp;mode=request&amp;provider=RailDrishti&amp;stationCode=ASN">Try in Playground</a>
        <h2>Parameters</h2><table><tbody><tr><th>stationCode</th><td>1–5 letters or digits starting with a letter, case insensitive. For example, ASN or NDLS.</td></tr>
        <tr><th>provider</th><td>RailDrishti with IRPSM and zonal reports</td></tr></tbody></table>
        ${examples(path,true,slug)}`, "GET");
        continue;
    }
    if (slug.endsWith("-autocomplete") || slug === "stations-by-name") {
        const station = slug !== "train-autocomplete";
        add(slug,title,station ? "Stations" : "Schedules",`<p>${description} Run <code>npm run sync:${station ? "amenities" : "trains"}</code> to populate a new directory.</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=${slug}&amp;mode=request&amp;query=${exampleData[slug].data.query}">Try in Playground</a>
        <h2>Parameters</h2><table><thead><tr><th>Name</th><th>Location</th><th>Accepted values</th></tr></thead>
        <tbody><tr><td>query</td><td>Path</td><td>1–160 characters. ${slug === "stations-by-name" ? "Try Howrah or New Delhi." : station ? "Try NDLS or New Delhi." : "Keep leading zeros."} Encode spaces as %20.</td></tr>
        <tr><td>count</td><td>Query</td><td>Optional, 1–100. Defaults to 10.</td></tr></tbody></table>
        ${examples(path,true,slug)}`, "GET");
        continue;
    }
    const byCategory = slug === "trains-by-category";
    const byName = slug === "trains-by-name";
    const individual = slug !== "train-information";
    const choices = ["Consensus", "Seqential", ...providers];
    add(slug,title,"Schedules",`<p>${description}</p>
    ${individual ? `<p>Endpoint type · Default</p>
    <div class="routeLine"><b>GET</b> <code>${path}</code></div>
    <a class="docAction" href="/playground?endpoint=${slug}&amp;mode=request&amp;${byCategory ? "category=rajdhani" : byName ? "trainName=bbs" : ["train-history","average-train-delay"].includes(slug) ? "trainNo=12345" : "trainNo=22824"}">Try in Playground</a>` :
    `<div class="providerPanel">
        <div class="providerHeading"><strong>Provider</strong><small>${choices.length} options</small></div>
        <div class="providerPills" role="group" aria-label="Provider">
        ${choices.map((name,i)=>`<button data-provider="${name}" aria-pressed="${i===0}">${name}</button>`).join("")}
        </div>
        <div class="routeLine"><b>GET</b> <code id="docRoute">${path.replace(":provider",choices[0])}</code></div>
        <a id="tryProvider" class="docAction" href="/playground?endpoint=${slug}&amp;mode=combined&amp;provider=${choices[0]}&amp;trainNo=12345">Try in Playground</a>
    </div>`}
    ${individual ? "" : `<h2>Saved Consensus</h2>
    <p>Read a saved route without contacting providers. NTES, RailYatri and ConfirmTKT refresh weekly. eRail refreshes monthly. IndianRailways contributes on demand. Failed refreshes retain the last successful schedule. The response has the same fields as live Consensus. Missing schedules return 404.</p>
    <div class="routeLine"><b>GET</b> <code>/api/v1/train-information/database/Consensus/:trainNo</code></div>
    <a class="docAction" href="/playground?endpoint=train-information&amp;mode=combined&amp;saved=1&amp;trainNo=12345">Try saved Consensus</a>`}
    <h2>Path parameters</h2>
    <table><thead><tr><th>Name</th><th>Type</th><th>Required</th><th>Accepted values</th></tr></thead><tbody>
    ${individual ? "" : `<tr><td>provider</td><td>string</td><td>Yes</td><td>${choices.join(", ")} (case insensitive)</td></tr>`}
    ${byCategory ? `<tr><td>category</td><td>string</td><td>Yes</td><td>Case insensitive. Choose ${categories.join(", ")}.</td></tr>` : byName ? "<tr><td>trainName</td><td>string</td><td>Yes</td><td>1–160 characters. Case insensitive. Encode spaces as %20.</td></tr>" :
        "<tr><td>trainNo</td><td>string</td><td>Yes</td><td>Five digits except 00000. Keep leading zeros.</td></tr>"}
    </tbody></table>
    ${slug==="train-history" ? "<h2>Journey date</h2><p>Optional <code>?date=YYYY-MM-DD</code> uses the start date at the origin in IST. Defaults to two days ago. Today and the previous four days can be requested from RailYatri. Older journeys are available if previously saved. Future or invalid dates return 400. Missing or unfinished journeys return 404.</p>" : ""}
    ${byName || byCategory ? "<h2>Query parameters</h2><p><code>count</code> limits results to 1–100 trains. The default is 10. Each block of up to 10 successful results costs 1× API usage. Zero results cost nothing. The X-API-Usage header reports the total.</p>" : ""}
    ${examples(path,true,slug)}`, "GET");
}
add("status-codes","Status codes","Reference",`
<p>Check the HTTP status and the JSON success flag. Errors include a code and a message.</p>
<pre>${JSON.stringify(errorResponse(new ApiError("TRAIN_NOT_FOUND")),null,2)}</pre>
<table><tbody>${Object.entries({200:"Success",400:"Invalid train number or provider",404:"Record or route not found",405:"Method not allowed. PNR status requires POST.",500:"Internal server error",502:"Upstream error",503:"Service unavailable or CAPTCHA required",504:"Provider timeout"}).map(([code,text])=>`<tr><th>${code}</th><td>${text}</td></tr>`).join("")}</tbody></table>`);

// Use the playground catalog so every planned operation has a matching page.
const $ = load(readFileSync(join(__dirname,"../frontend/playground/index.html"),"utf8"));
$("#endpoint optgroup option").each((_,option)=>{
    const slug = $(option).val();
    if (pages.has(slug)) return;
    const path = "/api/v1/" + slug + ($(option).attr("data-example") || "");
    const parameters = $(option).attr("data-parameters") || "No parameters are defined yet.";
    add(slug,$(option).text(),$(option).parent().attr("label"),`
    <p>This operation is planned. No handler is registered. The example shows how the server responds to a lookup today.</p>
    <h2>Planned parameters</h2><p>${parameters}</p>${examples(path,false)}`, "Planned");
});

const groups = Map.groupBy(pages, ([,page])=>page.group);
function render(template,slug) {
    const page = pages.get(slug);
    const links = Array.from(groups,([group,items])=>`<section><small>${group}</small>
        ${items.map(([key,p])=>`<a href="/api-docs${key ? "/" + key : ""}"${slug===key ? ' aria-current="page"' : ""}>${p.title}${p.badge ? `<b class="${p.badge}">${p.badge}</b>` : ""}</a>`).join("")}</section>`).join("");
    return template.replace("<title>",`<title>${page.title} · `)
        .replace("<!-- sidebar -->",links)
        .replace("<!-- page -->",`<small>${page.group} / ${page.badge || "RailData"}</small><h1>${slug ? page.title : "API documentation"}</h1>${page.body}`);
}
module.exports = {pages,render,exampleData};
