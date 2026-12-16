"use strict";

const {getDocumentProxy} = require("unpdf");
const fetchData = require("../../fetch");
const letter = "https://railduniya.in/wp-content/uploads/2024/09/newcategorisationletter20242510920242762238.pdf";

// The 2024 Railway Board annexure lists the 2023–24 classification and a proposed
// classification in different columns. Only read the former, for exact code matches.
function readPage(items) {
    const cells = items.filter(t=>t.str?.trim());
    const codes = new Map();
    for (const {str,transform:[,,,,x,y]} of cells) {
        if (x>=169 && x<190 && /^[A-Z][A-Z0-9]{0,4}$/.test(str)) codes.set(y,str);
    }
    const records = [];
    for (const {str,transform:[,,,,x,y]} of cells) {
        const category = str.replace(/[ -]/g,"");
        if (x>=267 && x<285 && codes.has(y) && /^(NSG[1-6]|HG[1-3]|SG[1-3])$/.test(category)) {
            records.push([codes.get(y),category]);
        }
    }
    return records;
}

async function importCategories(db) {
    const bytes = await fetchData(letter,{responseType:"arrayBuffer",timeoutMs:30000});
    const doc = await getDocumentProxy(new Uint8Array(bytes),{isEvalSupported:false});
    const rows = new Map();
    try {
        for (let i=3;i<=doc.numPages;i++) {
            const page = await doc.getPage(i);
            for (const [code,category] of readPage((await page.getTextContent()).items)) {
                if (rows.has(code) && rows.get(code)!==category) rows.set(code,null);
                else rows.set(code,category);
            }
        }
    } finally { await doc.loadingTask.destroy(); }
    if (rows.size<7000) throw Error("Incomplete station classification report");
    const save = db.prepare("INSERT OR REPLACE INTO station_categories(code,year,category) "+
        "SELECT code,'2023-24',? FROM station_directory WHERE code=?");
    db.exec("BEGIN IMMEDIATE");
    try {
        for (const [code,category] of rows) if (category) save.run(category,code);
        db.exec("COMMIT");
    } catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }
}
module.exports = {readPage,importCategories};
