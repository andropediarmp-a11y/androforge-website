// In the sheet's bound Apps Script project, set REGISTRATION_SHEET_URL and
// REGISTRATION_SHEET_SYNC_SECRET under Project Settings > Script properties.
// The URL must point to /api/integrations/registration-sheet on the deployed site.
// Run installRegistrationSync once as the Google account that owns the sheet.
function installRegistrationSync() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) throw new Error("Open this script from the registration spreadsheet.");
  PropertiesService.getScriptProperties().setProperty("REGISTRATION_SHEET_ID", spreadsheet.getId());
  syncRegistrations();
  const previousTriggers = ScriptApp.getProjectTriggers()
    .filter(trigger => trigger.getHandlerFunction() === "syncRegistrations");
  ScriptApp.newTrigger("syncRegistrations").timeBased().everyMinutes(5).create();
  previousTriggers.forEach(trigger => ScriptApp.deleteTrigger(trigger));
}

function syncRegistrations() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const properties = PropertiesService.getScriptProperties();
    const url = properties.getProperty("REGISTRATION_SHEET_URL");
    const secret = properties.getProperty("REGISTRATION_SHEET_SYNC_SECRET");
    const id = properties.getProperty("REGISTRATION_SHEET_ID");
    if (!url || !url.startsWith("https://") || !secret || !id) {
      throw new Error("Configure the HTTPS registration feed URL and sync secret before installing.");
    }
    const response = UrlFetchApp.fetch(url, {
      headers: { Authorization: "Bearer " + secret },
      followRedirects: false,
      muteHttpExceptions: true,
    });
    if (response.getResponseCode() !== 200) throw new Error("Registration feed returned HTTP " + response.getResponseCode());
    const { columns, rows } = JSON.parse(response.getContentText());
    if (!Array.isArray(columns) || ![8, 9].includes(columns.length) || !Array.isArray(rows) ||
        rows.some(row => !Array.isArray(row) || row.length !== columns.length)) {
      throw new Error("Unexpected registration feed format.");
    }
    const spreadsheet = SpreadsheetApp.openById(id);
    const sheet = spreadsheet.getSheetByName("Registrations") || spreadsheet.insertSheet("Registrations");
    const previousRows = sheet.getLastRow();
    // Sheets interprets a leading apostrophe as an explicit text entry.
    const values = [columns, ...rows].map(row => row.map(value => value === "" ? "" : "'" + value));
    if (sheet.getMaxRows() < values.length) {
      sheet.insertRowsAfter(sheet.getMaxRows(), values.length - sheet.getMaxRows());
    }
    sheet.getRange(1, 1, values.length, columns.length).setValues(values);
    if (previousRows > values.length) {
      sheet.getRange(values.length + 1, 1, previousRows - values.length, columns.length).clearContent();
    }
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, columns.length).setFontWeight("bold");
    SpreadsheetApp.flush();
    console.log("Synced " + rows.length + " registered teams");
  } finally {
    lock.releaseLock();
  }
}
