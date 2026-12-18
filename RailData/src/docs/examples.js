"use strict";

const { ApiError } = require("../common/error");
const { errorResponse } = require("../common/response");
const coachLayout=require("../api/v1/coach-layout/request");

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
    coachProviders:{
        NTES:{success:true,data:{trainNo:"12010",provider:"NTES",date:"2026-12-17",updatedAt:"17-Dec-2026 21:53",
            coachPosition:require("./examples/ntes.json").data.coachPosition}},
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
    }],coverage:"partial",scheduleSource:require("../api/v1/fog-affected-trains/winter-2026.json").source},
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
    "live-train-status":require("./examples/ntes.json"),
    liveStandard:require("../api/v1/live-train-status/request").normalize({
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
    "station-amenities": {success:true,data:require("../api/v1/station-amenities/normalize")({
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
exampleData.consensusPnr=require("../api/v1/pnr-status/consensus")([
    exampleData.confirmTktPnr.data,exampleData.mmtPnr.data,
    exampleData.paytmPnr.data,exampleData.eRailPnr.data,exampleData.indianRailwaysPnr.data,exampleData.redBusPnr.data
],exampleData.indianRailwaysPnr.data.pnr);

module.exports = exampleData;
